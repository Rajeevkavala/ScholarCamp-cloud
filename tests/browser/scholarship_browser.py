"""P36. Two disposable loopback servers straddle one exact deadline."""
from contextlib import contextmanager
from pathlib import Path
import re
from shutil import which
from subprocess import PIPE, Popen
from private_temp import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright

from assisted_browser import Practice, Run
from mvp_browser import form_data
from preview_browser import ID
from social_browser import enter


HOME = "/scholarships"
LANTERN = "Lantern Lab Scholarship"
TITLE = "Example <b>Fellowship</b> " + "F" * 55
NOTE = "Review the synthetic outline"
SOURCE = "https://funding.example.invalid/fictional?award=lab&year=2027"
STAMP = "2027-04-01T12:10:00+05:30"
ROOTS = {"/", "/account", "/account/refresh.js", "/sign-in", "/profile"}


@contextmanager
def fixed_server(directory, at_close):
    # Only the test constructor injects a time. No runtime clock switch.
    bootstrap = """
        import { createApp } from "./src/app/server.ts";
        const instant = Date.parse("2027-07-31T18:30:00.000Z") - Number(process.argv[3]);
        const app = createApp({ NODE_ENV: "development", SCHOLARCAMP_DEMO_ACCOUNTS: "1",
          SCHOLARCAMP_DEMO_DATA_DIR: process.argv[2] }, () => instant);
        const server = app.listen(0, "127.0.0.1", () => console.log(server.address().port));
    """
    with Popen(["node", "--input-type=module", "-", directory, "0" if at_close else "1"],
               text=True, stdin=PIPE, stdout=PIPE, stderr=PIPE) as process:
        try:
            process.stdin.write(bootstrap)
            process.stdin.close()
            port = int(process.stdout.readline())
            assert 0 < port < 65536
            yield f"http://127.0.0.1:{port}"
        finally:
            process.terminate()
            process.wait(timeout=5)
            assert not process.stdout.read() and not process.stderr.read(), "Unexpected application output"


@contextmanager
def visit(browser, base, run, student="A"):
    demo = Practice(browser, base, run)
    page = demo.page
    unexpected = []

    def allowed(request):
        if not request.url.startswith(base + "/"):
            return False
        path = urlsplit(request.url).path
        edit = re.fullmatch(HOME + "/(new|sample-lantern|" + ID + ")", path)
        if request.method == "POST":
            return edit or path in {"/sign-in", "/profile"}
        return request.method == "GET" and (edit or path in ROOTS | {HOME, HOME + "/compare", HOME + "/sample-river"})

    def private(response):
        if response.url.startswith(base + HOME):
            assert response.headers["cache-control"] == "no-store"
            assert response.headers["x-dns-prefetch-control"] == "off"

    page.context.on("request", lambda req: None if allowed(req) else unexpected.append(req.method))
    page.context.route("**/*", lambda route: route.fallback() if allowed(route.request) else route.abort())
    page.on("response", private)
    try:
        demo.login(student)
        assert demo.sid()
        yield demo
    finally:
        demo.finish()
        assert not unexpected and run.external_requests == run.external_actions == 0


def retained(demo):
    page = demo.page
    expect(page.locator(".progress")).to_have_text("Saved · Preparing · 2/3 checks")
    expect(page.locator("#notes")).to_have_value(NOTE)
    expect(page.get_by_label("I reviewed the requirements")).to_be_checked()
    expect(page.get_by_label("I checked the closing time")).to_be_checked()
    expect(page.get_by_label("I planned my next step")).not_to_be_checked()
    expect(page.locator("script, input[type=file], iframe")).to_have_count(0)
    demo.layout()


