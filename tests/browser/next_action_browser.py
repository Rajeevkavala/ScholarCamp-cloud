"""P37. One local dashboard action, two exact clocks, private disposable state."""
from contextlib import contextmanager
from pathlib import Path
import re
from shutil import which
from private_temp import TemporaryDirectory
from urllib.parse import urlsplit
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

from assisted_browser import Practice, Run
from mvp_browser import form_data
from preview_browser import ID
from scholarship_browser import fixed_server
from social_browser import enter
from study_browser import approve, choose


HOME = "/account"
ACTION = HOME + "/next"
QUESTION = "/placement/dispatch-1"
TRACKER = "/jobs/applications/"
READ = {"/", HOME, HOME + "/refresh.js", "/sign-in", "/placement", QUESTION, QUESTION + "/retry"}


@contextmanager
def visit(browser, base, run, student="A"):
    demo = Practice(browser, base, run)
    page = demo.page
    unexpected = []

    def allowed(request):
        if not request.url.startswith(base + "/"):
            return False
        path = urlsplit(request.url).path
        study = re.fullmatch("/study(/" + ID + ")?", path)
        if request.method == "POST":
            return study or path in {"/sign-in", ACTION, QUESTION}
        return request.method == "GET" and (study or path in READ or
                re.fullmatch(QUESTION + "/attempt/" + ID, path) or re.fullmatch(TRACKER + ID, path))

    def private(response):
        if response.url.startswith(base + HOME):
            assert response.headers["cache-control"] == "no-store"

    page.context.on("request", lambda req: None if allowed(req) else unexpected.append(req.method))
    page.context.route("**/*", lambda route: route.fallback() if allowed(route.request) else route.abort())
    page.on("response", private)
    try:
        demo.login(student)
        assert demo.sid()
        demo.layout()
        yield demo
    finally:
        demo.finish()
        assert not unexpected and run.external_requests == run.external_actions == 0


def track(demo, title, date):
    # Seed only through the authenticated local manual-import and tracker forms.
    saved = demo.local("/jobs", {"title": title, "employer": "Fictional Lab",
                                "description": "Synthetic practice fixture.", "deadline": date})
    assert saved.status == 303
    job = saved.headers["location"].split("?")[0].split("/")[2]
    assert re.fullmatch(ID, job)
    attempt = demo.local(TRACKER + "job/" + job, {"request": str(uuid4()), "action": "start",
                         "revision": "0", "previous": "", "date": "2027-07-31"})
    assert attempt.status == 303
    return attempt.headers["location"]


def check(demo, heading, *evidence):
    panel = demo.page.locator(".next")
    expect(panel).to_have_count(1)
    expect(panel.locator("a")).to_have_count(1)
    expect(panel.locator("#step")).to_have_text(heading)
    for text in evidence:
        expect(panel).to_contain_text(text)
    demo.layout()


def history(demo):
    demo.focus(demo.page.locator(".choices summary"))
    demo.page.keyboard.press("Enter")
    entries = demo.page.locator(".choices li")
    expect(entries).to_have_count(2)
    expect(entries.first).to_contain_text("Dismissed")
    expect(entries.last).to_contain_text("Reconsider from 2027-08-01 UTC")
    demo.layout()


def journey(browser, directory, run):
    title = "Practice & " + "A" * 110
    # Reuse the P36 test-only server times one millisecond apart at IST midnight.
    with fixed_server(directory, False) as base, visit(browser, base, run) as demo:
        page = demo.page
        check(demo, "Start with your degree")
        demo.follow("Weekly study plan")
        choose(demo, "java", "gap")
        approve(demo)
        demo.follow("Dashboard")
        check(demo, "Java · Practice", "20 min estimate", "45 min left")
        demo.follow("Placement practice")
        demo.follow("Name the method relationship")
        enter(demo, "response", "example")
        demo.follow("Submit answer", True)
        demo.follow("Dashboard")
        check(demo, "Java · Practice", "35 min left")
        attempt = track(demo, title, "2027-08-01")
        track(demo, "Second entry", "2027-08-02")
        page.reload()
        check(demo, "Check the date for " + title, "5 min estimate", "unverified", "2027-08-01 UTC")
        demo.follow("Review opening")
        assert demo.path() == attempt
        expect(page.locator(".timeline li")).to_have_count(1)
        page.go_back()
        expect(page.locator("#step")).to_contain_text(title)
        field = page.get_by_label("Reconsider on (UTC)")
        demo.focus(field)
        expect(field).to_have_value("2027-08-01")
        defer = form_data(demo.button("Reschedule"))
        demo.follow("Reschedule", True)
        assert demo.local(ACTION, defer).status == 303
        check(demo, "Check the date for Second entry")
        dismiss = form_data(demo.button("Dismiss"))
        demo.follow("Dismiss", True)
        assert demo.local(ACTION, dismiss).status == 303
        page.reload()
        check(demo, "Java · Practice", "35 min left")
        history(demo)
        with visit(browser, base, run, "B") as other:
            assert other.sid() != demo.sid()
            check(other, "Start with your degree")
            assert other.local(ACTION, dismiss).status == 409
            assert other.local(attempt).status == 404
            expect(other.page.locator("main")).not_to_contain_text(title)
            expect(other.page.locator(".choices")).to_have_count(0)

    with fixed_server(directory, True) as base, visit(browser, base, run) as demo:
        page = demo.page
        check(demo, "Revisit “Name the method relationship”", "10 min estimate",
              "2027-08-01 IST", "35 min left on 2027-07-31 UTC")
        history(demo)
        assert demo.local(ACTION, dismiss).status == 409
        prior = form_data(demo.button("Dismiss"))
        demo.follow("Open practice review")
        expect(page.locator("main")).not_to_contain_text("overriding")
        enter(demo, "response", "overriding")
        demo.follow("Submit another attempt", True)
        demo.follow("Dashboard")
        assert demo.local(ACTION, prior).status == 409
        check(demo, "Java · Practice", "25 min left")
        demo.follow("Open study task")
        assert demo.path() == "/study#lesson-java-Practice"
        expect(page.locator(":target")).to_contain_text("Java · Practice")
        demo.follow("Complete Java · Practice", True)
        demo.follow("Dashboard")
        page.reload()
        check(demo, "No eligible task fits right now", "5 min left", "20 marked", "20 estimated")
        history(demo)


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
            print(f"{width}x800 P37 keyboard, deadlines, IST review, completion, dismiss, reschedule, "
                  "replay, stale, isolation and restart passed, 0 off-list requests, 0 external actions", flush=True)
        browser.close()
