"""Local keyboard, feedback, restart and network checks with synthetic jobs."""

from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from demo_server import server


def journey(page, directory):
    remote = []

    def restrict(route):
        if route.request.url.startswith(base + "/"):
            route.continue_()
        else:
            remote.append(route.request.resource_type)
            route.abort()

    def focus(control):
        for _ in range(32):
            page.keyboard.press("Tab")
            if control.evaluate("el => document.activeElement === el"):
                assert control.evaluate("el => getComputedStyle(el).outlineStyle !== 'none'")
                return
        raise AssertionError("Unreachable keyboard control")

    def follow(role, name):
        focus(page.get_by_role(role, name=name, exact=True))
        with page.expect_navigation() as navigation:
            page.keyboard.press("Enter")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
        return navigation.value.status

    def enter(label, value):
        focus(page.get_by_label(label, exact=True))
        page.keyboard.press("Control+a")
        page.keyboard.insert_text(value)

    def choose(label):
        focus(page.get_by_label(label, exact=True))
        page.keyboard.press("ArrowDown")

    def sign_in():
        choose("Demo account")
        follow("button", "Sign in")

    def listing():
        enter("Job title", "Java trainee")
        enter("Employer", "Example Studio")
        enter("Job description", "Build a library search tool.")
        enter("Location", "Hyderabad")

    def submit():
        return follow("button", "Import job")

    page.route("**/*", restrict)
    source = "https://example.invalid/jobs/42?team=java"
    with server(directory) as base:
        page.goto(base)
        follow("link", "Open demo account →")
        sign_in()
        follow("link", "Import a job")
        expect(page.get_by_text("No jobs imported yet.", exact=False)).to_be_visible()
        listing()
        enter("Source URL", "ftp://example.invalid/jobs")
        enter("Required skills and qualifications", "<b>Java</b>")
        assert submit() == 422
        expect(page.get_by_role("alert")).to_be_focused()
        expect(page.get_by_role("alert")).to_contain_text("Remove HTML tags")
        expect(page.get_by_label("Job title")).to_have_value("Java trainee")
        expect(page.get_by_label("Source URL")).to_have_value("")
        enter("Source URL", source + "&utm_source=campus")
        enter("Required skills and qualifications", "Java, SQL")
        enter("Preferred skills", "JUnit")
        enter("Graduation rules", "B.Tech, 2027 graduates")
        enter("Salary amount", "600000.00")
        choose("Currency")
        choose("Pay period")
        enter("Application deadline", "2027-02-28")
        assert submit() == 200
        expect(page.get_by_role("status")).to_contain_text("Job imported")
        expect(page.get_by_text("Manual · Unverified")).to_be_visible()
        expect(page.get_by_text(source, exact=True)).to_be_visible()
        expect(page.locator("article")).to_contain_text("600000.00")
        expect(page.locator("article")).to_contain_text("INR")
        expect(page.locator("article")).to_contain_text("Annual")
        expect(page.locator("a[href^='http']")).to_have_count(0)
        job = page.url.split("?")[0].removeprefix(base)
        follow("link", "← Import a job")
        listing()
        enter("Source URL", source + "&utm_campaign=revision")
        assert submit() == 200
        assert page.url.split("?")[0] == base + job
        expect(page.get_by_role("status")).to_contain_text("Already imported")
        expect(page.locator("details")).to_have_count(2)
        focus(page.get_by_text("Original submission 2", exact=True))
        page.keyboard.press("Enter")
        expect(page.get_by_text(source + "&utm_campaign=revision", exact=True)).to_be_visible()
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    with server(directory) as base:
        page.goto(base + "/jobs")
        expect(page).to_have_url(base + "/sign-in?returnTo=%2Fjobs")
        sign_in()
        expect(page.locator("#imports li")).to_have_count(1)
        follow("link", "Java trainee · Example Studio")
        expect(page).to_have_url(base + job)
        expect(page.locator("details")).to_have_count(2)
        expect(page.locator("article")).to_contain_text("2027-02-28")
        follow("link", "← Import a job")
        listing()
        enter("Job description", "Build a second library tool.")
        assert submit() == 200
        expect(page.get_by_text("No source URL provided.")).to_be_visible()
        expect(page.get_by_role("heading", name="Possible matches")).to_be_visible()
        follow("link", "Java trainee · Example Studio")
        expect(page).to_have_url(base + job)
    assert remote == [], "Unexpected external browser request"


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
    print("Chromium", browser.version)
    for width in (1280, 360):
        with TemporaryDirectory() as directory:
            page = browser.new_page(viewport={"width": width, "height": 800})
            page.set_default_timeout(5000)
            journey(page, directory)
            page.close()
            print(f"{width}x800 keyboard, validation, duplicate evidence, restart and local-only checks passed")
    browser.close()
