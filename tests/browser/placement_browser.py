"""P27 owner-scoped question and review journey. No external requests permitted."""

from contextlib import contextmanager
from datetime import date, timedelta
from pathlib import Path
import re
from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from assisted_browser import Practice, Run
from demo_server import server
from mvp_browser import form_data
from preview_browser import ID
from social_browser import enter
from study_browser import approve, choose


BANK = "/placement"
STACK = BANK + "/stack-1"
TITLE = "Trace a stack"
EXPLANATION = "A stack removes the last item pushed."
READ = {"/", "/account", "/account/refresh.js", "/sign-in?returnTo=%2Faccount",
        BANK, BANK + "?view=due", STACK + "/retry",
        BANK + "?topic=dsa&difficulty=basic&view=all",
        BANK + "?topic=&difficulty=&view=bookmarks", BANK + "?topic=&difficulty=&view=mistakes"}


@contextmanager
def visit(browser, base, run, student):
    demo = Practice(browser, base, run)
    page = demo.page
    unexpected = []

    def allowed(request):
        path = request.url.removeprefix(base)
        if request.method == "GET" and (path in READ or re.fullmatch(STACK + "/attempt/" + ID, path)):
            return True
        if request.method == "POST" and path == "/sign-in":
            return True
        return request.method in ("GET", "POST") and (path == STACK or re.fullmatch("/study(/" + ID + ")?", path))

    def observe(request):
        if not allowed(request):
            unexpected.append(request.method)

    def private(response):
        if response.url.startswith((base + BANK, base + "/study")):
            assert response.headers["cache-control"] == "no-store"

    page.context.on("request", observe)
    page.context.route("**/*", lambda route: route.fallback() if allowed(route.request) else route.abort())
    page.on("response", private)
    try:
        demo.login(student)
        assert demo.sid()
        yield demo
    finally:
        demo.finish()
        assert not unexpected and run.external_requests == run.external_actions == 0


def withheld(demo):
    for source in (demo.page.content(), demo.local(demo.path()).text()):
        assert EXPLANATION not in source and "Correct answer ·" not in source and "<script" not in source
    expect(demo.page.locator("#result, #attempts, [data-answer]")).to_have_count(0)
    expect(demo.page.locator("#response")).to_have_value("")


def totals(page):
    expect(page.locator("#totals")).to_contain_text("1 of 10 completed")
    expect(page.locator("#totals")).to_contain_text("Distinct questions answered · 1 · Total attempts · 3")


def journey(browser, directory, run):
    with server(directory) as base, visit(browser, base, run, "A") as demo:
        page = demo.page
        demo.follow("Weekly study plan")
        choose(demo, "java", "gap")
        approve(demo)
        demo.follow("Complete Java · Practice", True)
        original = page.locator("#progress").inner_text()
        assert "1 of 4 approved tasks" in original
        demo.follow("Placement practice")
        expect(page.locator("article")).to_have_count(10)
        demo.choose(page.locator("#topic"), "dsa")
        demo.choose(page.locator("#difficulty"), "basic")
        demo.follow("Filter questions", True)
        expect(page.locator("article")).to_have_count(1)
        demo.follow(TITLE)
        withheld(demo)
        demo.follow("Bookmark question", True)
        withheld(demo)
        demo.focus(demo.button("Submit answer"))
        page.keyboard.press("Enter")
        expect(page.locator("#response")).to_be_focused()
        enter(demo, "response", "63")
        first = form_data(demo.button("Submit answer"))
        demo.follow("Submit answer", True)
        one = demo.path()
        expect(page.locator("#result")).to_contain_text("Attempt 1 · Correct")
        expect(page.locator("#result")).to_contain_text(EXPLANATION)
        assert demo.local(STACK, first).headers["location"] == one
        demo.follow("Try again")
        withheld(demo)
        enter(demo, "response", "46")
        incorrect = form_data(demo.button("Submit another attempt"))
        demo.follow("Submit another attempt", True)
        two = demo.path()
        expect(page.locator("#result")).to_contain_text("Attempt 2 · Incorrect")
        today = page.locator("#due").get_attribute("min")
        tomorrow = (date.fromisoformat(today) + timedelta(days=1)).isoformat()
        expect(page.locator("#date")).to_contain_text(tomorrow + " IST")
        demo.follow("Weekly study plan")
        assert page.locator("#progress").inner_text() == original
        expect(page.locator("#practice-reviews")).to_contain_text(tomorrow + " IST")
        demo.follow(TITLE)
        demo.follow("Try again")
        withheld(demo)
        enter(demo, "response", "63")
        demo.follow("Submit another attempt", True)
        three = demo.path()
        assert len({one, two, three}) == 3
        assert demo.local(STACK, incorrect).headers["location"] == two
        page.reload()
        expect(page.locator("#attempts li")).to_have_count(3)
        expect(page.locator("#date")).to_have_text("No review scheduled")
        demo.focus(page.locator("#due"))
        expect(page.locator("#due")).to_have_value(today)
        schedule = form_data(demo.button("Schedule review"))
        demo.follow("Schedule review", True)
        expect(page.locator("#date")).to_contain_text("Due today")
        demo.follow("All practice questions")
        totals(page)
        demo.choose(page.locator("#view"), "mistakes")
        demo.follow("Filter questions", True)
        expect(page.locator("article")).to_have_count(1)
        expect(page.locator("article")).to_contain_text("Latest correct · Attempts 3 · Mistakes 1 · Bookmarked")
        with visit(browser, base, run, "B") as other:
            assert other.sid() != demo.sid()
            other.follow("Placement practice")
            expect(other.page.locator("#totals")).to_contain_text("0 of 10 completed")
            other.follow(TITLE)
            withheld(other)
            assert other.local(STACK, first).status == other.local(STACK, schedule).status == 409
            for path in (one, two, three):
                reply = other.page.goto(base + path)
                assert reply.status == 404 and EXPLANATION not in reply.text()
            other.page.goto(base + "/study")
            expect(other.page.locator("#practice-reviews")).not_to_contain_text(TITLE)
        assert demo.assets <= {"/account/refresh.js"}

    with server(directory) as base, visit(browser, base, run, "A") as demo:
        page = demo.page
        demo.follow("Weekly study plan")
        assert page.locator("#progress").inner_text() == original
        expect(page.locator("#practice-reviews")).to_contain_text(today + " IST")
        demo.follow("Review due questions")
        totals(page)
        expect(page.locator("article")).to_have_count(1)
        demo.follow("Clear filters")
        demo.choose(page.locator("#view"), "bookmarks")
        demo.follow("Filter questions", True)
        expect(page.locator("article")).to_have_count(1)
        demo.follow(TITLE)
        expect(page.locator("#result")).to_contain_text("Attempt 3 · Correct")
        demo.follow("Attempt 2 · Incorrect")
        assert demo.path() == two
        expect(page.locator("#result")).to_contain_text("Your answer · 46")
        demo.follow("Clear review date", True)
        demo.follow("Remove bookmark", True)
        demo.follow("Weekly study plan")
        expect(page.locator("#practice-reviews")).to_contain_text("No placement reviews scheduled")
        assert page.locator("#progress").inner_text() == original
        demo.layout()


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
            print(f"{width}x800 P27 keyboard, private answers, three attempts, one completion, one mistake, "
                  "bookmark, IST review, P26 unchanged, restart, isolation passed, 0 off-list requests, "
                  "0 external actions", flush=True)
        browser.close()
