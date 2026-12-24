"""P23. One local-only rehearsal per fresh desktop and mobile fixture."""

import csv
import json
import re
import sqlite3
from contextlib import closing, contextmanager
from datetime import datetime, timedelta, timezone
from io import StringIO
from pathlib import Path
from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from demo_server import server
from mvp_browser import (
    COLLEGE, EMPTY, EMPLOYER, PROJECT, TITLE, Demo, assess_fit, flat, form_data, import_and_save,
    onboard, review_upload, score_coverage, source_version, upload, variant,
)
from practice_browser import check_counts
from preview_browser import ID
from resume_fixtures import sample_pdf


NAME = "Sample Student"
NOTE = "Catalogue checklist, synthetic only"
JOB = TITLE + " · " + EMPLOYER
CARDS = ["13 of 13", "Version 2", "1", "1", "0", "1"]
STEPS = (
    "Demo sign-in (registration unavailable)", "Onboarding", "Synthetic upload",
    "Local parse and reviewed facts", "Version edit", "Manual import and save",
    "Coverage score", "Evidence gaps", "Tailored A4 PDF", "Cover letter", "Preparation",
    "Typed local mapping", "Explicit review and local confirmation", "Private tracker and CSV", "Dashboard",
)


class Run:
    def __init__(self, width):
        self.width = width
        self.passed = 0
        self.external_requests = 0
        self.external_actions = 0
        self.confirmations = 0
        self.probes = []

    def checkpoint(self, number, detail):
        assert number == self.passed + 1
        assert not self.external_requests and not self.external_actions
        print(f"{number:02} {STEPS[number - 1]} · FIXTURE PASS · {detail}", flush=True)
        self.passed = number

    def report(self):
        for i in range(self.passed, len(STEPS)):
            print(f"{i + 1:02} {STEPS[i]} · {'FAIL' if i == self.passed else 'SKIP'}")
        failed = int(self.passed < len(STEPS))
        print(f"{self.width}×800 · fixture {self.passed}/{len(STEPS)} · live 0 · "
              f"fail {failed} · skip {len(STEPS) - self.passed - failed} · "
              f"external requests {self.external_requests} · external actions {self.external_actions} · "
              f"browser confirmations {self.confirmations} · confirmation probe statuses {self.probes}", flush=True)
        assert self.external_requests == self.external_actions == 0


class Practice(Demo):
    def __init__(self, browser, base, run):
        assert re.fullmatch(r"http://127\.0\.0\.1:\d+", base)
        self.run = run
        super().__init__(browser, base, run.width)
        context = self.page.context
        assert not context.cookies()
        context.on("request", self.observe)  # Includes redirect hops.
        self.page.on("popup", lambda _: self.action())

    def action(self):
        self.run.external_actions += 1

    def observe(self, request):
        if not request.url.startswith(self.base + "/"):
            self.run.external_requests += 1
            if request.is_navigation_request() or request.method not in ("GET", "HEAD"):
                self.action()
        elif request.method == "POST":
            if request.url.endswith("/confirm"):
                self.run.confirmations += 1
            assert not request.url.endswith("/submit")
            if "/jobs/applications/" in request.url:
                assert "record-applied" not in (request.post_data or "")

    def block_socket(self, socket):
        self.run.external_requests += 1
        self.action()
        super().block_socket(socket)

    def local(self, path, form=None):
        # The P16 HTTP helper uses this context's session, a fixed loopback origin
        # and zero redirects. Count its probes separately from browser form actions.
        response = super().local(path, form)
        if form is not None and path.endswith("/confirm"):
            self.run.probes.append(response.status)
        return response

    def sid(self):
        cookies = self.page.context.cookies(self.base)
        assert len(cookies) == 1 and self.page.evaluate("document.cookie === ''")
        cookie = cookies[0]
        assert cookie["httpOnly"] and cookie["sameSite"] == "Strict"
        return cookie["value"]  # Compared in memory only.

    def layout(self):
        assert self.page.viewport_size["width"] == self.run.width
        assert self.page.evaluate("document.documentElement.scrollWidth === innerWidth")

    def focus(self, control):
        for _ in range(100):
            if control.evaluate("e => e === document.activeElement"):
                assert control.evaluate("e => e.matches(':focus-visible') && getComputedStyle(e).outlineStyle !== 'none'")
                return
            self.page.keyboard.press("Tab")
        raise AssertionError("Keyboard control unreachable")

    def follow(self, name, button=False):
        self.focus(self.button(name) if button else self.link(name))
        with self.page.expect_navigation() as nav:
            self.page.keyboard.press("Enter")
        assert nav.value.status == 200
        self.layout()
        if "/preview" in self.path():
            assert nav.value.headers["cache-control"] == "no-store"
            expect(self.page.locator("main")).to_contain_text("Nothing was sent")
            expect(self.page.locator("script, iframe, input[type=file]")).to_have_count(0)

    def choose(self, control, value):
        self.focus(control)
        self.page.keyboard.press("Home")
        for _ in range(control.locator("option").count()):
            if control.input_value() == value:
                return
            self.page.keyboard.press("ArrowDown")
        raise AssertionError("Missing fixture choice")


