"""P28 text practice from the local dashboard, with a fresh context per sign-in."""

from contextlib import contextmanager
from pathlib import Path
import re
from shutil import which
from subprocess import PIPE, Popen
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from assisted_browser import Practice, Run
from demo_server import server
from mvp_browser import form_data
from preview_browser import ID
from social_browser import enter


HOME = "/interviews"
ROLE = "Java trainee"
PROJECT = "Library index <b>sample</b> & " + "Index" * 42
DRAFT = "I tested the Library index in Java.\n</textarea><b>synthetic</b>"
READ = {"/", "/account", "/account/refresh.js", "/sign-in?returnTo=%2Faccount", HOME, "/profile", "/jobs"}


# Only this disposable server constructs createApp with a failing selector.
# The normal command, forms, environment and stored rounds cannot turn it on.
@contextmanager
def failing_server(directory):
    bootstrap = """
        import { createApp } from "./src/app/server.ts";
        const app = createApp({ NODE_ENV: "development", SCHOLARCAMP_DEMO_ACCOUNTS: "1",
          SCHOLARCAMP_DEMO_DATA_DIR: process.argv[2] }, Date.now, undefined,
          () => { throw new Error("private selector failure"); });
        const server = app.listen(0, "127.0.0.1", () => console.log(server.address().port));
    """
    with Popen(["node", "--input-type=module", "-", directory], text=True,
               stdin=PIPE, stdout=PIPE, stderr=PIPE) as process:
        try:
            process.stdin.write(bootstrap)
            process.stdin.close()
            port = int(process.stdout.readline())
            assert 0 < port < 65536
            yield f"http://127.0.0.1:{port}"
        finally:
            process.terminate()
            process.wait(timeout=5)
            assert not process.stdout.read() and not process.stderr.read(), "Unexpected feedback server output"


@contextmanager
def visit(browser, base, run, student):
    demo = Practice(browser, base, run)
    page = demo.page
    unexpected = []

    def allowed(request):
        path = request.url.removeprefix(base)
        if request.method == "GET" and (path in READ or re.fullmatch("/jobs/" + ID + r"\?result=imported", path)):
            return True
        if request.method == "POST" and path in ("/sign-in", "/profile", "/jobs"):
            return True
        return request.method in ("GET", "POST") and re.fullmatch(HOME + "/(new/)?" + ID, path)

    def observe(request):
        if not allowed(request):
            unexpected.append(request.method)

    def private(response):
        if response.url.startswith(base + HOME):
            assert response.headers["cache-control"] == "no-store"

    page.context.on("request", observe)
    page.context.route("**/*", lambda route: route.fallback() if allowed(route.request) else route.abort())
    page.on("response", private)
    try:
        demo.login(student)
        assert demo.sid()
        yield demo
    finally:
        demo.finish()
        assert not unexpected and run.external_requests == run.external_actions == 0


def transcript(page):
    expect(page.locator("article h3")).to_have_text([
        "Question 1 of 3 · Project", "Follow-up to question 1",
        "Question 2 of 3 · Technical", "Question 3 of 3 · Job description",
    ])
    expect(page.locator("article .feedback")).to_have_count(3)
    expect(page.locator("article").nth(2)).to_contain_text("Skipped")
    expect(page.locator("article").nth(2).locator(".feedback, .text")).to_have_count(0)
    expect(page.locator("article .text").first).to_have_text(DRAFT)
    expect(page.locator("article .feedback").first).to_contain_text("“Library” also appears")
    expect(page.locator("article .feedback").first).to_contain_text("Add a reason")
    expect(page.locator("article .text").last).to_have_text("I would clarify the library search scope.")
    expect(page.locator("main")).to_contain_text("2 answered · 1 skipped")
    expect(page.locator("b, script, audio, iframe, input[type=file], textarea")).to_have_count(0)


