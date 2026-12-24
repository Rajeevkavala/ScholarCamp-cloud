"""P30. Two synthetic feeds, one saved search and no network outside the loopback fixture."""

import re
from contextlib import contextmanager
from shutil import which
from private_temp import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from assisted_browser import Practice, Run
from demo_server import server
from preview_browser import ID


COMPANY = "Example Orchard Studio"
TITLE = "Orchard developer"
FEEDS = ("/jobs/feed", "/jobs/lever")
ROOT = "/jobs/searches"
SEARCH = f"Keyword · Java / Company · {COMPANY} / Location · Hyderabad"


@contextmanager
def visit(browser, base, run, account):
    demo = Practice(browser, base, run)
    unexpected = []

    def allowed(request):
        if not request.url.startswith(base + "/"):
            return False
        path = urlsplit(request.url).path
        if request.method == "GET":
            return (path in ("/", "/account", "/account/refresh.js", "/sign-in", "/jobs/discover/status.js",
                             "/jobs/discover", ROOT, *FEEDS) or
                    re.fullmatch(r"/jobs/(?:discover|searches)/" + ID, path))
        return request.method == "POST" and (
            path in ("/sign-in", ROOT, *FEEDS) or re.fullmatch(ROOT + "/" + ID + "/dismiss", path))

    def inspect(request):
        if not allowed(request):
            unexpected.append(request.method)

    def private(response):
        if response.url.startswith(base + "/jobs/"):
            assert response.headers["cache-control"] == "no-store"

    demo.page.context.on("request", inspect)
    demo.page.context.route("**/*", lambda route: route.fallback() if allowed(route.request) else route.abort())
    demo.page.on("response", private)
    try:
        demo.login(account)
        assert demo.sid()
        demo.follow("Find opportunities")
        yield demo
    finally:
        demo.finish()
        assert not unexpected and run.external_actions == run.external_requests == run.confirmations == 0


def refresh(demo, scenario="original", expected="Complete list received"):
    demo.choose(demo.page.get_by_label("Sample response"), scenario)
    demo.follow("Run synthetic check", True)
    expect(demo.page.get_by_role("region", name="Source status")).to_contain_text(expected)


def journey(browser, directory, run):
    with server(directory) as base:
        with visit(browser, base, run, "A") as demo:
            page = demo.page
            for name, value in (("Keyword", "Java"), ("Company", COMPANY), ("Location", "Hyderabad")):
                demo.focus(page.get_by_label(name, exact=True))
                page.keyboard.insert_text(value)
            demo.follow("Search jobs", True)
            expect(page.locator("#matches")).to_have_text("0 opportunities")
            demo.follow("Save this search", True)
            selected = demo.path()
            assert re.fullmatch(ROOT + "/" + ID, selected)
            expect(page.get_by_role("status")).to_contain_text("0 to review")
            demo.follow("Synthetic Greenhouse feed")
            refresh(demo)
            demo.follow("Synthetic Lever feed")
            refresh(demo)
            refresh(demo)
            refresh(demo, "limited", "Last complete list kept")
            demo.follow("Find jobs at " + COMPANY)
            expect(page.locator("#matches")).to_have_text("4 opportunities")
            expect(page.locator("article").filter(has_text="Kept separate")).to_have_count(2)
            expect(page.get_by_role("article", name="Orchard design intern")).to_have_count(1)
            demo.follow("Saved searches")
            demo.follow(SEARCH)
            assert demo.path() == selected
            expect(page.get_by_role("status")).to_contain_text("1 to review · 0 dismissed")
            expect(page.locator("article")).to_contain_text("Keyword in description · Java")
            expect(page.locator("article")).to_contain_text("Synthetic Greenhouse · Hyderabad · 73101")
            snapshot = demo.link(TITLE + " · " + COMPANY).get_attribute("href")
            demo.follow("Run this search")
            expect(page.locator("#matches")).to_have_text("1 opportunity")
            expect(page.locator("article")).to_contain_text("Synthetic Greenhouse")
            expect(page.locator("article")).to_contain_text("Shared demo opening")
            demo.follow("View Lever source")
            lever = demo.path().split("?")[0]
            assert lever != snapshot
            for text in ("Synthetic Lever", "Full-time", "Hybrid", "hostedUrl", "applyUrl", "<p>Sample text only.</p>"):
                expect(page.locator("article")).to_contain_text(text)
            expect(page.locator("article dd p, [href^=http], [action^=http]")).to_have_count(0)
            demo.follow("View Greenhouse source")
            assert demo.path().split("?")[0] == snapshot
            demo.follow("Source status")
            demo.follow("Saved searches")
            demo.follow(SEARCH)
            match = demo.button("Dismiss " + TITLE).get_attribute("value")
            demo.follow("Dismiss " + TITLE, True)
            expect(page.get_by_role("status")).to_contain_text("0 to review · 1 dismissed")
            demo.follow("Synthetic Lever feed")
            refresh(demo, "changed")
            refresh(demo, "empty", "Successful empty list")
            demo.follow("Find jobs at " + COMPANY)
            expect(page.locator("#matches")).to_have_text("2 opportunities")
            demo.follow("Synthetic Lever feed")
            refresh(demo, "changed")
        with visit(browser, base, run, "B") as other:
            other.follow("Saved searches")
            expect(other.page.get_by_role("status")).to_contain_text("No searches saved")
            for path in (selected, snapshot, lever):
                assert other.local(path).status == 404
            assert other.local(selected + "/dismiss", {"match": match}).status == 404

    with server(directory) as base, visit(browser, base, run, "A") as demo:
        demo.follow("Synthetic Greenhouse feed")
        refresh(demo)
        demo.follow("Saved searches")
        demo.follow(SEARCH)
        assert demo.path() == selected
        demo.page.reload()
        expect(demo.page.get_by_role("status")).to_contain_text("0 to review · 1 dismissed")
        expect(demo.page.locator("article")).to_have_count(0)
        demo.follow("Run this search")
        demo.follow("View Lever source")
        expect(demo.page.locator("article")).to_contain_text("Snapshot 2")
        demo.follow("View previous snapshot")
        assert demo.path() == lever
        expect(demo.page.locator("article")).to_contain_text("<p>Sample text only.</p>")


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
        print("Chromium", browser.version, flush=True)
        for width in (1280, 360):
            with TemporaryDirectory() as directory:
                journey(browser, directory, Run(width))
            print(f"{width}x800 keyboard, two sources, replay, failure, empty, dismiss, restart, "
                  "owner switch, zero off-list requests or external actions passed", flush=True)
        browser.close()