def journey(browser, directory, run):
    with fixed_server(directory, False) as base, visit(browser, base, run) as demo:
        page = demo.page
        demo.follow("Open or resume your profile")
        enter(demo, "degree", "B.Tech")
        enter(demo, "year", "2027")
        demo.follow("Confirm entered details", True)
        demo.follow("← Back to account")
        demo.follow("Scholarships and fellowships")
        expect(page.locator("#results")).to_have_text("Active · 2 listings")
        enter(demo, "q", "prototype")
        demo.choose(page.locator("#level"), "undergraduate")
        demo.follow("Filter listings", True)
        expect(page.locator("article")).to_have_count(1)
        demo.follow(LANTERN)
        expect(page.locator(".band")).to_contain_text("Profile matches the listed criteria")
        expect(page.locator(".deadline")).to_contain_text("Active deadline")
        expect(page.locator(".deadline")).to_contain_text("2027-07-31T18:30:00.000Z")
        demo.follow("Save listing", True)
        expect(page.locator(".progress")).to_have_text("Saved · No status entered · 0/3 checks")
        for label in ("I reviewed the requirements", "I checked the closing time"):
            demo.focus(page.get_by_label(label))
            page.keyboard.press("Space")
        demo.choose(page.locator("#status"), "preparing")
        enter(demo, "notes", NOTE)
        old = form_data(demo.button("Save progress"))
        demo.follow("Save progress", True)
        assert demo.local(demo.path(), old).status == 303
        page.reload()
        retained(demo)
        demo.follow("Unknown deadlines")
        demo.follow("River Atlas Scholarship")
        expect(page.locator(".deadline")).to_contain_text("Zone unknown")
        expect(page.locator(".band")).to_contain_text("Needs review")
        demo.follow("Add manual listing")
        enter(demo, "title", TITLE)
        demo.choose(page.locator("#kind"), "fellowship")
        enter(demo, "award", "Fictional study allowance")
        demo.choose(page.locator("#level"), "postgraduate")
        enter(demo, "year", "any")
        demo.choose(page.locator("#coverage"), "complete")
        enter(demo, "source", SOURCE)
        enter(demo, "sourceAt", STAMP)
        enter(demo, "deadline", "2027-08-01T00:00:00")
        enter(demo, "zone", "IST")
        add = demo.button("Add unverified listing")
        demo.focus(add)
        with page.expect_navigation() as nav:
            page.keyboard.press("Enter")
        assert nav.value.status == 422
        expect(page.locator("#zone")).to_be_focused()
        expect(page.locator("#zone")).to_have_attribute("aria-describedby", "zone-error")
        expect(page.locator("#title")).to_have_value(TITLE)
        enter(demo, "zone", "+05:30")
        create = form_data(add)
        demo.follow("Add unverified listing", True)
        path = demo.path()
        assert demo.local(HOME + "/new", create).headers["location"] == path
        expect(page.locator("article h2")).to_have_text(TITLE)
        expect(page.locator("article b")).to_have_count(0)
        expect(page.locator(".tag")).to_have_text("Manual entry · Unverified")
        expect(page.locator(".band")).to_contain_text("Unmet")
        expect(page.locator("article")).to_contain_text(STAMP)
        external = page.locator('a[rel~="external"]')
        expect(external).to_have_attribute("href", SOURCE)
        expect(external).to_have_attribute("referrerpolicy", "no-referrer")
        demo.focus(external)  # Deliberately never navigate.
        demo.follow("Save listing", True)
        demo.follow("Saved history")
        expect(page.locator("article")).to_have_count(2)
        demo.choose(page.locator("#left"), "sample-lantern")
        demo.choose(page.locator("#right"), path.split("/")[-1])
        demo.follow("Compare selected listings", True)
        expect(page.locator(".tag")).to_have_text(["Original synthetic fixture · Unverified", "Manual entry · Unverified"])
        expect(page.locator("article").first).to_contain_text("Degree level · Met")
        expect(page.locator("article").last).to_contain_text("Degree level · Unmet")
        pair = demo.path()
        with visit(browser, base, run, "B") as other:
            assert demo.sid() != other.sid()
            assert other.local(path).status == other.local(pair).status == 404
            assert other.local(HOME + "/sample-lantern", old).status == 409
            other.follow("Scholarships and fellowships")
            other.follow("Saved history")
            expect(other.page.locator("article")).to_have_count(0)
            assert NOTE not in other.local(HOME + "/sample-lantern").text()

    with fixed_server(directory, True) as base, visit(browser, base, run) as demo:
        page = demo.page
        demo.follow("Scholarships and fellowships")
        expect(page.locator("#results")).to_have_text("Active · 1 listing")
        expect(page.locator("article")).to_have_count(1)
        expect(demo.link(LANTERN)).to_have_count(0)
        demo.follow("Saved history")
        expect(page.locator("article")).to_have_count(2)
        expect(page.locator(".deadline")).to_have_text([re.compile("Expired deadline"), re.compile("Expired deadline")])
        expect(page.locator("main")).not_to_contain_text("Profile matches")
        demo.follow(TITLE)
        expect(page.locator("article")).to_contain_text(STAMP)
        expect(page.locator(".tag")).to_have_text("Manual entry · Unverified")
        demo.follow("Saved history")
        demo.follow(LANTERN)
        retained(demo)
        assert demo.local(demo.path(), old).status == 409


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
            print(f"{width}x800 P36 keyboard, comparison, validation, replay, isolation, exact close, "
                  "saved history and restart passed, 0 off-list requests, 0 external actions", flush=True)
        browser.close()
