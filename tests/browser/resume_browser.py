"""Keyboard intake and downloads through a real loopback server and Chromium."""

from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from demo_server import server
from resume_fixtures import docx, pdf


def journey(page, directory):
    # Keep Chromium's native file chooser interception active before the first keypress.
    page.on("filechooser", lambda chooser: None)

    def focus(control):
        for _ in range(10):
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

    def sign_in():
        focus(page.get_by_label("Demo account"))
        page.keyboard.press("ArrowDown")
        follow("button", "Sign in")

    def submit(file, action):
        focus(page.get_by_label("Choose a résumé"))
        with page.expect_file_chooser(timeout=5000) as chooser:
            page.keyboard.press("Space")
        chooser.value.set_files(file)
        follow("button", action)
        assert page.evaluate("sessionStorage.getItem('checking') === 'yes'")
        page.evaluate("sessionStorage.removeItem('checking')")

    page.route("**/*", lambda route: route.continue_()
               if route.request.url.startswith("http://127.0.0.1:") else route.abort())
    # Observe the accessible state during submission without delaying the request.
    page.add_init_script("""
      document.addEventListener('submit', event => {
        const form = event.target;
        if (form.querySelector('[role=status]')?.textContent === 'Checking your file…'
            && form.querySelector('button').disabled) sessionStorage.setItem('checking', 'yes');
      });
    """)
    samples = [
        {"name": "Sample Java résumé.pdf", "mimeType": "application/pdf", "buffer": pdf()},
        {"name": "Second student sample.docx", "buffer": docx(),
         "mimeType": "application/vnd.openxmlformats-officedocument.wordprocessingml.document"},
    ]
    with server(directory) as base:
        page.goto(base)
        follow("link", "Open demo account →")
        sign_in()
        follow("link", "Upload or download a résumé")
        expect(page.get_by_text("No résumés saved yet.")).to_be_visible()
        submit({**samples[0], "buffer": b"renamed text"}, "Upload résumé")
        expect(page.get_by_role("alert")).to_be_focused()
        expect(page.get_by_role("alert")).to_contain_text("Choose a valid")
        submit(samples[0], "Retry upload")
        expect(page.get_by_role("status")).to_contain_text("Original saved")
        submit(samples[1], "Upload résumé")
        expect(page.get_by_role("listitem")).to_have_count(2)
        page.reload()
        expect(page.get_by_text("Parsing pending", exact=True)).to_have_count(2)

    with server(directory) as base:
        page.goto(base + "/resumes")
        expect(page).to_have_url(base + "/sign-in?returnTo=%2Fresumes")
        sign_in()
        expect(page).to_have_url(base + "/resumes")
        for sample in reversed(samples):
            focus(page.get_by_role("link", name="Download " + sample["name"]))
            with page.expect_download() as download:
                page.keyboard.press("Enter")
            assert download.value.path().read_bytes() == sample["buffer"]
            assert download.value.suggested_filename.startswith("resume-")
            assert download.value.suggested_filename.endswith(sample["name"][-4:])


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
    print("Chromium", browser.version)
    for width, height in [(1280, 800), (360, 800)]:
        with TemporaryDirectory() as directory:
            page = browser.new_page(viewport={"width": width, "height": height})
            journey(page, directory)
            page.close()
            print(f"{width}x{height} passed including retry and restart downloads")
    browser.close()