def journey(browser, directory, run):
    with server(directory) as base, visit(browser, base, run, "A") as demo:
        page = demo.page
        demo.follow("Open or resume your profile")
        enter(demo, "degree", "B.Tech")
        enter(demo, "advanced", "Java")
        enter(demo, "projects", PROJECT)
        demo.follow("Confirm entered details", True)
        demo.follow("← Back to account")
        demo.follow("Mock interviews")
        demo.follow("Import a job")
        enter(demo, "title", ROLE)
        enter(demo, "employer", "Example Studio")
        enter(demo, "description", "Build a library search tool.")
        demo.follow("Import job", True)
        demo.follow("Practise a mock interview")
        setup = demo.path()
        expect(page.locator("main")).to_contain_text("Confirmed profile revision 1")
        demo.choose(page.locator("#track"), "build")
        start = form_data(demo.button("Start round"))
        demo.follow("Start round", True)
        path = demo.path()
        assert demo.local(setup, start).headers["location"] == path
        expect(page.locator("#question")).to_contain_text("Project")
        expect(page.locator(".source")).to_contain_text("Library index <b>sample</b>")
        demo.focus(demo.button("Record answer"))
        page.keyboard.press("Enter")
        expect(page.locator("#answer")).to_be_focused()
        enter(demo, "answer", DRAFT)
        old = form_data(demo.button("Record answer"))
        demo.follow("Save draft", True)
        assert demo.local(path, old).status == 409
        page.reload()
        expect(page.locator("#answer")).to_have_value(DRAFT)
        expect(page.locator("b, article, script")).to_have_count(0)
        with visit(browser, base, run, "B") as other:
            assert demo.sid() != other.sid()
            other.follow("Mock interviews")
            expect(other.page.locator("#history")).to_contain_text("No rounds")
            for url, form in ((setup, start), (path, old)):
                assert other.local(url, form).status == 404
                r = other.page.goto(base + url)
                assert r.status == 404 and "Library" not in r.text()
        demo.layout()

    with server(directory) as base, visit(browser, base, run, "A") as demo:
        page = demo.page
        demo.follow("Mock interviews")
        demo.follow("Resume · " + ROLE)
        assert demo.path() == path
        expect(page.locator("#answer")).to_have_value(DRAFT)
        demo.follow("Record answer", True)
        expect(page.locator("#prompt")).to_contain_text("Which edge case")
        expect(page.locator("article .feedback q")).to_have_text(DRAFT)
        enter(demo, "answer", "I would try duplicate titles.")
        demo.follow("Record answer", True)
        expect(page.locator("#question")).to_contain_text("Technical")
        demo.follow("Skip question", True)
        expect(page.locator("#question")).to_contain_text("Job description")
        enter(demo, "answer", "I would clarify the library search scope.")
        demo.follow("Record answer", True)
        finish = form_data(demo.button("Finish round"))
        demo.follow("Finish round", True)
        assert demo.local(path, finish).status == 409
        transcript(page)
        assert demo.assets == {"/account/refresh.js"}

    with server(directory) as base, visit(browser, base, run, "A") as demo:
        demo.follow("Mock interviews")
        demo.follow("Read transcript · " + ROLE)
        assert demo.path() == path
        transcript(demo.page)
        demo.page.reload()
        transcript(demo.page)
        demo.layout()
        with visit(browser, base, run, "B") as other:
            assert other.local(path).status == 404
            assert ROLE not in other.local(HOME).text()

    with failing_server(directory) as base, visit(browser, base, run, "A") as demo:
        page = demo.page
        demo.follow("Mock interviews")
        demo.follow(ROLE + " · Example Studio")
        demo.choose(page.locator("#track"), "reflect")
        demo.follow("Start round", True)
        expect(page.locator("#question")).to_contain_text("Résumé")
        expect(page.locator("main")).to_contain_text("Feedback test double")
        enter(demo, "answer", "Initial draft")
        demo.follow("Save draft", True)
        answer = "I would discuss the Java project from my B.Tech coursework."
        enter(demo, "answer", answer)
        demo.follow("Record answer", True)
        page.reload()
        expect(page.get_by_role("alert")).to_contain_text("Simulated feedback unavailable")
        expect(page.locator("#answer")).to_have_value(answer)
        expect(page.locator("article")).to_have_count(0)
        assert "private selector failure" not in page.content()
        demo.follow("Use offline feedback", True)
        expect(page.locator("article .feedback q")).to_have_text(answer)
        expect(page.locator("article")).to_have_count(1)
        demo.follow("Skip follow-up", True)
        expect(page.locator("#question")).to_contain_text("Behavioral")
        demo.follow("Skip question", True)
        expect(page.locator("#question")).to_contain_text("HR")
        demo.follow("Skip question", True)
        demo.follow("Finish round", True)
        expect(page.locator("article .feedback")).to_have_count(1)
        expect(page.locator("main")).to_contain_text("1 answered · 2 skipped")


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
            print(f"{width}x800 P28 keyboard, reflow, saved draft, two restarts, follow-up, skip, "
                  "finished transcript, owner isolation and offline fallback passed, 0 off-list requests, 0 external actions", flush=True)
        browser.close()
