"""Optional keyboard smoke. Requires Python Playwright and Chromium."""

import os
from shutil import which
from subprocess import Popen, PIPE

from playwright.sync_api import expect, sync_playwright


def journey(page, base):
    def tab(role, name):
        page.keyboard.press("Tab")
        control = page.get_by_role(role, name=name, exact=True)
        expect(control).to_be_focused()
        assert control.evaluate("el => getComputedStyle(el).outlineStyle !== 'none'")

    def enter():
        with page.expect_navigation():
            page.keyboard.press("Enter")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    page.route("**/*", lambda route: route.continue_()
               if route.request.url.startswith(base + "/") else route.abort())
    assert page.goto(base).status == 200
    tab("link", "Service health")
    tab("link", "Open demo account →")
    enter()
    expect(page).to_have_url(base + "/sign-in?returnTo=%2Faccount")
    tab("link", "← ScholarCamp home")
    tab("combobox", "Demo account")
    page.keyboard.press("ArrowDown")
    tab("button", "Sign in")
    enter()
    expect(page).to_have_url(base + "/account")
    expect(page.get_by_role("heading", name="Welcome, Student A")).to_be_visible()
    tab("link", "← ScholarCamp home")
    tab("link", "Open or resume your profile")
    tab("link", "Upload or download a résumé")
    tab("link", "Import a job")
    tab("link", "Find opportunities")
    tab("link", "Application tracker")
    tab("button", "Mark as read")
    enter()
    expect(page).to_have_url(base + "/account?record=note-a")
    page.reload()
    expect(page.get_by_text("Status Read", exact=True)).to_be_visible()
    tab("link", "← ScholarCamp home")
    tab("link", "Open or resume your profile")
    tab("link", "Upload or download a résumé")
    tab("link", "Import a job")
    tab("link", "Find opportunities")
    tab("link", "Application tracker")
    tab("button", "Mark as unread")
    tab("button", "Sign out")
    enter()
    expect(page).to_have_url(base + "/")
    page.goto(base + "/account?record=note-a")
    expect(page).to_have_url(base + "/sign-in?returnTo=%2Faccount%3Frecord%3Dnote-a")
    tab("link", "← ScholarCamp home")
    tab("combobox", "Demo account")
    tab("button", "Sign in")
    tab("button", "Account recovery")
    enter()
    expect(page.get_by_role("alert")).to_contain_text("No email was sent")


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
    print("Chromium", browser.version)
    for width, height in [(1280, 800), (360, 800)]:
        env = dict(os.environ, NODE_ENV="development", SCHOLARCAMP_DEMO_ACCOUNTS="1", PORT="0")
        with Popen(["node", "src/server.ts"], env=env, stdout=PIPE, text=True) as server:
            try:
                base = server.stdout.readline().strip().removeprefix("ScholarCamp is listening at ")
                assert base.startswith("http://127.0.0.1:")
                page = browser.new_page(viewport={"width": width, "height": height})
                journey(page, base)
                page.close()
                print(f"{width}x{height} passed")
            finally:
                server.terminate()
    browser.close()