@contextmanager
def signed_in(browser, base, run, student):
    demo = Practice(browser, base, run)
    try:
        demo.login(student)
        assert demo.sid()
        yield demo
    finally:
        demo.finish()


def letter(demo, state):
    demo.cards(CARDS)
    demo.follow("View saved jobs")
    demo.follow(TITLE)
    demo.follow("Cover letters")
    demo.follow("Use résumé V2")
    page = demo.page
    expect(page.locator("#mode")).to_have_text("Local template")
    words = page.get_by_label("Letter text")
    state["text"] = words.input_value()
    assert all(value in state["text"] for value in (PROJECT, "Library inventory", TITLE, EMPLOYER))
    assert not any(value in state["text"].lower() for value in ("docker", "intern", "experience"))
    demo.follow("Save new letter version", True)
    state["letter"] = demo.path()
    page.reload()
    expect(words).to_have_value(state["text"])
    expect(page.locator("main")).to_contain_text("Profile revision 1")
    assert demo.link("PDF · Line 2").get_attribute("href") == state["review"]
    assert demo.link("Résumé V2").get_attribute("href") == state["v2"]


def history(demo, state):
    current = demo.page.get_by_role("region", name="Current status")
    expect(current.locator(".stage")).to_have_text("Preparing")
    expect(current).to_contain_text("Applied date · Not recorded")
    assert current.get_by_role("link", name="V2", exact=True).get_attribute("href") == state["v2"]
    assert demo.link("Attached letter L1 · Résumé V2").get_attribute("href") == state["letter"]
    timeline = demo.page.get_by_role("region", name="Timeline")
    expect(timeline.locator("li strong")).to_have_text(["Saved", "Preparing"])
    assert flat(timeline.inner_text()) == state.setdefault("history", flat(timeline.inner_text()))


def prepare(demo, state):
    page = demo.page
    demo.follow("Check tracker")
    demo.follow("Track as Saved", True)
    demo.choose(page.get_by_role("form", name="Preparing").get_by_role("combobox"), state["version"])
    demo.follow("Start preparing", True)
    state["attempt"] = demo.path()
    demo.follow(JOB)
    demo.follow("Cover letters")
    demo.follow("Letter L1 · Résumé V2 · Job only")
    assert demo.path() == state["letter"]
    demo.follow("Approve L1 for attempt 1", True)
    assert demo.path() == state["attempt"]
    demo.follow("Private details")
    state["notes"] = demo.path()
    demo.focus(page.locator("#notes"))
    page.keyboard.insert_text(NOTE)
    demo.choose(page.locator("#document"), "upload:" + state["download"].split("/")[2])
    demo.follow("Save private details", True)
    assert demo.link("Sample.pdf").get_attribute("href") == state["download"]
    demo.follow("← Attempt 1")
    history(demo, state)
    demo.follow(JOB)
    assert demo.path() == state["detail"]


