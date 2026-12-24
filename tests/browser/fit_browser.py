"""Check confirmed profile fit and stale results from the real demo entry point."""

from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from demo_server import server


def journey(page, directory):
    external = []
    errors = []

    def restrict(route):
        if route.request.url.startswith(base + "/"):
            route.continue_()
        else:
            external.append(route.request.resource_type)
            route.abort()

    page.route("**/*", restrict)
    page.on("pageerror", lambda _: errors.append("page error"))

    def focus(control):
        for _ in range(60):
            page.keyboard.press("Tab")
            if control.evaluate("el => document.activeElement === el"):
                assert control.evaluate("el => getComputedStyle(el).outlineStyle !== 'none'")
                return
        raise AssertionError("Control not reachable by keyboard")

    def follow(name, role="link", status=200):
        focus(page.get_by_role(role, name=name, exact=True))
        with page.expect_navigation() as nav:
            page.keyboard.press("Enter")
        assert nav.value.status == status
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def enter(label, text):
        focus(page.get_by_label(label, exact=True))
        page.keyboard.press("Control+a")
        page.keyboard.press("Backspace")
        page.keyboard.insert_text(text)

    def choose(label, index):
        focus(page.get_by_role("combobox", name=label, exact=True))
        page.keyboard.press("Home")
        for _ in range(index):
            page.keyboard.press("ArrowDown")

    def login():
        page.goto(base)
        follow("Open demo account →")
        choose("Demo account", 1)
        follow("Sign in", "button")

    def open_fit():
        follow("Find opportunities")
        enter("Technology", "Java")
        enter("Location", "Hyderabad")
        follow("Search jobs", "button")
        follow("Java graduate engineer")
        follow("Check candidate fit")
        expect(page.get_by_role("heading", name="Candidate fit", exact=True)).to_be_visible()

    with server(directory) as base:
        login()
        open_fit()
        expect(page.locator(".figure")).to_have_text("Insufficient evidence")
        follow("Update profile")
        enter("Advanced skills", "Java, JUnit")
        follow("Confirm entered details", "button")
        follow("← Back to account")
        open_fit()
        expect(page.locator(".figure")).to_have_text("61.1%")
        expect(page.locator(".rules")).to_contain_text("Unknown · Graduation year")
        expect(page.locator(".next")).to_contain_text("Confirm your graduation year")
        expect(page.locator(".estimate")).to_contain_text("27.5 of 45 known points earned")
        focus(page.get_by_text("How the points work", exact=True))
        page.keyboard.press("Enter")
        expect(page.locator("details[open]")).to_contain_text("Multiply each weight")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        follow("Check these revisions")
        earlier = page.url.removeprefix(base)
        follow("Update profile")
        enter("Graduation year", "2026")
        enter("Advanced skills", "Java, SQL, JUnit")
        enter("Projects", "Java and SQL catalogue")
        enter("Completed years of work experience", "1")
        enter("Preferred roles", "Java graduate engineer")
        follow("Confirm entered details", "button")
        follow("← Back to account")
        open_fit()
        expect(page.locator(".figure")).to_have_text("87.5%")
        expect(page.get_by_role("region", name="Mandatory mismatch")).to_contain_text("Unmet · Graduation year")
        assert page.locator("#checks").bounding_box()["y"] < page.locator("#estimate").bounding_box()["y"]
        expect(page.locator(".sources")).to_contain_text("Confirmed profile P2")
        expect(page.locator(".line")).to_have_count(8)
        follow("Check these revisions")
        current = page.url.removeprefix(base)
        assert current != earlier

    with server(directory) as base:
        login()
        assert page.goto(base + earlier).status == 409
        expect(page.get_by_role("alert")).to_contain_text("no longer current")
        expect(page.locator(".figure")).to_have_count(0)
        follow("Recalculate with latest details")
        expect(page.locator(".figure")).to_have_text("87.5%")
        follow("Check these revisions")
        assert page.url == base + current
        page.reload()
        expect(page.locator(".rules")).to_contain_text("Unmet · Graduation year")
        follow("← Opportunity details")
        expect(page.get_by_role("heading", name="Java graduate engineer")).to_be_visible()
    assert not external and not errors


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
    print("Chromium", browser.version)
    for width in (1280, 360):
        with TemporaryDirectory() as directory:
            page = browser.new_page(viewport={"width": width, "height": 800})
            page.set_default_timeout(5000)
            journey(page, directory)
            page.close()
            print(f"{width}x800 keyboard fit, mismatch, stale revision, restart and return to job passed")
    browser.close()
