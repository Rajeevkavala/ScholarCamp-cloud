"""Keyboard journey using only the loopback demo and synthetic jobs."""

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
    page.add_init_script("""window.addEventListener('submit', () => {
        const status = document.getElementById('loading');
        if (status && !status.hidden) sessionStorage.setItem('progress', status.textContent);
    });""")

    def focus(control):
        for _ in range(50):
            page.keyboard.press("Tab")
            if control.evaluate("el => document.activeElement === el"):
                assert control.evaluate("el => getComputedStyle(el).outlineStyle !== 'none'")
                return
        raise AssertionError("Control not reachable by keyboard")

    def follow(name, role="link", scope=None):
        focus((scope or page).get_by_role(role, name=name, exact=True))
        with page.expect_navigation() as nav:
            page.keyboard.press("Enter")
        assert nav.value.status == 200
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def enter(name, text):
        focus(page.get_by_label(name, exact=True))
        page.keyboard.press("Control+a")
        page.keyboard.press("Backspace")
        page.keyboard.insert_text(text)

    def choose(name, index):
        focus(page.get_by_label(name, exact=True))
        page.keyboard.press("Home")
        for _ in range(index):
            page.keyboard.press("ArrowDown")

    def search():
        follow("Search jobs", "button")
        assert page.evaluate("sessionStorage.getItem('progress')") == "Finding jobs…"
        expect(page.locator("#loading")).to_be_hidden()

    def sign_in():
        follow("Open demo account →")
        choose("Demo account", 1)
        follow("Sign in", "button")
        follow("Find opportunities")

    title = "Java graduate engineer"
    with server(directory) as base:
        page.goto(base)
        sign_in()
        expect(page.get_by_role("article")).to_have_count(5)
        follow("Next page")
        expect(page.get_by_text("Page 2 of 2")).to_be_visible()
        follow("Previous page")
        enter("Technology", "Java")
        enter("Location", "Hyderabad")
        choose("Open to freshers", 1)
        enter("Graduation year", "2027")
        search()
        expect(page.get_by_role("article")).to_have_count(1)
        expect(page.get_by_text("Synthetic example", exact=True)).to_be_visible()
        follow(title)
        expect(page.get_by_text("https://example.invalid/openings/01", exact=True)).to_be_visible()
        expect(page.locator("a[href^='http']")).to_have_count(0)
        follow("Save job", "button")
        assert page.evaluate("sessionStorage.getItem('progress')") == "Updating saved jobs…"
        page.reload()
        expect(page.get_by_role("button", name="Unsave job")).to_be_visible()
        follow("← Back to results")
        for label, value in [("Technology", "Java"), ("Location", "Hyderabad"),
                             ("Open to freshers", "Yes"), ("Graduation year", "2027")]:
            expect(page.get_by_label(label, exact=True)).to_have_value(value)
        focus(page.get_by_role("link", name="Edit filters"))
        page.keyboard.press("Enter")
        expect(page.locator("#filters")).to_be_focused()
        enter("Location", "")
        search()
        expect(page.get_by_role("article")).to_have_count(2)
        expect(page.get_by_role("article", name="Java platform trainee")).to_contain_text("Unknown")
        focus(page.get_by_text("More filters", exact=True))
        page.keyboard.press("Enter")
        enter("Minimum salary", "600000")
        search()
        expect(page.get_by_role("article")).to_have_count(1)
        expect(page.get_by_role("article", name=title)).to_contain_text("600000 INR · Annual")
        choose("Work mode", 1)
        search()
        expect(page.get_by_text("No jobs match.", exact=False)).to_be_visible()
        follow("Clear filters")
        expect(page.get_by_label("Technology", exact=True)).to_have_value("")
        expect(page.get_by_role("article")).to_have_count(5)

    with server(directory) as base:
        page.goto(base)
        sign_in()
        follow("Saved jobs")
        expect(page.get_by_role("article")).to_have_count(1)
        expect(page.get_by_role("article", name=title)).to_be_visible()
        follow("Unsave job", "button")
        page.reload()
        expect(page.get_by_text("No saved jobs match.", exact=False)).to_be_visible()
        follow("All jobs")
        follow("Next page")
        archived = page.get_by_role("article", name="Archived testing trainee")
        expect(archived).to_contain_text("Expired")
        follow("Save job", "button", archived)
        follow("Saved jobs")
        expect(archived).to_contain_text("Expired")
        follow("Active jobs")
        follow("Next page")
        expect(archived).to_have_count(0)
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
            print(f"{width}x800 keyboard, filters, progress, navigation, restart and saved history passed")
    browser.close()