def first_steps(demo, state):
    run = demo.run
    demo.cards(EMPTY)
    run.checkpoint(1, "A signed in · empty cards · HttpOnly Strict")
    onboard(demo, False, demo_name=NAME)
    run.checkpoint(2, "confirmed P1 · 13/13 · 2027 · Java and SQL")
    state["download"] = upload(demo, "pdf")
    run.checkpoint(3, "Sample.pdf · original bytes matched")
    state["review"] = review_upload(demo, "pdf")
    run.checkpoint(4, "Library inventory · PDF line 2 · internship rejected")
    state["v1"] = source_version(demo, False)
    run.checkpoint(5, "V1 · Projects moved to position 2")
    import_and_save(demo, state, False, source_url="")
    run.checkpoint(6, "two imports · one saved Hyderabad opportunity")
    score_coverage(demo, state)
    run.checkpoint(7, "R1 · required 100% · preferred 0%")
    assess_fit(demo, state)
    run.checkpoint(8, "Docker missing · fit 75/85 = 88.2%")
    variant(demo, state, False)
    state["version"] = state["v2"].split("/")[-1]
    run.checkpoint(9, "V2 · one A4 page · text matched · no Docker claim")
    letter(demo, state)
    run.checkpoint(10, "local L1 · V2 · P1 and original PDF evidence")
    prepare(demo, state)
    run.checkpoint(11, "Saved → Preparing · V2 · L1 approved · private note and original")


def mapping(demo, state, db):
    page = demo.page
    demo.follow("Prepare local preview")
    root = demo.path()
    for key, value in {"name": NAME, "role": TITLE, "year": "2027", "city": "", "group": "", "version": ""}.items():
        expect(page.locator("#" + key)).to_have_value(value)
    expect(page.locator("#nameSource")).to_contain_text("Confirmed profile revision 1")
    expect(page.locator("#roleSource")).to_contain_text("Exact job title")
    assert page.locator("#group").evaluate("e => e.required && e.validity.valueMissing")
    demo.choose(page.locator("#version"), state["version"])
    demo.follow("Save draft and preview", True)
    cancelled = demo.path()
    expect(page.locator("main")).to_contain_text("Missing required fields · Practice group")
    expect(demo.link("Review local practice")).to_have_count(0)
    assert demo.local(cancelled + "/review").status == 409
    demo.follow("Cancel and delete draft", True)
    expect(page.locator("main")).to_contain_text("Local practice cancelled")
    assert demo.local(cancelled).status == 404
    check_counts(db, [0, 0, 0])

    demo.follow("Prepare local preview")
    demo.choose(page.locator("#version"), state["version"])
    demo.choose(page.locator("#group"), "Blue")
    demo.follow("Save draft and preview", True)
    state["draft"] = demo.path()
    assert state["draft"] != cancelled and re.fullmatch(root + "/" + ID, state["draft"])
    state["approval"] = state["draft"] + "/review"
    state["confirm"] = state["draft"] + "/confirm"


def review(demo, state, group):
    page = demo.page
    demo.follow("Review local practice")
    assert demo.path() == state["approval"]
    expect(page.get_by_role("status")).to_contain_text("Ready for review")
    expect(page.locator(".target")).to_contain_text("ScholarCamp practice desk")
    fields = page.get_by_role("region", name="Practice fields")
    for value in (NAME, TITLE, "2027", "Confirmed profile revision 1", group + " · Your selection", "Reference only"):
        expect(fields).to_contain_text(value)
    assert demo.link("Résumé V2").get_attribute("href") == state["v2"]
    box = page.get_by_role("checkbox", name="I reviewed these details for local practice only.")
    button = demo.button("Confirm local practice")
    demo.focus(button)
    page.keyboard.press("Enter")
    expect(box).to_be_focused()
    assert box.evaluate("e => e.validity.valueMissing")
    page.keyboard.press("Space")
    expect(box).to_be_checked()
    return form_data(button)


