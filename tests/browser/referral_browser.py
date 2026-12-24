"""P32 private referral tracking in two disposable, loopback-only browser sessions."""

from contextlib import contextmanager
from pathlib import Path
import re
from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from assisted_browser import Practice, Run
from demo_server import server
from mvp_browser import EMPLOYER, PROJECT, TITLE, form_data
from network_browser import READ, tick
from preview_browser import ID
from social_browser import enter

ROOT = "/network/referrals"
JOB = TITLE + " · " + EMPLOYER
LINK = "https://example.invalid/jobs/34?group=campus&mode=demo#role"
ALIAS = "Example desk"
EDIT = "  Check my wording\n</textarea><b>Sample</b>  "


@contextmanager
def visit(browser, base, run, student):
    demo = Practice(browser, base, run)
    page = demo.page
    unexpected, writes = [], []

    def allowed(request):
        path = request.url.removeprefix(base)
        if request.method == "GET" and path in READ:
            return True
        if request.method == "POST" and path in ("/sign-in", "/profile"):
            return True
        return request.method in ("GET", "POST") and re.fullmatch(
            "/network(/" + ID + "|/referrals(/(job/)?" + ID + ")?)?", path)

    def observe(request):
        if not allowed(request):
            unexpected.append(request.method)
        if request.method == "POST" and request.url.startswith(base + ROOT):
            writes.append(request.post_data_json["action"])

    def private(response):
        if response.url.startswith(base + ROOT):
            assert response.headers["cache-control"] == "no-store"

    page.context.on("request", observe)
    page.context.route("**/*", lambda route: route.fallback() if allowed(route.request) else route.abort())
    page.on("response", private)
    try:
        demo.login(student)
        assert demo.sid()
        yield demo, writes
    finally:
        demo.finish()
        assert not unexpected and run.external_requests == run.external_actions == 0


def copy(demo, expected):
    page = demo.page
    output = page.locator("#preview")
    expect(output).to_have_value(expected)
    if demo.run.width == 360:
        page.evaluate("Object.defineProperty(navigator, 'clipboard', {value: undefined})")
    else:
        # Capture the argument to the explicit write only. Never read or modify the OS clipboard.
        page.evaluate("""Object.defineProperty(navigator, 'clipboard', {
            value: {writeText: async s => { window.fixtureOutput = s; }}
        })""")
    demo.focus(demo.button("Copy preview"))
    page.keyboard.press("Enter")
    if demo.run.width == 360:
        expect(page.locator("#feedback")).to_contain_text("Text selected")
        expect(output).to_be_focused()
        assert output.evaluate("e => !e.selectionStart && e.selectionEnd === e.value.length")
    else:
        expect(page.locator("#feedback")).to_contain_text("Preview copied. Nothing sent.")
        assert page.evaluate("window.fixtureOutput") == expected


