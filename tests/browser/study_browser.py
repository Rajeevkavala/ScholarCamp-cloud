"""P26 synthetic planner journeys with a server restart and a closed request list."""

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


ROOT = "/study"
READ = {"/", "/account", "/account/refresh.js", "/sign-in?returnTo=%2Faccount", "/profile",
        "/study?role=analyst", "/study?role=java"}


@contextmanager
def visit(browser, base, run, student):
    demo = Practice(browser, base, run)
    page = demo.page
    unexpected = []

    def allowed(request):
        path = request.url.removeprefix(base)
        if request.method == "GET" and path in READ:
            return True
        if request.method == "POST" and path in ("/sign-in", "/profile"):
            return True
        return request.method in ("GET", "POST") and re.fullmatch(ROOT + "(/" + ID + ")?", path)

    def observe(request):
        if not allowed(request):
            unexpected.append(request.method)

    def private(response):
        if response.url.startswith(base + ROOT):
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


def approve(demo):
    check = demo.page.get_by_role("checkbox", name="I approve these gaps")
    demo.focus(check)
    demo.page.keyboard.press("Space")
    expect(check).to_be_checked()
    demo.follow("Approve seven-day plan", True)


def choose(demo, skill, decision):
    demo.choose(demo.page.locator("#skill_" + skill), decision)


def limits(demo, values):
    for i, n in enumerate(values):
        enter(demo, "day" + str(i), str(n))


def journey(browser, directory, run):
    with server(directory) as base, visit(browser, base, run, "A") as demo:
        page = demo.page
        demo.follow("Open or resume your profile")
        enter(demo, "beginner", "Java")
        enter(demo, "advanced", "JavaScript")
        demo.follow("Confirm entered details", True)
        demo.follow("← Back to account")
        demo.follow("Weekly study plan")
        expect(page.locator("#source_java")).to_contain_text("Listed · beginner")
        expect(page.locator("#source_sql")).to_contain_text("Unknown")
        expect(page.locator("#role option")).to_have_count(10)
        expect(page.locator("#skill_java")).to_have_value("unknown")
        today = date.fromisoformat(page.locator("#start").input_value())
        for item in ("java", "sql", "junit"):
            choose(demo, item, "gap")
        demo.focus(demo.button("Approve seven-day plan"))
        page.keyboard.press("Enter")
        expect(page.get_by_role("checkbox")).to_be_focused()
        assert demo.path() == ROOT
        approve(demo)
        v1 = demo.path()
        expect(page.locator(".day")).to_have_count(7)
        for i, n in enumerate([45] * 6 + [0]):
            expect(page.locator(".day").nth(i)).to_contain_text(f"{n} min scheduled · 45 min limit")
        expect(page.locator(".day").nth(1)).to_contain_text("Java · Review")
        expect(page.locator("#progress")).to_contain_text("0 of 12 approved tasks")
        expect(page.locator("#progress")).to_contain_text("Write a Java method")
        expect(page.locator("#progress")).to_contain_text("12 tasks · 3 reviews included")
        demo.follow("Skip Java · Practice", True)
        expect(page.locator("main")).to_contain_text("Backlog (4)")
        demo.follow("Replan unfinished tasks", True)
        replanned = demo.path()
        demo.follow("Replan unfinished tasks", True)
        assert demo.path() == replanned
        mark = form_data(demo.button("Complete Java · Practice"))
        stale = form_data(demo.button("Skip Java · Practice"))
        demo.follow("Complete Java · Practice", True)
        assert demo.local(replanned, mark).headers["location"] == demo.path()
        assert demo.local(replanned, stale).status == 409
        demo.follow("Complete Java · Build", True)
        completed = demo.path()
        expect(page.locator("#progress")).to_contain_text("2 of 12 approved tasks")
        expect(page.locator("#history li")).to_have_count(2)
        expect(page.locator("#history")).to_contain_text("P1 · Listed · beginner")
        demo.choose(page.locator("#role"), "analyst")
        demo.follow("Review target", True)
        expect(page.locator("main")).to_contain_text("Review only")
        choose(demo, "sql", "gap")
        choose(demo, "stats", "covered")
        tomorrow = (today + timedelta(days=1)).isoformat()
        page.locator("#start").fill(tomorrow)
        limits(demo, [0] * 7)
        approve(demo)
        paused = demo.path()
        expect(page.locator("#progress")).to_contain_text("Paused")
        expect(page.locator("#progress")).to_contain_text("Target changed from Java to Data analyst")
        expect(page.locator("#progress")).to_contain_text("0 of 4 approved tasks")
        expect(page.locator("#history li")).to_have_count(2)
        expect(page.locator(".day .task")).to_have_count(0)
        limits(demo, [0, 20, 25, 0, 15, 0, 0])
        approve(demo)
        mixed = demo.path()
        expect(page.locator("main")).to_contain_text("Backlog (1)")
        expect(page.locator(".day").nth(4)).to_contain_text("SQL · Review")
        expect(page.locator(".day .task")).to_have_count(3)
        page.reload()
        demo.layout()
        expect(page.locator("#history li")).to_have_count(2)

        with visit(browser, base, run, "B") as other:
            assert other.sid() != demo.sid()
            other.follow("Weekly study plan")
            expect(other.page.locator("#progress, #history")).to_have_count(0)
            expect(other.page.locator("main")).to_contain_text("No confirmed profile")
            for path in (v1, replanned, completed, paused, mixed):
                response = other.page.goto(base + path)
                assert response.status == 404 and "Listed · beginner" not in response.text()
            assert other.local(replanned, mark).status == 404

    with server(directory) as base, visit(browser, base, run, "A") as demo:
        page = demo.page
        demo.follow("Weekly study plan")
        expect(page.locator("#progress")).to_contain_text("Data analyst · " + tomorrow)
        expect(page.locator("#history li")).to_have_count(2)
        expect(page.locator("#history")).to_contain_text("Java · Build")
        expect(page.locator("main")).to_contain_text("Backlog (1)")
        demo.follow("Open plan V1")
        assert demo.path() == v1
        expect(page.locator("form")).to_have_count(0)
        expect(page.locator("#progress")).to_contain_text("0 of 12 approved tasks")
        demo.follow("Current plan")
        demo.choose(page.locator("#role"), "java")
        demo.follow("Review target", True)
        choose(demo, "java", "gap")
        limits(demo, [45] * 7)
        approve(demo)
        expect(page.locator("#progress")).to_contain_text("2 of 4 approved tasks")
        expect(page.locator("#history li")).to_have_count(2)
        expect(page.locator(".day .task")).to_have_count(2)
        expect(page.locator(".day").first).to_contain_text("Java · Review")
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
            print(f"{width}x800 P26 keyboard, focus, skip, retry, two completions, pause, target and date changes, "
                  "mixed budgets, restart and B isolation passed, 0 off-list requests and 0 external actions", flush=True)
        browser.close()
