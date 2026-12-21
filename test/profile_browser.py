"""Local keyboard and restart checks. Requires Python Playwright and Chromium."""

import os
from contextlib import contextmanager
from shutil import which
from subprocess import PIPE, Popen
from tempfile import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright


@contextmanager
def server(directory):
    env = dict(os.environ, NODE_ENV="development", SCHOLARCAMP_DEMO_ACCOUNTS="1",
               SCHOLARCAMP_DEMO_DATA_DIR=directory, PORT="0")
    with Popen(["node", "src/server.ts"], env=env, stdout=PIPE, text=True) as process:
        try:
            base = process.stdout.readline().strip().removeprefix("ScholarCamp is listening at ")
            assert base.startswith("http://127.0.0.1:")
            yield base
        finally:
            process.terminate()


def journey(page, directory):
    def tab_to(control):
        for _ in range(42):
            page.keyboard.press("Tab")
            if control.evaluate("el => document.activeElement === el"):
                assert control.evaluate("el => getComputedStyle(el).outlineStyle !== 'none'")
                return
        raise AssertionError("Control not reachable by keyboard")

    def follow(role, name):
        tab_to(page.get_by_role(role, name=name, exact=True))
        with page.expect_navigation():
            page.keyboard.press("Enter")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def enter(label, value):
        tab_to(page.get_by_label(label, exact=True))
        page.keyboard.press("Control+a")
        page.keyboard.type(value)

    def sign_in():
        tab_to(page.get_by_label("Demo account"))
        page.keyboard.press("ArrowDown")
        follow("button", "Sign in")

    page.route("**/*", lambda route: route.continue_()
               if route.request.url.startswith("http://127.0.0.1:") else route.abort())
    with server(directory) as base:
        page.goto(base)
        follow("link", "Open demo account →")
        sign_in()
        follow("link", "Open or resume your profile")
        enter("Degree", "B.Tech")
        enter("Graduation year", "2027")
        tab_to(page.get_by_label("Grade type", exact=True))
        page.keyboard.press("ArrowDown")
        enter("Grade", "8.40")
        enter("Grade scale", "10")
        follow("button", "Save and resume later")
        expect(page).to_have_url(base + "/account")
        follow("link", "Open or resume your profile")
        expect(page.get_by_role("status")).to_contain_text("Revision 1")
        expect(page.get_by_label("Grade", exact=True)).to_have_value("8.40")
        page.reload()
        expect(page.get_by_label("Grade scale")).to_have_value("10")

    with server(directory) as base:
        page.goto(base + "/profile")
        expect(page).to_have_url(base + "/sign-in?returnTo=%2Fprofile")
        sign_in()
        expect(page).to_have_url(base + "/profile")
        expect(page.get_by_label("Grade", exact=True)).to_have_value("8.40")
        expect(page.get_by_label("Degree")).to_have_value("B.Tech")
        enter("Branch or major", "Computer Science")
        enter("College", "Example College")
        enter("Grade", "8.50")
        enter("Intermediate skills", "SQL")
        enter("Advanced skills", "Java")
        enter("Projects", "Library inventory")
        tab_to(page.get_by_label("No work experience yet"))
        page.keyboard.press("Space")
        enter("Preferred roles", "Java developer")
        enter("Preferred cities", "Hyderabad")
        tab_to(page.get_by_label("Work arrangement"))
        page.keyboard.press("ArrowDown")
        page.keyboard.press("ArrowDown")
        enter("Availability", "July 2027")
        follow("button", "Confirm entered details")
        page.reload()
        expect(page.get_by_role("status")).to_contain_text("Revision 2 · Confirmed")
        expect(page.get_by_text("All core details entered.")).to_be_visible()
        expect(page.get_by_label("Grade", exact=True)).to_have_value("8.50")
        expect(page.get_by_label("Grade scale")).to_have_value("10")
        expect(page.get_by_label("No work experience yet")).to_be_checked()
        expect(page.get_by_label("Work arrangement")).to_have_value("Hybrid")


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
    print("Chromium", browser.version)
    for width, height in [(1280, 800), (360, 800)]:
        with TemporaryDirectory() as directory:
            page = browser.new_page(viewport={"width": width, "height": height})
            journey(page, directory)
            page.close()
            print(f"{width}x{height} passed including server restart")
    browser.close()