def journey(browser, directory, run):
    with server(directory) as base, visit(browser, base, run, "A") as (demo, writes):
        page = demo.page
        imported = demo.local("/jobs", dict(title=TITLE, employer=EMPLOYER, description="Fictional role",
                                          sourceUrl=LINK.replace("?", "?utm_source=fiction&")))
        assert imported.status == 303
        job = imported.headers["location"].split("?")[0].split("/")[-1]
        demo.follow("Open or resume your profile")
        enter(demo, "projects", PROJECT + "\nBuilt a second example")
        demo.follow("Confirm entered details", True)
        demo.follow("← Back to account")
        demo.follow("Networking drafts")
        for alias, company in [(ALIAS, EMPLOYER), ("Second desk", EMPLOYER.upper()), ("Lookalike", EMPLOYER + "s")]:
            body = form_data(demo.button("Add contact"))
            body.update(alias=alias, company=company, source="Synthetic event", role="Sample team")
            added = demo.local("/network", body)
            assert added.status == 303, added.status
            page.reload()  # Each independent contact needs a fresh form request ID.
            if alias == ALIAS:
                contact = added.headers["location"].split("/")[-1]
        demo.follow("Company referrals")
        expect(page.locator("main")).to_contain_text("No plans yet")
        demo.follow(JOB)
        route = demo.path()
        assert route == ROOT + "/job/" + job
        contacts = page.locator("#contact")
        expect(contacts).to_have_value("")
        expect(contacts.locator("option")).to_have_count(3)
        expect(contacts).to_contain_text("Second desk")
        expect(contacts).not_to_contain_text("Lookalike")
        demo.choose(contacts, contact)
        project = page.locator("#project")
        expect(project).to_have_value("")
        demo.choose(project, project.locator("option").nth(1).get_attribute("value"))
        demo.follow("Preview referral", True)
        expect(page.locator("#job-url")).to_have_text(LINK)
        words = page.locator("#words").input_value()
        assert PROJECT in words and TITLE in words and EMPLOYER in words and "second example" not in words
        expect(page.locator("a[href^='http']")).to_have_count(0)
        copy(demo, words + "\n\n" + LINK)
        assert writes == ["preview"] and "No plans yet" in demo.local(ROOT).text()
        enter(demo, "next", "Review the role")
        page.locator("#due").fill("2028-02-29")
        demo.focus(demo.button("Save as planned"))
        page.keyboard.press("Enter")
        expect(page.get_by_role("checkbox")).to_be_focused()
        assert writes == ["preview"]
        tick(demo, "I confirm")
        plan = form_data(demo.button("Save as planned"))
        demo.follow("Save as planned", True)
        path = demo.path()
        assert demo.local(route, plan).headers["location"] == path
        expect(page.locator("#history li")).to_have_count(1)
        expect(page.locator("#reminder")).to_contain_text("2028-02-29 UTC")
        stale = form_data(demo.button("Record Requested"))
        enter(demo, "words", EDIT)
        expect(demo.button("Record Requested")).to_be_disabled()
        expect(page.locator("b")).to_have_count(0)
        demo.follow("Save wording", True)
        assert demo.local(path, stale).status == 409
        copy(demo, EDIT + "\n\n" + LINK)
        assert writes == ["preview", "plan", "edit"]
        page.reload()
        expect(page.locator("h1")).to_have_text("Referral · Planned")
        expect(page.locator("#history li")).to_have_count(1)
        expect(page.locator("#mode")).to_have_text("Manual wording · unverified")
        expect(page.locator("b")).to_have_count(0)
        enter(demo, "next", "Review the example")
        page.locator("#due").fill("2028-03-01")
        demo.follow("Update next action", True)
        requested = form_data(demo.button("Record Requested"))
        demo.follow("Record Requested", True)
        assert demo.local(path, requested).status == 303
        demo.follow("Record Acknowledged", True)
        assert writes == ["preview", "plan", "edit", "schedule", "Requested", "Acknowledged"]
        with visit(browser, base, run, "B") as (other, other_writes):
            assert other.sid() != demo.sid()
            other.follow("Networking drafts")
            other.follow("Company referrals")
            expect(other.page.locator("main")).to_contain_text("No plans yet")
            for url, form in [(path, requested), (route, plan)]:
                response = other.page.goto(base + url)
                assert response.status == 404 and ALIAS not in response.text() and LINK not in response.text()
                assert other.local(url, form).status == 404
            assert not other_writes

    with server(directory) as base, visit(browser, base, run, "A") as (demo, writes):
        page = demo.page
        demo.follow("Networking drafts")
        demo.follow("Company referrals")
        demo.follow(TITLE + " · " + ALIAS + " · Acknowledged")
        assert demo.path() == path
        expect(page.locator("#reminder")).to_contain_text("2028-03-01 UTC · Review the example")
        expect(page.locator("#preview")).to_have_value(EDIT + "\n\n" + LINK)
        expect(page.locator("#history li")).to_contain_text(["Planned", "Requested", "Acknowledged"])
        demo.follow("Record Declined", True)
        page.reload()
        expect(page.locator("#history li")).to_have_count(4)
        expect(page.locator("#reminder")).to_have_text("No active reminder")
        expect(page.locator("#due")).to_have_count(0)
        demo.follow("Referral history")
        expect(page.locator("main")).to_contain_text("No active reminder")
        expect(page.locator("main")).not_to_contain_text("Review the example")
        assert writes == ["Declined"]


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without optimization")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
        print("Chromium", browser.version, flush=True)
        for width in (1280, 360):
            with TemporaryDirectory() as directory:
                journey(browser, directory, Run(width))
            assert not browser.contexts and not Path(directory).exists()
            mode = "captured write" if width == 1280 else "manual selection"
            print(f"{width}x800 P32 keyboard, focus, {mode}, confirmation, edit, retry, owner isolation, "
                  "restart and decline passed, 0 off-list requests and 0 external actions", flush=True)
        browser.close()
