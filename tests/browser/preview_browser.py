"""P21 local practice only. Each visit gets a fresh, short-lived Chromium context."""

from contextlib import contextmanager
from pathlib import Path
import re
from shutil import which
from private_temp import TemporaryDirectory
from urllib.parse import parse_qs

from playwright.sync_api import TimeoutError as BrowserTimeout, expect, sync_playwright

from demo_server import server

ROOT = "/jobs/demo-01/preview"
ID = r"[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}"
READS = {"/", "/account", "/account/refresh.js", "/sign-in?returnTo=%2Faccount", "/profile",
         "/resumes", "/resumes/editor", "/jobs/discover", "/jobs/discover/status.js",
         "/jobs/discover/demo-01", "/jobs/applications", ROOT}
WRITES = {"/sign-in", "/profile", "/resumes/editor", ROOT}


def allowed(base, request, review=False):
    if not request.url.startswith(base + "/"):
        return False
    path = request.url.removeprefix(base)
    if review and re.fullmatch(ROOT + "/" + ID + "/review", path):
        return request.method == "GET"
    if review and re.fullmatch(ROOT + "/" + ID + "/confirm", path):
        fields = parse_qs(request.post_data or "", keep_blank_values=True)
        return (request.method == "POST" and set(fields) == {"review", "acknowledge"}
                and fields["acknowledge"] == ["local"] and len(fields["review"]) == 1)
    if request.method == "GET":
        return path in READS or re.fullmatch(ROOT + "/" + ID + "(/edit)?", path) or \
            re.fullmatch("/resumes/editor/versions/" + ID, path)
    if request.method != "POST" or not (path in WRITES or re.fullmatch(ROOT + "/" + ID + "/(edit|cancel)", path)):
        return False
    if path.startswith(ROOT):
        fields = parse_qs(request.post_data or "", keep_blank_values=True)
        keys = {"basis"} if path.endswith("/cancel") else {"basis", "version", "group"}
        return set(fields) == keys and all(len(v) == 1 for v in fields.values())
    return True


@contextmanager
def visit(browser, base, width, student, writes, stall=None, review=False):
    assert re.fullmatch(r"http://127\.0\.0\.1:\d+", base)
    context = browser.new_context(viewport={"width": width, "height": 800}, service_workers="block",
                                  accept_downloads=False)
    page = context.new_page()
    page.set_default_timeout(6000)
    errors = []
    stalled = []

    def inspect(request):
        # Also inspect redirects, which Playwright may follow without another route callback.
        if not allowed(base, request, review):
            errors.append("unexpected request")
        if request.method == "POST":
            writes.append(request.url.removeprefix(base).split("/")[-1])

    def restrict(route):
        request = route.request
        if not allowed(base, request, review):
            return route.abort()
        if stall and request.url == base + stall:
            stalled.append(route)
            return  # Hold this local GET until the navigation deadline.
        route.continue_()

    def reject(socket):
        errors.append("unexpected socket")
        socket.close()

    context.on("request", inspect)
    context.route("**/*", restrict)
    context.route_web_socket("**/*", reject)
    page.on("pageerror", lambda _: errors.append("page error"))
    page.on("download", lambda _: errors.append("unexpected download"))
    page.on("popup", lambda _: errors.append("unexpected window"))

    def focus(control):
        for _ in range(85):
            if control.evaluate("e => e === document.activeElement"):
                assert control.evaluate("e => e.matches(':focus-visible') && getComputedStyle(e).outlineStyle !== 'none'")
                return
            page.keyboard.press("Tab")
        raise AssertionError("Unreachable keyboard control")

    def follow(name, button=False):
        focus(page.get_by_role("button" if button else "link", name=name, exact=True))
        with page.expect_navigation() as nav:
            page.keyboard.press("Enter")
        assert nav.value.status == 200
        assert page.evaluate("document.documentElement.scrollWidth === innerWidth")
        if page.url.startswith(base + ROOT):
            assert "no-store" in nav.value.headers["cache-control"]
            assert page.locator("script, input[type=file], iframe").count() == 0
            expect(page.locator("main")).to_contain_text("Nothing was sent")

    def pick(field, index):
        focus(page.locator("#" + field))
        page.keyboard.press("Home")
        for _ in range(index):
            page.keyboard.press("ArrowDown")

    try:
        assert page.goto(base + "/").status == 200
        follow("Open demo account →")
        pick("account", 1 if student == "A" else 2)
        follow("Sign in", True)
        expect(page.locator("h1")).to_have_text("Welcome, Student " + student)
        assert page.evaluate("document.cookie === ''")
        yield page, focus, follow, pick
    finally:
        try:
            for pending in stalled:
                pending.abort("timedout")
        finally:
            context.close()
        assert page.is_closed() and context not in browser.contexts
        assert not errors, errors
    if stall:
        assert len(stalled) == 1


