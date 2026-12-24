"""Use two synthetic versions and a manual job from the real demo entry point."""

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

    with server(directory) as base:
        login()
        follow("Upload or download a résumé")
        follow("Edit résumé and view versions")
        enter("Education wording", "B.Tech 2027")
        enter("Skills wording", "JavaScript, SQL, SQL")
        enter("Projects wording", "Library catalogue")
        follow("Save new version", "button")
        enter("Projects wording", "Library catalogue\nBuilt the search service with Java")
        follow("Save new version", "button")
        follow("← ScholarCamp home")
        follow("Open demo account →")
        follow("Import a job")
        enter("Job title", "Library engineer")
        enter("Employer", "Sample Studio")
        enter("Job description", "Use JavaScript, Java, SQL and C++ to build a catalogue.")
        follow("Import job", "button")
        follow("View opportunity and save")
        follow("Check ATS keyword coverage")
        expect(page.get_by_role("status")).to_contain_text("Insufficient evidence")
        follow("Confirm and check", "button", 422)
        expect(page.get_by_role("alert")).to_be_focused()
        enter("Required terms", "Java, JavaScript, SQL, SQL, C++")
        choose("Résumé version", 1)
        follow("Confirm and check", "button")
        expect(page.locator("article")).to_have_count(1)
        expect(page.get_by_role("heading", name="Résumé V1", exact=True)).to_be_visible()
        expect(page.locator(".measure")).to_have_text("50% 2 of 4 matched")
        expect(page.locator("article")).to_contain_text("Unscored")
        expect(page.locator("article")).not_to_contain_text("Built the search service")
        focus(page.get_by_role("link", name="Skills, line 1", exact=True).first)
        page.keyboard.press("Enter")
        expect(page.locator("#v1-Skills")).to_be_focused()
        expect(page.locator("#v1-Skills")).to_contain_text("JavaScript, SQL, SQL")
        choose("Compare with", 1)
        follow("Update comparison", "button")
        expect(page.locator(".measure")).to_have_text(["50% 2 of 4 matched", "75% 3 of 4 matched"])
        expect(page.get_by_role("table", name="Coverage by résumé version").locator("td")).to_have_text(
            ["50%", "Unscored", "75%", "Unscored"])
        expect(page.get_by_text("New matches · Java", exact=False)).to_be_visible()
        expect(page.get_by_text("Job review R1 · Rubric SC-ATS-1")).to_be_visible()
        comparison = page.url.removeprefix(base)
        focus(page.get_by_role("link", name="V1 evidence"))
        page.keyboard.press("Enter")
        expect(page.locator("#v1")).to_be_focused()
        follow("Open saved preview V1")
        expect(page.locator(".sheet")).not_to_contain_text("Built the search service")
        page.go_back()
        expect(page.locator("article")).to_have_count(2)
        follow("Review latest terms")
        enter("Preferred terms", "Catalogue")
        follow("Confirm and check", "button")
        expect(page.get_by_text("Job review R2 · Rubric SC-ATS-1")).to_be_visible()
        expect(page.locator(".measure")).to_have_text(["75% 3 of 4 matched", "100% 1 of 1 matched"])

    with server(directory) as base:
        login()
        page.goto(base + comparison)
        expect(page.get_by_text("Job review R1 · Rubric SC-ATS-1")).to_be_visible()
        expect(page.locator(".measure")).to_have_text(["50% 2 of 4 matched", "75% 3 of 4 matched"])
        follow("Open résumé editor")
        expect(page.get_by_label("Projects wording")).to_have_value("Library catalogue\nBuilt the search service with Java")
        expect(page.locator("#history li")).to_have_count(2)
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
            print(f"{width}x800 keyboard review, evidence, comparison, restart and return to editor passed")
    browser.close()
