"""Record an application locally with the keyboard and replay an exact request after restart."""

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
        for _ in range(100):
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

    title = "Java graduate engineer"
    attempt = title + " · Riverbend Labs · Attempt 1"
    current = page.get_by_role("region", name="Current status")
    timeline = page.get_by_role("region", name="Timeline")

    def both_views(status, applied):
        follow("Table view")
        row = page.get_by_role("row").filter(has_text=attempt)
        expect(row).to_have_count(1)
        expect(row.locator(".stage")).to_have_text(status)
        expect(row.locator("td").nth(2)).to_contain_text(applied)
        expect(row.get_by_role("link", name="V1")).to_be_visible()
        follow("Board view")
        card = page.get_by_role("region", name=status, exact=True).get_by_role("article")
        expect(card).to_have_count(1)
        expect(card).to_contain_text(attempt)
        expect(card).to_contain_text("Applied date · " + applied)
        expect(card.get_by_role("link", name="V1")).to_be_visible()
        follow(attempt)
        expect(current.locator(".stage")).to_have_text(status)
        expect(current).to_contain_text("Applied date · " + applied)

    with server(directory) as base:
        login()
        follow("Upload or download a résumé")
        follow("Edit résumé and view versions")
        enter("Projects wording", "Built a synthetic Java catalogue")
        follow("Save new version", "button")
        follow("← ScholarCamp home")
        follow("Open demo account →")
        follow("Find opportunities")
        enter("Technology", "Java")
        enter("Location", "Hyderabad")
        follow("Search jobs", "button")
        follow(title)
        follow("Save job", "button")
        follow("Track application")
        follow("Track as Saved", "button")
        url = page.url.removeprefix(base)
        expect(current).to_contain_text("Applied date · Not recorded")
        prepare = page.get_by_role("form", name="Preparing")
        focus(prepare.get_by_role("combobox"))
        page.keyboard.press("End")
        follow("Start preparing", "button")
        both_views("Preparing", "Not recorded")
        applied_form = page.get_by_role("form", name="Applied")
        expect(applied_form.locator("option:checked")).to_have_text("V1")
        applied = applied_form.locator("input[type=date]").input_value()
        data = applied_form.evaluate("el => Object.fromEntries(new FormData(el, el.querySelector('button')))")
        follow("Record Applied", "button")
        both_views("Applied", applied)
        follow("Record Interview", "button")
        page.reload()
        both_views("Interview", applied)
        expect(timeline.locator("li strong")).to_have_text(["Saved", "Preparing", "Applied", "Interview"])
        version = current.get_by_role("link", name="V1").get_attribute("href")

    with server(directory) as base:
        login()
        follow("Application tracker")
        follow(attempt)
        assert page.url.removeprefix(base) == url
        assert current.get_by_role("link", name="V1").get_attribute("href") == version
        response = page.request.post(base + url, form=data, headers={"Origin": base}, max_redirects=0)
        assert response.status == 303 and response.headers["location"] == url
        page.reload()
        both_views("Interview", applied)
        expect(timeline.locator("li strong")).to_have_text(["Saved", "Preparing", "Applied", "Interview"])
        focus(page.get_by_text("Reverse latest status", exact=True))
        page.keyboard.press("Enter")
        enter("Reason for reversing Interview", "Interview entered early")
        follow("Reverse Interview", "button")
        expect(current.locator(".stage")).to_have_text("Applied")
        expect(timeline).to_contain_text("Interview entered early")
        follow("Record Rejected", "button")
        follow("Start a new attempt")
        follow("Start attempt 2", "button")
        expect(current.locator(".stage")).to_have_text("Saved")
        expect(current).to_contain_text("Applied date · Not recorded")
        follow("Attempt 1 · Rejected")
        expect(current).to_contain_text("Applied date · " + applied)
        expect(timeline.locator("li")).to_have_count(6)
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
            print(f"{width}x800 keyboard tracker, both views, timeline, restart, exact retry, correction and new attempt passed")
    browser.close()
