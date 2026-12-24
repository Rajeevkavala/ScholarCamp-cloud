"""P33 synthetic owner journey. Only the loopback demo can receive a request."""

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
from placement_browser import BANK, STACK, TITLE, withheld
from preview_browser import ID
from social_browser import enter
from study_browser import approve, choose

TRACK = BANK + "/track"
EDIT = TRACK + "/edit"
CRATES = BANK + "/crates-1"
ORDER = "Order the crates"
READ = {"/", "/account", "/account/refresh.js", "/sign-in?returnTo=%2Faccount", BANK,
        TRACK, TRACK + "?difficulty=intermediate&view=all", TRACK + "?difficulty=&view=bookmarks"}


@contextmanager
def visit(browser, base, run, student="A"):
    demo = Practice(browser, base, run)
    page = demo.page
    unexpected = []

    def allowed(request):
        path = request.url.removeprefix(base)
        if request.method == "GET" and (path in READ or re.fullmatch(
                BANK + "/(stack-1|crates-1)/attempt/" + ID, path)):
            return True
        if request.method == "POST" and path == "/sign-in":
            return True
        return request.method in ("GET", "POST") and (
            path in {STACK, CRATES, EDIT} or re.fullmatch("/study(/" + ID + ")?", path))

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


def sources(page):
    expect(page.locator(".provenance")).to_contain_text("Illustrative track · Fictional employer")
    expect(page.locator(".provenance")).to_contain_text("Original P27 exercise")
    expect(page.locator(".provenance")).to_contain_text("SC-P27-1")
    assert "Correct answer ·" not in page.content()
    expect(page.locator("script, [data-answer], [data-solution]")).to_have_count(0)


def one_review(page, tomorrow):
    expect(page.locator("#reviews li")).to_have_count(1)
    expect(page.locator("#reviews")).to_contain_text(tomorrow + " IST")
    expect(page.locator("#reviews")).to_contain_text("1 missed in 1 attempt.")
    expect(page.locator("#completion")).to_contain_text("1 of 6 completed")
    expect(page.locator("#topics")).to_contain_text("Weighted completion · 20.0%")
    assert page.locator("#calendar").inner_text().count(ORDER) == 1


def journey(browser, directory, run):
    with server(directory) as base, visit(browser, base, run) as demo:
        page = demo.page
        demo.follow("Weekly study plan")
        choose(demo, "java", "gap")
        approve(demo)
        demo.follow("Complete Java · Practice", True)
        original = page.locator("#progress").inner_text()
        assert "1 of 4 approved tasks" in original
        demo.follow("Placement practice")
        demo.follow("Company prep track")
        sources(page)
        expect(page.locator("#calendar")).to_contain_text("20 marked · 25 on plan · 0 practice · 0 suggested")
        demo.choose(page.locator("#difficulty"), "intermediate")
        demo.follow("Filter exercises", True)
        expect(page.locator("article")).to_have_count(3)
        expect(page.locator("article")).to_contain_text(["Intermediate"] * 3)
        demo.follow("Clear filters")
        demo.follow("Bookmark · " + TITLE, True)
        withheld(demo)
        demo.follow("Company prep track")
        demo.choose(page.locator("#view"), "bookmarks")
        demo.follow("Filter exercises", True)
        expect(page.locator("article")).to_have_count(1)
        expect(page.locator("article")).to_contain_text(TITLE)
        demo.follow("Resume · " + TITLE)
        withheld(demo)
        enter(demo, "response", "63")
        demo.follow("Submit answer", True)
        demo.follow("Company prep track")
        demo.follow("Resume · " + ORDER)
        withheld(demo)
        enter(demo, "response", "FRJK")
        wrong = form_data(demo.button("Submit answer"))
        demo.follow("Submit answer", True)
        miss = demo.path()
        assert demo.local(CRATES, wrong).headers["location"] == miss
        expect(page.locator("#result")).to_contain_text("Attempt 1 · Incorrect")
        today = date.fromisoformat(page.locator("#due").get_attribute("min"))
        tomorrow = (today + timedelta(days=1)).isoformat()
        expect(page.locator("#date")).to_contain_text(tomorrow + " IST")
        demo.follow("Company prep track")
        one_review(page, tomorrow)
        page.reload()
        one_review(page, tomorrow)
        demo.follow("Manage date")
        demo.focus(page.locator("#due"))
        demo.follow("Reschedule review", True)
        demo.follow("Company prep track")
        one_review(page, tomorrow)
        with visit(browser, base, run, "B") as other:
            assert demo.sid() != other.sid()
            other.follow("Placement practice")
            other.follow("Company prep track")
            expect(other.page.locator("#completion")).to_contain_text("0 of 6 completed")
            expect(other.page.locator("#reviews li")).to_have_count(0)
            expect(other.page.locator("#exercises")).not_to_contain_text("Remove bookmark")
            assert other.local(CRATES, wrong).status == 409
            assert other.page.goto(base + miss).status == 404

    with server(directory) as base, visit(browser, base, run) as demo:
        page = demo.page
        demo.follow("Placement practice")
        demo.follow("Company prep track")
        one_review(page, tomorrow)
        expect(demo.link("Resume · Name the method relationship")).to_be_visible()
        expect(demo.button("Remove bookmark · " + TITLE)).to_be_visible()
        demo.follow("Edit track")
        sources(page)
        enter(demo, "order", "stack-1")
        demo.choose(page.locator("#progression"), "sequence")
        for key, value in [("logic", "90"), ("software", "0"), ("data", "0"), ("edition", "07")]:
            enter(demo, key, value)
        demo.focus(demo.button("Save track"))
        with page.expect_navigation() as nav:
            page.keyboard.press("Enter")
        assert nav.value.status == 422
        expect(page.get_by_role("alert")).to_be_focused()
        expect(page.locator("#order")).to_have_value("stack-1")
        demo.layout()
        enter(demo, "logic", "100")
        save = form_data(demo.button("Save track"))
        demo.follow("Save track", True)
        assert demo.local(EDIT, save).headers["location"] == TRACK
        sources(page)
        expect(page.locator("#completion")).to_contain_text("Current track complete.")
        expect(page.locator("#reviews li")).to_have_count(0)
        expect(page.locator("#retired")).to_contain_text(ORDER + " · 1 attempt")
        demo.follow("View history")
        expect(page.locator("#attempts li")).to_have_count(1)
        expect(page.locator("#result")).to_contain_text("Attempt 1 · Incorrect")

    with server(directory) as base, visit(browser, base, run) as demo:
        page = demo.page
        demo.follow("Weekly study plan")
        assert page.locator("#progress").inner_text() == original
        expect(page.locator("#practice-reviews li")).to_have_count(1)
        expect(page.locator("#practice-reviews")).to_contain_text(tomorrow + " IST")
        demo.follow("Company prep in spare minutes")
        sources(page)
        expect(page.locator("#completion")).to_contain_text("1 of 1 completed")
        expect(page.locator("#completion")).to_contain_text("Local edition 07 · Revision 1")
        expect(page.locator("#retired")).to_contain_text(ORDER + " · 1 attempt")
        expect(page.locator("#reviews li")).to_have_count(0)
        expect(page.locator("#topics")).to_contain_text("Weighted completion · 100.0%")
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
            print(f"{width}x800 P33 keyboard, filters, bookmark, resume, single review, validation, retirement, "
                  "two restarts, unchanged plan and isolation passed, 0 off-list requests, 0 external actions", flush=True)
        browser.close()