def paired(db, state):
    check_counts(db, [1, 1, 1])
    with closing(sqlite3.connect(db.as_uri() + "?mode=ro", uri=True)) as conn:
        rows = conn.execute("""SELECT owner, draft, receipt, snapshot, kind FROM practice_attempts
            JOIN practice_receipts USING(owner, attempt) JOIN practice_events USING(owner, attempt)""").fetchall()
        assert len(rows) == 1
        owner, draft, receipt, raw, kind = rows[0]
        assert owner == "student-a" and kind == "local-practice"
        assert re.fullmatch(ID, receipt) and receipt == state.setdefault("receipt", receipt)
        snapshot = json.loads(raw)
        assert snapshot["destination"] == "ScholarCamp practice desk" and snapshot["employer"] == EMPLOYER
        assert snapshot["draft"] == draft and snapshot["edit"] == 2
        assert state["detail"] == "/jobs/discover/" + snapshot["job"]
        assert state["draft"] == "/jobs/" + snapshot["job"] + "/preview/" + draft
        answers = snapshot["answers"]
        assert answers["document"] == {"id": state["version"], "revision": 2}
        assert [answers[k] for k in ("name", "role", "year", "profile", "group")] == [NAME, TITLE, "2027", 1, "Green"]
        assert raw == state.setdefault("snapshot", raw)
        assert conn.execute("SELECT owner, revision, json_extract(current, '$.status'), "
                            "json_extract(current, '$.appliedOn') FROM applications").fetchall() == [
            ("student-a", 2, "Preparing", None)]
        assert conn.execute("SELECT json_extract(event, '$.step.status') FROM application_events "
                            "ORDER BY revision").fetchall() == [("Saved",), ("Preparing",)]


def receipt(demo, state):
    assert demo.path() == state["draft"]
    page = demo.page
    expect(page.locator("#receipt")).to_have_text(state["receipt"])
    expect(page.get_by_role("status")).to_have_text("Confirmed locally · Nothing was sent.")
    expect(page.locator("main")).to_contain_text("Green · Your selection")
    expect(page.locator("form")).to_have_count(0)
    assert demo.link("Résumé V2").get_attribute("href") == state["v2"]


def confirm(demo, state, db):
    page = demo.page
    old = review(demo, state, "Blue")
    demo.follow("Edit draft")
    demo.choose(page.locator("#group"), "Green")
    demo.follow("Save draft and preview", True)
    assert demo.path() == state["draft"]
    assert demo.local(state["confirm"], old).status == 409
    state["form"] = review(demo, state, "Green")
    assert state["form"] != old
    check_counts(db, [0, 0, 0])
    action = "Confirm local practice"
    if demo.run.width == 360:
        # Forward the real local confirmation exactly once. Discard its reply only after commit.
        target = demo.base + state["confirm"]

        def lose(route):
            assert route.request.method == "POST" and route.request.url == target
            reply = route.fetch(max_redirects=0, max_retries=0)
            assert reply.status == 303 and reply.headers["location"] == state["draft"]
            paired(db, state)
            route.abort("connectionclosed")

        page.route(target, lose, times=1)
        demo.focus(demo.button(action))
        with page.expect_event("load"):
            with page.expect_event("requestfailed", predicate=lambda r: r.url == target):
                page.keyboard.press("Enter")
        assert "receipt" in state
        # Recover by reopening the opportunity via GET only. Never reload the failed POST.
        assert page.goto(demo.base + state["detail"]).status == 200
        demo.follow("Prepare local preview")
        result = "lost response reconciled by GET"
    else:
        demo.follow(action, True)
        paired(db, state)
        receipt(demo, state)
        duplicate = demo.local(state["confirm"], state["form"])
        assert duplicate.status == 303 and duplicate.headers["location"] == state["draft"]
        result = "exact duplicate probe returned same result"
    assert demo.run.confirmations == 1
    paired(db, state)
    receipt(demo, state)
    page.reload()
    receipt(demo, state)
    return result


