"""Synthetic networking drafts. Deny all traffic outside this local journey."""

from contextlib import contextmanager
from pathlib import Path
import re
from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from assisted_browser import Practice, Run
from demo_server import server
from mvp_browser import form_data, PROJECT
from preview_browser import ID
from social_browser import enter


ROOT = "/network"
ALIAS = "Campus desk"
COMPANY = "Example" * 16
EDIT = "  Manual wording\n</textarea><b>Check</b>\nhttps://example.invalid/fiction  "
READ = {"/", "/account", "/account/refresh.js", "/sign-in?returnTo=%2Faccount", "/profile", "/network/editor.js"}


@contextmanager
def visit(browser, base, run, student):
    demo = Practice(browser, base, run)
    page = demo.page
    blocked = []
    writes = []

    def allowed(request):
        path = request.url.removeprefix(base)
        if request.method == "GET" and path in READ:
            return True
        if request.method == "POST" and path in ("/sign-in", "/profile"):
            return True
        return request.method in ("GET", "POST") and re.fullmatch(ROOT + "(/" + ID + "){0,2}", path)

    def observe(request):
        if not allowed(request):
            blocked.append(request.method)
        if request.method == "POST" and request.url.startswith(base + ROOT):
            writes.append(request.post_data_json["action"])

    def private(response):
        if response.url.startswith(base + ROOT):
            assert response.headers["cache-control"] == "no-store"

    page.context.on("request", observe)
    page.context.route("**/*", lambda route: route.fallback() if allowed(route.request) else route.abort())
    page.on("response", private)
    try:
        demo.login(student)
        assert demo.sid()
        yield demo, writes
    finally:
        demo.finish()
        assert not blocked and run.external_requests == run.external_actions == 0


def tick(demo, label):
    checkbox = demo.page.get_by_role("checkbox", name=label)
    demo.focus(checkbox)
    demo.page.keyboard.press("Space")
    expect(checkbox).to_be_checked()


