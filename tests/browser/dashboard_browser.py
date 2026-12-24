"""Reconcile the six owner-private cards through the real demo with keyboard input."""

import os
import subprocess
from datetime import datetime, timezone, timedelta
from pathlib import Path
from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from demo_server import server


def change_permissions(folder, expose):
    if os.name == "nt":
        args = ["/grant", "*S-1-1-0:R"] if expose else ["/remove:g", "*S-1-1-0"]
        subprocess.run(["icacls.exe", folder, *args], check=True, stdout=subprocess.PIPE)
    else:
        folder.chmod(0o755 if expose else 0o700)


def journey(page, directory):
    external, errors = [], []

    def restrict(route):
        if route.request.url.startswith(base + "/"):
            route.continue_()
        else:
            external.append(route.request.resource_type)
            route.abort()

    page.route("**/*", restrict)
    page.on("pageerror", lambda _: errors.append("page error"))

    def focus(control):
        for _ in range(90):
            page.keyboard.press("Tab")
            if control.evaluate("el => document.activeElement === el"):
                assert control.evaluate("el => getComputedStyle(el).outlineStyle !== 'none'")
                return
        raise AssertionError("Control not reachable by keyboard")

    def follow(name, role="link"):
        focus(page.get_by_role(role, name=name, exact=True))
        with page.expect_navigation() as nav:
            page.keyboard.press("Enter")
        assert nav.value.status == 200
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def fill(name, text):
        focus(page.get_by_label(name, exact=True))
        page.keyboard.press("Control+a")
        page.keyboard.insert_text(text)

    def login(index=1):
        page.goto(base)
        follow("Open demo account →")
        focus(page.get_by_label("Demo account"))
        page.keyboard.press("Home")
        for _ in range(index):
            page.keyboard.press("ArrowDown")
        follow("Sign in", "button")

    def cards(profile="0 of 13", version="No version", saved=0, assessed=0, submitted=0, due=0):
        values = [profile, version, str(saved), str(assessed), str(submitted), str(due)]
        expect(page.locator(".cards .value")).to_have_text(values)
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def back_to_account():
        follow("← ScholarCamp home")
        follow("Open demo account →")

    title = "Catalogue trainee"
    date = (datetime.now(timezone.utc) + timedelta(days=3)).date().isoformat()
    with server(directory) as base:
        login()
        cards()
        follow("View submissions")
        expect(page.get_by_role("status")).to_contain_text("No submissions")
        follow("← Back to dashboard")
        follow("Start profile")
        expect(page.get_by_label("Degree", exact=True)).to_be_focused()
        page.keyboard.insert_text("B.Tech")
        fill("Graduation year", "2027")
        fill("Advanced skills", "Java, SQL, JUnit")
        follow("Save and resume later", "button")
        cards("3 of 13")
        expect(page.locator("#profile")).to_contain_text("Draft 1")
        follow("Open or resume your profile")
        follow("Confirm entered details", "button")
        follow("← Back to account")
        follow("Open résumé editor")
        follow("Save new version", "button")
        back_to_account()
        cards("3 of 13", "Version 1")
        follow("Review latest version")
        expect(page.get_by_role("heading", name="Résumé V1")).to_be_visible()
        back_to_account()
        follow("Import a job")
        fill("Job title", title)
        fill("Employer", "Sample Books")
        fill("Job description", "Build a synthetic catalogue.")
        fill("Required skills and qualifications", "Java, SQL")
        fill("Preferred skills", "JUnit")
        fill("Application deadline", date)
        follow("Import job", "button")
        follow("View opportunity and save")
        follow("Save job", "button")
        follow("Check candidate fit")
        expect(page.locator(".figure")).to_have_text("100.0%")
        follow("← Back to account")
        cards("3 of 13", "Version 1", 1, 0, 0, 1)
        expect(page.locator(".next")).to_contain_text(date)
        follow("View saved jobs")
        expect(page.locator("#matches")).to_have_text("1 opportunity")
        follow(title)
        follow("Check candidate fit")
        follow("Record fit assessment", "button")
        follow("Open fit · " + title)
        follow("← Back to account")
        cards("3 of 13", "Version 1", 1, 1, 0, 1)
        follow("View deadlines")
        follow("View job · " + title)
        follow("Track application")
        follow("Track as Saved", "button")
        follow("Start preparing", "button")
        follow("Table view")
        follow("← Back to account")
        cards("3 of 13", "Version 1", 1, 1, 0, 1)
        follow("Review opening")
        form = page.get_by_role("form", name="Applied")
        data = form.evaluate("el => Object.fromEntries(new FormData(el, el.querySelector('button')))")
        follow("Record Applied", "button")
        attempt = page.url.removeprefix(base)
        follow("Record Rejected", "button")
        back_to_account()
        page.reload()
        cards("3 of 13", "Version 1", 1, 1, 1, 0)
        follow("View submissions")
        follow("Open attempt 1 · " + title)
        assert page.url == base + attempt

    with server(directory) as base:
        login()
        cards("3 of 13", "Version 1", 1, 1, 1, 0)
        response = page.request.post(base + attempt, form=data, headers={"Origin": base}, max_redirects=0)
        assert response.status == 303 and response.headers["location"] == attempt
        follow("View submissions")
        expect(page.locator(".list li")).to_have_count(1)
        expect(page.locator(".list")).to_contain_text("Rejected")
        follow("← Back to dashboard")
        folder = Path(directory) / "jobs"
        change_permissions(folder, True)
        try:
            assert page.reload().status == 503
            expect(page.get_by_role("alert")).to_contain_text("No totals")
            expect(page.locator(".cards")).to_have_count(0)
        finally:
            change_permissions(folder, False)
        follow("Try again")
        cards("3 of 13", "Version 1", 1, 1, 1, 0)
        follow("Sign out", "button")
        login(2)
        cards()
        expect(page.locator("h1")).to_have_text("Welcome, Student B")
        for name in ("View assessments", "View deadlines", "View submissions"):
            follow(name)
            expect(page.locator(".list li")).to_have_count(0)
            expect(page.locator("body")).not_to_contain_text(title)
            follow("← Back to dashboard")
        # Change the session in the same browser context, then go back to the
        # previous student's dashboard URL through real navigation history.
        page.goto(base + "/sign-in")
        focus(page.get_by_label("Demo account"))
        page.keyboard.press("ArrowDown")
        follow("Sign in", "button")
        cards("3 of 13", "Version 1", 1, 1, 1, 0)
        page.go_back()
        page.go_back()
        expect(page.locator("h1")).to_have_text("Welcome, Student A")
        cards("3 of 13", "Version 1", 1, 1, 1, 0)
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
            print(f"{width}x800 keyboard dashboard, filtered lists, restart, retry and account switching passed")
    browser.close()