def csv_rows(data, state):
    text = data.decode("utf-8-sig")
    assert not any(value in text for value in (state["receipt"], state["draft"].split("/")[-1], NAME,
                                               "Green", "local-practice", "Confirmed locally", "practice receipt"))
    reader = csv.DictReader(StringIO(text, newline=""), strict=True)
    assert len(reader.fieldnames) == 24 and "Applied date" in reader.fieldnames
    return list(reader)


def tracker(demo, state):
    page = demo.page
    demo.follow("View local practice events")
    events = page.get_by_role("region", name="Local practice events")
    for view in ("table", "board"):
        if view == "board":
            demo.follow("Board view")
            expect(page.get_by_role("region", name="Applied", exact=True).locator(".stage")).to_have_text("0")
            expect(page.get_by_role("article")).to_have_count(1)
        else:
            expect(page.locator("tbody .stage")).to_have_text(["Preparing"])
        expect(page.locator("#matches")).to_contain_text("1 record ·")
        expect(events.locator("li")).to_have_count(1)
        expect(events).to_contain_text("Confirmed locally · " + TITLE + " · Résumé V2")
        assert demo.link("Practice receipt " + state["receipt"]).get_attribute("href") == state["draft"]
    demo.follow(JOB + " · Attempt 1")
    assert demo.path() == state["attempt"]
    history(demo, state)
    demo.follow("Table view")
    unfiltered = demo.local("/jobs/applications/export.csv")
    assert unfiltered.status == 200
    demo.focus(page.locator("#q"))
    page.keyboard.insert_text(NOTE)
    demo.choose(page.locator("#status"), "Preparing")
    demo.follow("Apply filters", True)
    expect(events).to_have_count(0)
    expect(page.locator("tbody .stage")).to_have_text(["Preparing"])
    link = demo.link("Download filtered CSV")
    state["csv"] = link.get_attribute("href")
    assert re.fullmatch("/jobs/applications/export.csv[?]filter=" + ID, state["csv"])
    demo.focus(link)
    with page.expect_download() as download:
        page.keyboard.press("Enter")
    file = download.value
    assert file.suggested_filename == "scholarcamp-tracker.csv"
    data = file.path().read_bytes()
    assert data == unfiltered.body()
    rows = csv_rows(data, state)
    assert len(rows) == 1
    expected = {"Record": "Attempt", "Attempt": "1", "Job title": TITLE, "Employer": EMPLOYER,
                "Status": "Preparing", "Applied date": "", "Résumé version": "V2", "Private notes": NOTE,
                "Document reference": "Sample.pdf", "Original URL": ""}
    assert all(rows[0][k] == v for k, v in expected.items())
    demo.follow("Clear filters")
    demo.choose(page.locator("#status"), "Applied")
    demo.follow("Apply filters", True)
    expect(page.locator("#matches")).to_contain_text("0 records")
    empty = demo.local(demo.link("Download filtered CSV").get_attribute("href"))
    assert empty.status == 200 and csv_rows(empty.body(), state) == []
    demo.follow("← Back to account")


def dashboard(demo, state):
    demo.page.reload()
    demo.cards(CARDS)
    demo.follow("View submissions")
    expect(demo.page.locator("main")).to_contain_text("Submitted attempts (0)")
    expect(demo.page.locator(".list li")).to_have_count(0)
    expect(demo.page.locator("main")).not_to_contain_text(state["receipt"])
    demo.follow("← Back to dashboard")
    demo.cards(CARDS)


