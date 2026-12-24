"""Keyboard-only review journeys, with server logs checked by demo_server."""

from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from demo_server import server
from resume_fixtures import docx, sample_pdf


def journey(page, directory, fmt):
    page.on("filechooser", lambda chooser: None)
    page.route("**/*", lambda route: route.continue_()
               if route.request.url.startswith("http://127.0.0.1:") else route.abort())

    def focus(control):
        for _ in range(30):
            page.keyboard.press("Tab")
            if control.evaluate("el => document.activeElement === el"):
                assert control.evaluate("el => getComputedStyle(el).outlineStyle !== 'none'")
                return
        raise AssertionError("Control not reachable by keyboard")

    def follow(role, name):
        focus(page.get_by_role(role, name=name, exact=True))
        with page.expect_navigation():
            page.keyboard.press("Enter")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def choose(label, steps=1):
        focus(page.get_by_label(label, exact=True))
        for _ in range(steps):
            page.keyboard.press("ArrowDown")

    def enter(label, text):
        focus(page.get_by_label(label, exact=True))
        page.keyboard.press("Control+a")
        page.keyboard.type(text)

    def login():
        choose("Demo account")
        follow("button", "Sign in")

    def upload(name, mime, data):
        focus(page.get_by_label("Choose a résumé"))
        with page.expect_file_chooser(timeout=5000) as chooser:
            page.keyboard.press("Space")
        chooser.value.set_files({"name": name, "mimeType": mime, "buffer": data})
        follow("button", "Upload résumé")
        follow("link", "Review " + name)
        follow("button", "Extract text")

    with server(directory) as base:
        page.goto(base)
        follow("link", "Open demo account →")
        login()
        follow("link", "Open or resume your profile")
        enter("Degree", "B.Sc")
        follow("button", "Confirm entered details")
        follow("link", "← Back to account")
        follow("link", "Upload or download a résumé")
        if fmt == "pdf":
            upload("Student.pdf", "application/pdf", sample_pdf("facts-pdf"))
        else:
            upload("Student.docx", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
                   docx("facts-docx"))
        expect(page.get_by_text("B.Sc", exact=True)).to_be_visible()
        expect(page.get_by_text("Education: B.Tech 2027", exact=True)).to_be_visible()
        choose("Education 1 decision", 2)
        enter("Projects 2 value", "Library inventory app")
        choose("Projects 2 decision")
        choose("Skills 3 decision")
        choose("Skills 4 decision", 2)
        choose("Experience 5 decision")
        follow("button", "Save reviewed facts")
        page.reload()
        expect(page.get_by_role("article")).to_have_count(4)
        expect(page.get_by_text("Library inventory app", exact=True)).to_be_visible()
        expect(page.get_by_text("SQL", exact=True)).to_have_count(0)
        follow("link", "← Your résumés")
        upload("Scan.pdf", "application/pdf", sample_pdf("image"))
        expect(page.get_by_role("status")).to_contain_text("No readable text")
        follow("button", "Retry extraction")
        enter("Synthetic résumé text", "Skills: Python")
        follow("button", "Review pasted text")
        choose("Skills 1 decision")
        follow("button", "Save reviewed facts")
        expect(page.get_by_text("Pasted text · Line 1")).to_be_visible()

    with server(directory) as base:
        page.goto(base + "/resumes")
        login()
        follow("link", "View confirmed résumé facts")
        expect(page.get_by_role("listitem")).to_have_count(5)
        expect(page.get_by_text("Python", exact=True)).to_be_visible()
        expect(page.get_by_text("Library inventory app", exact=True)).to_be_visible()
        follow("link", fmt.upper() + " · Line 2")
        expect(page.get_by_text("Projects: Library inventory", exact=True)).to_be_visible()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
    print("Chromium", browser.version)
    for width, fmt in [(1280, "pdf"), (360, "docx")]:
        with TemporaryDirectory() as directory:
            page = browser.new_page(viewport={"width": width, "height": 800})
            page.set_default_timeout(5000)
            journey(page, directory, fmt)
            page.close()
            print(f"{width}x800 {fmt} review, fallback, restart and quiet logs passed")
    browser.close()
