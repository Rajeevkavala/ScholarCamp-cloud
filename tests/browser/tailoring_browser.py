"""Tailor a confirmed synthetic résumé using keyboard navigation on loopback."""

from io import BytesIO
from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from pypdf import PdfReader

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

    def disclose(text):
        focus(page.get_by_text(text, exact=True))
        page.keyboard.press("Enter")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    project = "Built a Java catalogue with SQL"
    with server(directory) as base:
        login()
        follow("Open or resume your profile")
        enter("Degree", "B.Tech")
        enter("Graduation year", "2027")
        enter("Advanced skills", "Java")
        enter("Projects", "Created an HTML reading list\n" + project)
        follow("Confirm entered details", "button")
        follow("← Back to account")
        follow("Upload or download a résumé")
        follow("Edit résumé and view versions")
        follow("Save new version", "button")
        enter("Projects wording", "Different version")
        follow("Save new version", "button")
        follow("← ScholarCamp home")
        follow("Open demo account →")
        follow("Import a job")
        enter("Job title", "Catalogue developer")
        enter("Employer", "Sample Studio")
        enter("Job description", "Build a Java and SQL catalogue. Docker and HTML preferred.")
        enter("Required skills and qualifications", "Java, SQL")
        enter("Preferred skills", "Docker, HTML")
        follow("Import job", "button")
        follow("Check ATS keyword coverage")
        choose("Résumé version", 1)
        follow("Confirm and check", "button")
        report = page.url.removeprefix(base)
        follow("Tailor V1 for this job")
        expect(page.locator("article")).to_have_count(3)
        expect(page.locator(".open")).to_contain_text("Docker")
        expect(page.locator(".sheet")).not_to_contain_text("Docker")
        expect(page.locator(".sheet")).not_to_contain_text("Different version")
        expect(page.get_by_role("button", name="Save as new version")).to_be_disabled()
        keep = "Keep projects with required terms"
        disclose("Source evidence · " + keep)
        expect(page.locator("details[open]")).to_contain_text("Profile revision 1")
        for action, label, status in [("Accept", keep, "Accepted"), ("Reject", "Lead with relevant sections", "Rejected"),
                                      ("Accept", "Format projects as bullets", "Accepted"),
                                      ("Undo", "Format projects as bullets", "Pending")]:
            follow(action + " · " + label, "button")
            expect(page.get_by_role("status")).to_be_focused()
            expect(page.get_by_role("status")).to_have_text(status + " · " + label)
            expect(page.locator(".sheet")).not_to_contain_text("HTML")
        expect(page.locator(".sheet h3")).to_have_text(["Education", "Skills", "Projects"])
        expect(page.locator(".sheet p").last).to_have_text(project)
        expect(page.locator(".result")).to_contain_text("Preferred · 50% (1/2) → 0% (0/2)")
        expect(page.locator(".finish")).to_contain_text("1 of 3 accepted")
        follow("Save as new version", "button")
        expect(page.get_by_role("heading", name="Résumé V3", exact=True)).to_be_visible()
        saved = page.url.removeprefix(base)
        page.reload()
        expect(page.locator(".change")).to_contain_text("Tailored for Catalogue developer · Sample Studio")
        expect(page.locator(".change")).to_contain_text("Review R1 · SC-TAILOR-1")
        expect(page.locator(".change > ul li")).to_have_count(1)
        expect(page.locator(".change > ul")).to_contain_text(keep)
        association = page.locator(".change").inner_text()
        job = page.locator(".change a[href^='/jobs/discover/']").get_attribute("href")
        disclose("Claim sources (4)")
        expect(page.locator(".change details")).to_contain_text("Projects, line 1 · V1, line 2 · Profile revision 1")
        follow("Compare keyword coverage · SC-ATS-1")
        assert page.url.removeprefix(base) == report + "&compare=" + saved.split("/")[-1]
        expect(page.locator("table td")).to_have_text(["100%", "50%", "100%", "0%"])
        expect(page.get_by_text("Lost matches · HTML", exact=False)).to_be_visible()

    with server(directory) as base:
        login()
        follow("Upload or download a résumé")
        follow("Edit résumé and view versions")
        expect(page.locator("#history")).to_contain_text("Tailored from V1")
        follow("Open V3")
        assert page.url.removeprefix(base) == saved
        assert page.locator(".change").inner_text() == association
        assert page.locator(".change a[href^='/jobs/discover/']").get_attribute("href") == job
        assert page.locator(".change a[href*='?version=']").get_attribute("href") == report + "&compare=" + saved.split("/")[-1]
        disclose("Claim sources (4)")
        expect(page.locator(".change details")).to_contain_text("V1, line 2 · Profile revision 1 · " + project)
        follow("V1, line 2 · Projects")
        expect(page.locator("#source-Projects-2")).to_be_visible()
        expect(page.locator("#source-Projects-2")).to_have_text(project)
        expect(page.locator(".sheet")).to_contain_text("Created an HTML reading list")
        follow("Version history")
        follow("Open V3")
        follow("Export V3 on A4")
        expect(page.get_by_role("article", name="Saved résumé V3")).to_contain_text(project)
        focus(page.get_by_role("button", name="Print / Save as PDF"))
        pdf = PdfReader(BytesIO(page.pdf(prefer_css_page_size=True)))
        assert len(pdf.pages) == 1
        text = pdf.pages[0].extract_text()
        assert project in text and "Java (advanced)" in text
        assert not any(value in text for value in ["Docker", "HTML", "Different version", "SC-TAILOR", "•"])
        assert abs(float(pdf.pages[0].mediabox.width) - 595) < 2
        assert abs(float(pdf.pages[0].mediabox.height) - 842) < 2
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
            print(f"{width}x800 keyboard tailoring, undo, coverage, restart, provenance and A4 variant passed")
    browser.close()