def journey(browser, directory, width):
    writes = []
    with server(directory) as base:
        with visit(browser, base, width, "A", writes) as (page, focus, follow, pick):
            follow("Open or resume your profile")
            focus(page.locator("#year"))
            page.keyboard.type("2027")
            pick("demoName", 1)
            follow("Confirm entered details", True)
            follow("← Back to account")
            follow("Upload or download a résumé")
            follow("Edit résumé and view versions")
            focus(page.locator("#Projects"))
            page.keyboard.type("Synthetic Java project")
            follow("Save new version", True)
            follow("← ScholarCamp home")
            follow("Open demo account →")
            follow("Find opportunities")
            follow("Java graduate engineer")
            follow("Prepare local preview")
            assert page.url == base + ROOT
            expect(page.locator("#name")).to_have_value("Sample Student")
            expect(page.locator("#role")).to_have_value("Java graduate engineer")
            expect(page.locator("#year")).to_have_value("2027")
            expect(page.locator("#city")).to_have_value("")
            expect(page.locator("#group")).to_have_value("")
            expect(page.locator("#version")).to_have_value("")
            expect(page.locator("main")).to_contain_text("ScholarCamp practice desk")
            expect(page.locator("main")).to_contain_text("Mapping confidence")
            pick("version", 1)
            version = "/resumes/editor/versions/" + page.locator("#version").input_value()
            follow("Save draft and preview", True)
            draft = page.url.removeprefix(base)
            assert re.fullmatch(ROOT + "/" + ID, draft)
            expect(page.get_by_role("status")).to_contain_text("Needs attention")
            expect(page.locator("main")).to_contain_text("Missing required fields · Practice group")
            follow("Edit draft")
            pick("group", 1)
            follow("Save draft and preview", True)
            expect(page.get_by_role("status")).to_have_text("Eligible for later review · Nothing was sent.")
            assert page.url == base + draft
            assert page.get_by_role("link", name="Résumé V1").get_attribute("href") == version
            expect(page.locator("main")).not_to_contain_text("Synthetic Java project")
            assert page.evaluate("document.cookie === ''")
            page.reload()
            expect(page.locator("main")).to_contain_text("Blue · Your selection")

        files = set(Path(directory).rglob("*"))
        with visit(browser, base, width, "A", writes, stall=draft) as (page, *_):
            try:
                page.goto(base + draft, timeout=500)
                raise AssertionError("Stalled fixture unexpectedly loaded")
            except BrowserTimeout:
                pass
        assert set(Path(directory).rglob("*")) == files

    with server(directory) as base:
        with visit(browser, base, width, "B", writes) as (page, *_):
            for path in [draft, draft + "/edit", version]:
                denied = page.goto(base + path)
                assert denied.status == 404 and "no-store" in denied.headers["cache-control"]
                expect(page.locator("body")).not_to_contain_text("Sample Student")
            assert page.goto(base + ROOT).status == 200
            expect(page.locator("#name")).to_have_value("")
            expect(page.locator("#version option")).to_have_count(1)
            assert page.evaluate("document.cookie === ''")

        with visit(browser, base, width, "A", writes) as (page, _, follow, pick):
            follow("Find opportunities")
            follow("Java graduate engineer")
            follow("Prepare local preview")
            assert page.url == base + draft
            expect(page.locator("main")).to_contain_text("Blue · Your selection")
            follow("Edit draft")
            expect(page.locator("#group")).to_have_value("Blue")
            pick("group", 2)
            follow("Save draft and preview", True)
            expect(page.locator("main")).to_contain_text("Green · Your selection")
            follow("Cancel and delete draft", True)
            assert page.url == base + "/jobs/discover/demo-01"
            assert page.goto(base + draft).status == 404
            assert page.goto(base + version).status == 200
            expect(page.locator(".sheet")).to_contain_text("Synthetic Java project")
            assert page.goto(base + "/jobs/applications").status == 200
            expect(page.locator("#matches")).to_contain_text("0 records")
    assert not browser.contexts
    assert writes == ["sign-in", "profile", "editor", "preview", "edit", "sign-in", "sign-in",
                      "sign-in", "edit", "cancel"]


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
        print("Chromium", browser.version, flush=True)
        for width in (1280, 360):
            with TemporaryDirectory() as directory:
                journey(browser, directory, width)
            assert not Path(directory).exists()
            print(f"{width}x800 keyboard, edit, timeout, restart, isolation, cancel and original passed, "
                  "4 contexts closed, 0 off-list requests, 0 submissions", flush=True)
        browser.close()