def journey(browser, directory, run):
    with server(directory) as base, visit(browser, base, run, "A") as (demo, writes):
        page = demo.page
        demo.follow("Open or resume your profile")
        enter(demo, "projects", PROJECT)
        enter(demo, "advanced", "Docker")
        demo.follow("Confirm entered details", True)
        demo.follow("← Back to account")
        demo.follow("Networking drafts")
        for name, value in [("alias", ALIAS), ("company", COMPANY), ("role", "Practice team"),
                            ("source", "Synthetic fair"), ("code", "Desk_01")]:
            enter(demo, name, value)
        tick(demo, "I confirm this code")
        add = form_data(demo.button("Add contact"))
        demo.follow("Add contact", True)
        contact = demo.path()
        assert demo.local(ROOT, add).headers["location"] == contact
        expect(page.locator("main")).to_contain_text("desk_01")
        demo.choose(page.locator("#kind"), "recruiter")
        project = page.locator("#project")
        demo.choose(project, project.locator("option").nth(1).get_attribute("value"))
        demo.follow("Preview local draft", True)
        expect(page.locator("main")).to_contain_text("Confirmed profile P1 · Projects · item 1")
        words = page.locator("#words")
        text = words.input_value()
        assert PROJECT in text and "referral" in text and "Docker" not in text and ALIAS not in text
        expect(page.locator("#length")).to_have_text(f"{len(text)} / 700 characters")
        expect(page.locator("#preview")).to_have_text(text)
        expect(page.locator("#history")).to_have_count(0)
        assert "No entries yet." in demo.local(contact).text()
        enter(demo, "words", EDIT)
        expect(page.locator("#length")).to_have_text(f"{len(EDIT)} / 700 characters")
        expect(page.locator("#mode")).to_have_text("Manual wording · unverified")
        assert page.locator("#preview").text_content() == EDIT
        expect(page.locator("b")).to_have_count(0)
        demo.layout()
        if run.width == 360:
            page.evaluate("Object.defineProperty(navigator, 'clipboard', {value: undefined})")
        demo.focus(demo.button("Copy preview"))
        page.keyboard.press("Enter")
        if run.width == 360:
            expect(page.locator("#feedback")).to_contain_text("Text selected")
            expect(words).to_be_focused()
            assert words.evaluate("e => e.selectionStart === 0 && e.selectionEnd === e.value.length")
        else:
            expect(page.locator("#feedback")).to_contain_text("Preview copied. Nothing sent.")
        assert writes == ["add", "preview"]
        assert "No entries yet." in demo.local(contact).text()
        save = form_data(demo.button("Save draft"))
        demo.follow("Save draft", True)
        draft = demo.path()
        assert demo.local(contact, save).headers["location"] == draft
        page.reload()
        expect(words).to_have_value(EDIT)
        expect(page.locator("#history li")).to_have_count(1)
        expect(page.locator("h1")).to_have_text("Recruiter · Draft")
        stale = form_data(demo.button("Save wording"))
        enter(demo, "words", text)
        expect(demo.button("Mark as sent manually")).to_be_disabled()
        demo.follow("Save wording", True)
        assert demo.local(draft, stale).status == 409
        expect(page.locator("#mode")).to_have_text("Local template")
        assert writes == ["add", "preview", "save", "save"]
        tick(demo, "I am recording a simulated send")
        mark = form_data(demo.button("Mark as sent manually"))
        demo.follow("Mark as sent manually", True)
        assert demo.local(draft, mark).status == 303
        expect(page.locator("#history li")).to_have_count(2)
        tick(demo, "I am recording a simulated reply")
        demo.follow("Record reply", True)
        demo.follow("Close entry", True)
        stages = ["Draft", "User-marked sent", "Reply", "Closed"]
        expect(page.locator("#history li")).to_contain_text(stages)
        demo.follow("Back to " + ALIAS)
        page.locator("#due").fill("2027-08-14")
        demo.follow("Set reminder", True)
        page.locator("#due").fill("2027-08-16")
        reschedule = form_data(demo.button("Reschedule reminder"))
        demo.follow("Reschedule reminder", True)
        assert demo.local(contact, reschedule).status == 303
        demo.follow("Complete reminder", True)
        expect(page.locator("#reminder")).to_contain_text("Completed · 2027-08-16 UTC")
        assert writes == ["add", "preview", "save", "save", "sent", "reply", "close", "schedule", "schedule", "complete"]
        with visit(browser, base, run, "B") as (other, _):
            assert other.sid() != demo.sid()
            other.follow("Networking drafts")
            expect(other.page.locator("main")).to_contain_text("Private contacts (0)")
            for path, form in [(contact, save), (draft, mark)]:
                response = other.page.goto(base + path)
                assert response.status == 404 and PROJECT not in response.text() and ALIAS not in response.text()
                assert other.local(path, form).status == 404
            assert other.local(ROOT, add).status == 409

    with server(directory) as base, visit(browser, base, run, "A") as (demo, writes):
        page = demo.page
        demo.follow("Networking drafts")
        expect(page.locator("main")).to_contain_text("Private contacts (1)")
        demo.follow(ALIAS + " · " + COMPANY)
        assert demo.path() == contact
        expect(page.locator("#reminder")).to_contain_text("Completed · 2027-08-16 UTC")
        demo.follow("Recruiter · Closed")
        assert demo.path() == draft
        expect(page.locator("#words")).to_have_value(text)
        expect(page.locator("#history li")).to_have_count(4)
        expect(page.locator("#history li")).to_contain_text(stages)
        tick(demo, "Remove this entry")
        demo.follow("Remove entry", True)
        expect(page.locator("main")).to_contain_text("No entries yet.")
        demo.focus(page.locator("summary"))
        page.keyboard.press("Enter")
        enter(demo, "role", "Revised practice team")
        expect(page.locator("[name=confirmCode]")).not_to_be_checked()
        tick(demo, "I confirm this code")
        demo.follow("Save contact changes", True)
        expect(page.locator("main")).to_contain_text("Revised practice team")
        tick(demo, "Remove this contact")
        demo.follow("Remove contact", True)
        expect(page.locator("main")).to_contain_text("Private contacts (0)")
        assert demo.local(draft).status == demo.local(contact).status == 404
        assert writes == ["remove", "edit", "delete"]


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without optimization")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
        print("Chromium", browser.version, flush=True)
        for width in (1280, 360):
            with TemporaryDirectory() as directory:
                journey(browser, directory, Run(width))
            assert not browser.contexts and not Path(directory).exists()
            mode = "clipboard write" if width == 1280 else "manual copy fallback"
            print(f"{width}x800 P25 keyboard, focus, {mode}, history, reminder, retry, stale, restart, "
                  "edit, removal and isolation passed, 0 off-list requests and 0 external actions", flush=True)
        browser.close()
