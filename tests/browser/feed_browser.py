"""Keyboard-only feed controls with synthetic responses and a loopback-only browser."""

from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from demo_server import server
from mvp_browser import Demo


def journey(browser, directory, width):
    company = "Example Orchard Studio"
    title = "Orchard developer"
    results = "Find jobs at " + company

    def focus(control):
        for _ in range(80):
            if control.evaluate("e => e === document.activeElement"):
                assert control.evaluate("e => e.matches(':focus-visible') && getComputedStyle(e).outlineStyle !== 'none'")
                return
            page.keyboard.press("Tab")
        raise AssertionError("Unreachable keyboard control")

    def go(name, button=False):
        focus(demo.button(name) if button else demo.link(name))
        with page.expect_navigation() as nav:
            page.keyboard.press("Enter")
        assert nav.value.status == 200
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def run(index, message):
        focus(page.get_by_label("Sample response"))
        page.keyboard.press("Home")
        for _ in range(index):
            page.keyboard.press("ArrowDown")
        go("Run synthetic check", True)
        expect(page.get_by_role("region", name="Source status")).to_contain_text(message)

    with server(directory) as base:
        demo = Demo(browser, base, width)
        page = demo.page
        demo.login("A")
        go("Find opportunities")
        go("Synthetic Greenhouse feed")
        expect(page.get_by_role("status")).to_contain_text("No sample loaded")
        expect(page.locator("main")).to_contain_text("Live verification is pending")
        run(0, "Complete list received")
        expect(page.locator("dd").last).to_have_text("2")
        expect(page.locator("dd").first).not_to_have_text("Never")
        go(results)
        expect(page.locator("#matches")).to_have_text("2 opportunities")
        expect(page.locator(".badge")).to_have_text(["Synthetic Greenhouse · Unverified"] * 2)
        focus(page.get_by_label("Location", exact=True))
        page.keyboard.insert_text("Hyderabad")
        go("Search jobs", True)
        expect(page.locator("#matches")).to_have_text("1 opportunity")
        go(title)
        old = demo.path().split("?")[0]
        article = page.get_by_role("article")
        for term in ("11:30:00+05:30", "Deadline · Unknown", "Posted · Unknown", "Snapshot retrieved",
                     "<p>Build a Java catalogue", "utm_source=sample&team=tools"):
            expect(article).to_contain_text(term)
        assert page.locator("a[href^='http'], article dd p").count() == 0
        go("Save job", True)
        go("Source status")
        run(0, "Complete list received")
        run(1, "Complete list received")
        run(2, "Rate limited (429) · Last complete list kept")
        run(3, "Incomplete response · Last complete list kept")
        go(results)
        expect(page.locator("#matches")).to_have_text("2 opportunities")
        go(title + " II")
        changed = demo.path().split("?")[0]
        assert changed != old
        expect(article).to_contain_text("Snapshot 2")
        assert demo.link("View previous snapshot").get_attribute("href") == old
        go("Open saved snapshot to unsave")
        assert demo.path() == old
        expect(demo.button("Unsave job")).to_be_visible()
        go("View latest snapshot")
        assert demo.path() == changed
        go("Source status")
        run(4, "Successful empty list")
        go(results)
        expect(page.locator("#matches")).to_have_text("0 opportunities")
        demo.finish()

    with server(directory) as base:
        demo = Demo(browser, base, width)
        page = demo.page
        demo.login("A")
        go("View saved jobs")
        expect(page.locator("#matches")).to_have_text("1 opportunity")
        go(title)
        assert demo.path().split("?")[0] == old
        expect(page.get_by_role("article")).to_contain_text("No longer in the latest list")
        go("Source status")
        expect(page.get_by_role("status")).to_contain_text("Successful empty list")
        demo.finish()
        other = Demo(browser, base, width)
        other.login("B")
        assert other.local(old).status == other.local(changed).status == 404
        assert "No sample loaded" in other.local("/jobs/feed").text()
        other.finish()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
    print("Chromium", browser.version, flush=True)
    for width in (1280, 360):
        with TemporaryDirectory() as directory:
            journey(browser, directory, width)
        print(f"{width}x800 keyboard, feed replay, changed post, save, error, empty, restart, isolation and zero external requests passed",
              flush=True)
    browser.close()