def isolate(other, state):
    other.cards(EMPTY)
    paths = ("download", "review", "v1", "v2", "export", "import", "detail", "coverage", "fit",
             "letter", "attempt", "notes", "draft", "approval", "csv")
    for name in paths:
        reply = other.local(state[name])
        assert reply.status == 404 and "content-disposition" not in reply.headers, name
        assert not any(v.encode() in reply.body() for v in (TITLE, COLLEGE, PROJECT, NOTE, state["receipt"]))
    assert other.local(state["confirm"], state["form"]).status == 404
    assert other.local(state["save_path"], state["save_form"]).status == 404
    assert other.page.goto(other.base + "/jobs/applications").status == 200
    expect(other.page.locator("#matches")).to_contain_text("0 records")
    expect(other.page.get_by_role("region", name="Local practice events")).to_have_count(0)
    assert csv_rows(other.local("/jobs/applications/export.csv").body(), state) == []
    other.follow("← Back to account")
    other.cards(EMPTY)
    other.follow("Sign out", True)
    assert other.local(state["draft"]).status == 303


def after_restart(demo, state, db):
    dashboard(demo, state)
    assert demo.local(state["csv"]).status == 404  # Filter handles expire with the original session.
    if demo.run.width == 1280:
        assert demo.local(state["confirm"], state["form"]).status == 409
    assert demo.local(state["download"]).body() == sample_pdf("facts-pdf")
    demo.follow("View saved jobs")
    demo.follow(TITLE)
    demo.follow("Prepare local preview")
    receipt(demo, state)
    demo.follow("View local practice events")
    expect(demo.page.get_by_role("region", name="Local practice events").locator("li")).to_have_count(1)
    demo.follow(JOB + " · Attempt 1")
    history(demo, state)
    demo.follow("Attached letter L1 · Résumé V2")
    expect(demo.page.get_by_label("Letter text")).to_have_value(state["text"])
    assert demo.link("PDF · Line 2").get_attribute("href") == state["review"]
    assert demo.run.confirmations == 1
    paired(db, state)


def journey(browser, run, directory):
    state = {"deadline": (datetime.now(timezone.utc) + timedelta(days=3)).date().isoformat()}
    db = Path(directory) / "jobs" / "imports.sqlite"
    with server(directory) as base, signed_in(browser, base, run, "A") as demo:
        first_steps(demo, state)
        mapping(demo, state, db)
        run.checkpoint(12, "unknown required group blocked · cancelled · new draft with V2")
        result = confirm(demo, state, db)
        run.checkpoint(13, "Blue → Green · stale review denied · one pair · " + result)
        tracker(demo, state)
        paired(db, state)
        run.checkpoint(14, "one practice event · unchanged timeline · Preparing CSV 1 · Applied CSV 0")
        dashboard(demo, state)
        with signed_in(browser, base, run, "B") as other:
            assert demo.sid() != other.sid()
            isolate(other, state)
        demo.page.reload()
        demo.cards(CARDS)
        assert demo.local(state["draft"]).status == 200

    with server(directory) as base, signed_in(browser, base, run, "A") as restarted:
        after_restart(restarted, state, db)
    assert not browser.contexts
    # Desktop probes stale edit, duplicate, foreign owner, then expired review.
    # Mobile probes only the stale edit and foreign owner. A never repeats its lost POST.
    assert run.probes == ([409, 303, 404, 409] if run.width == 1280 else [409, 404])
    run.checkpoint(15, "0 submissions · B empty · 15 reads and 2 writes denied · restart preserved receipt")


def main():
    if not __debug__:
        raise RuntimeError("Run without optimization so assertions are enabled")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
        print("Chromium", browser.version, "· synthetic loopback only · no registration or delivery")
        try:
            for width in (1280, 360):
                run = Run(width)
                print(f"Start {width}×800 · fresh storage", flush=True)
                try:
                    with TemporaryDirectory() as directory:
                        journey(browser, run, directory)
                    assert not Path(directory).exists()
                    assert run.passed == len(STEPS)
                finally:
                    run.report()
        finally:
            browser.close()


if __name__ == "__main__":
    main()
