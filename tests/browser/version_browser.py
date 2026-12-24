"""Keyboard-only editor, comparison and restore against the Node entry point."""

from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from demo_server import server


def journey(context, directory):
    page = context.new_page()
    context.route("**/*", lambda route: route.continue_()
                  if route.request.url.startswith("http://127.0.0.1:") else route.abort())

    def fits():
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def focus(control):
        for _ in range(64):
            page.keyboard.press("Tab")
            if control.evaluate("el => document.activeElement === el"):
                assert control.evaluate("el => getComputedStyle(el).outlineStyle !== 'none'")
                return
        raise AssertionError("Control not reachable by keyboard")

    def follow(role, name):
        focus(page.get_by_role(role, name=name, exact=True))
        with page.expect_navigation() as navigation:
            page.keyboard.press("Enter")
        fits()
        return navigation.value.status

    def enter(label, text):
        focus(page.get_by_label(label, exact=True))
        page.keyboard.press("Control+a")
        page.keyboard.press("Backspace")
        page.keyboard.type(text)

    def login():
        focus(page.get_by_label("Demo account"))
        page.keyboard.press("ArrowDown")
        follow("button", "Sign in")

    def history():
        focus(page.get_by_role("link", name="Version history", exact=True))
        page.keyboard.press("Enter")
        expect(page.locator("#history")).to_be_focused()

    with server(directory) as base:
        page.goto(base)
        follow("link", "Open demo account →")
        login()
        follow("link", "Open or resume your profile")
        enter("Degree", "B.Tech")
        enter("Advanced skills", "Java")
        enter("Projects", "Library inventory")
        follow("button", "Confirm entered details")
        follow("link", "← Back to account")
        follow("link", "Upload or download a résumé")
        follow("link", "Edit résumé and view versions")

        preview = page.get_by_role("complementary", name="Live preview")
        expect(preview).to_contain_text("Java (advanced)")
        expect(preview).to_contain_text("Library inventory")
        expect(preview).not_to_contain_text("Experience")
        focus(page.get_by_role("button", name="Move Projects up", exact=True))
        page.keyboard.press("Enter")
        expect(page.locator("#movement")).to_contain_text("Projects moved to position 2")
        expect(preview.locator("h3")).to_have_text(["Education", "Projects", "Skills"])
        enter("Certificates wording", "Synthetic certificate")
        expect(preview).to_contain_text("Synthetic certificate")
        focus(page.get_by_label("Hide Certificates"))
        page.keyboard.press("Space")
        expect(preview).not_to_contain_text("Synthetic certificate")
        enter("Links wording", "invalid")
        assert follow("button", "Save new version") == 422
        expect(page.get_by_role("alert")).to_be_focused()
        expect(page.get_by_label("Hide Certificates")).to_be_checked()
        expect(page.get_by_label("Certificates wording")).to_have_value("Synthetic certificate")
        enter("Links wording", "")
        assert follow("button", "Save new version") == 200
        page.reload()
        expect(preview.locator("h3")).to_have_text(["Education", "Projects", "Skills"])
        expect(page.get_by_label("Hide Certificates")).to_be_checked()
        stale = context.new_page()
        stale.goto(page.url)

        enter("Projects wording", "Library catalogue <sample>")
        expect(page.locator("#count-Projects")).to_have_text("26 / 4000")
        expect(preview).to_contain_text("Library catalogue <sample>")
        expect(preview.locator("sample")).to_have_count(0)
        follow("button", "Save V2")
        page.reload()
        expect(page.get_by_role("link", name="Open V2")).to_be_visible()

        current, page = page, stale
        enter("Projects wording", "Competing edit")
        assert follow("button", "Save new version") == 409
        expect(page.get_by_role("alert")).to_contain_text("wasn’t saved")
        expect(page.get_by_label("Projects wording")).to_have_value("Competing edit")
        page.close()
        page = current
        page.bring_to_front()
        history()
        follow("button", "Compare versions")
        expect(page.get_by_role("status")).to_have_text("Changed sections · Projects")
        expect(page.get_by_text("Library catalogue <sample>", exact=True)).to_be_visible()
        follow("link", "Open V1")
        follow("button", "Restore V1 as V3")
        expect(page.get_by_label("Projects wording")).to_have_value("Library inventory")
        expect(page.get_by_role("link", name="Open V3")).to_be_visible()
        expect(page.get_by_text("Restored from V1", exact=False)).to_be_visible()

    with server(directory) as base:
        page.goto(base + "/resumes/editor")
        expect(page).to_have_url(base + "/sign-in?returnTo=%2Fresumes%2Feditor")
        login()
        expect(page.get_by_label("Projects wording")).to_have_value("Library inventory")
        expect(page.get_by_label("Hide Certificates")).to_be_checked()
        expect(page.locator("#history li")).to_have_count(3)
        history()
        follow("link", "Open V2")
        expect(page.locator(".sheet")).to_contain_text("Library catalogue <sample>")
        expect(page.locator(".sheet")).not_to_contain_text("Synthetic certificate")
    page.close()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
    print("Chromium", browser.version)
    for width in (1280, 360):
        with TemporaryDirectory() as directory:
            context = browser.new_context(viewport={"width": width, "height": 800})
            context.set_default_timeout(5000)
            journey(context, directory)
            context.close()
            print(f"{width}x800 editor, stale tab, compare, restore and restart passed")
    browser.close()
