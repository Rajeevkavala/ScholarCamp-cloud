"""Keyboard review of a local skill suggestion against the P16 synthetic evidence."""

from datetime import datetime, timedelta, timezone
from io import BytesIO
from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright
from pypdf import PdfReader

from demo_server import server
from mvp_browser import Demo, onboard, opportunity, original, source_version


def journey(browser, base, width):
    demo = Demo(browser, base, 1280)
    page = demo.page
    demo.login("A")
    onboard(demo, False)
    original(demo, "pdf")
    state = {"deadline": (datetime.now(timezone.utc) + timedelta(days=3)).date().isoformat(),
             "v1": source_version(demo, False)}
    opportunity(demo, state, False)
    page.set_viewport_size({"width": width, "height": 800})
    console, requests = [], []
    page.on("console", lambda message: console.append(message.type))
    page.on("request", lambda req: requests.append(req.post_data or "") if req.method == "POST" else None)

    def key(control, press="Enter"):
        for _ in range(80):
            if control.evaluate("e => document.activeElement === e"):
                assert control.evaluate("e => e.matches(':focus-visible') && getComputedStyle(e).outlineStyle !== 'none'")
                page.keyboard.press(press)
                return
            page.keyboard.press("Tab")
        raise AssertionError("Draft control unreachable")

    def submit(name):
        with page.expect_navigation() as response:
            key(demo.button(name))
        assert response.value.status == 200
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")

    with page.expect_navigation():
        key(demo.link("Tailor V1 for this job"))
    expect(page.locator(".suggest")).to_contain_text("Local rules")
    expect(page.locator(".suggest")).to_contain_text("Hosted AI is off")
    expect(page.locator(".suggest")).not_to_contain_text("Docker")
    assert "Server test double" not in page.content()
    key(page.locator(".suggest summary"))
    sql = page.get_by_role("checkbox", name="SQL (advanced) · Skills, line 2")
    key(sql, "Space")
    submit("Draft skill highlights")
    expect(page.get_by_role("status")).to_be_focused()
    expect(page.get_by_role("status")).to_have_text("Pending · Highlight selected skills")
    card = page.locator("article").filter(has=page.locator("#highlight"))
    expect(card.locator(".copy").last).to_have_text("• SQL (advanced)\nJava (advanced)")
    expect(card.locator("details li")).to_have_count(1)
    expect(card.locator("details")).to_contain_text("Profile revision 1")
    expect(page.locator(".sheet")).not_to_contain_text("• SQL")
    expect(demo.button("Save as new version")).to_be_disabled()
    submit("Discard suggestion")
    expect(page.get_by_role("status")).to_contain_text("Drafting cancelled")
    expect(card).to_have_count(0)
    key(sql, "Space")
    submit("Draft skill highlights")
    for action in ("Reject", "Undo", "Accept"):
        submit(action + " · Highlight selected skills")
        expect(page.get_by_role("status")).to_be_focused()
        expect(page.locator(".sheet")).not_to_contain_text("Docker")
    expect(page.locator(".sheet")).to_contain_text("• SQL (advanced)")
    assert "Version 1" in demo.local("/account").text()
    submit("Save as new version")
    expect(page.locator("h1")).to_have_text("Résumé V2")
    page.reload()
    expect(page.locator(".change > ul li")).to_have_count(1)
    expect(page.locator(".change > ul")).to_contain_text("Local rules")
    expect(page.locator(".change details")).to_contain_text("Skills, line 1 · V1, line 2")
    with page.expect_navigation():
        key(demo.link("Export V2 on A4"))
    pdf = PdfReader(BytesIO(page.pdf(prefer_css_page_size=True)))
    text = pdf.pages[0].extract_text()
    assert text.index("SQL (advanced)") < text.index("Java (advanced)") and "Docker" not in text
    # Browser submissions contain decisions and references only. No prose or internal errors.
    assert len(requests) == 7 and not console
    assert all(not any(word in data.lower() for word in ("java", "sql", "docker", "advanced", "example.invalid"))
               for data in requests)
    assert "private-adapter-failure" not in page.content()
    demo.finish()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
    print("Chromium", browser.version, flush=True)
    for width in (1280, 360):
        with TemporaryDirectory() as directory, server(directory) as base:
            journey(browser, base, width)
        print(f"{width}x800 keyboard draft, discard, reject, undo, accept, V2 export and quiet logs passed", flush=True)
    browser.close()
