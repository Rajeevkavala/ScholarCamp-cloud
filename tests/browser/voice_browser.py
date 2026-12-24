"""P34 keyboard review on loopback. Replace sensitive APIs with counting stubs before app code."""
from contextlib import contextmanager
import os
import re
from shutil import which
from private_temp import TemporaryDirectory
from unittest.mock import patch
from urllib.parse import parse_qs

from playwright.sync_api import expect, sync_playwright

from assisted_browser import Practice, Run
from demo_server import server
from interview_browser import DRAFT, HOME, READ, ROLE
from mvp_browser import form_data
from preview_browser import ID
from social_browser import enter

ASSETS = {HOME + "/voice.js", HOME + "/voice-session.js"}
STUBS = """
(() => {
  function forbidden() {
    console.debug("forbidden-api");
    throw new Error("Disabled by the fixture");
  }
  for (const [target, names] of [
    [navigator, ["getUserMedia", "webkitGetUserMedia", "mozGetUserMedia"]],
    [navigator.mediaDevices, ["getUserMedia", "getDisplayMedia", "enumerateDevices"]],
    [navigator.permissions, ["query"]],
    [window, ["SpeechRecognition", "webkitSpeechRecognition", "MediaRecorder"]]
  ]) {
    for (const name of names) Object.defineProperty(target, name, {value: forbidden});
  }
})();
"""
# Wrap the actual two mock tracks to observe release, including across document exit.
INSTRUMENT = """
async () => {
  const { mockVoice } = await import(location.origin + "/interviews/voice-session.js");
  const { acquire, transcript, mode } = mockVoice;
  window.scenarioForTest = value => {
    window.scenario = value;
    mockVoice.mode = value === "unsupported" ? "unknown" : mode;
  };
  mockVoice.acquire = async signal => {
    if (window.scenario === "deny") throw new Error("simulated denial");
    if (window.scenario === "late") await new Promise(resolve => { window.grantFake = resolve; });
    const tracks = await acquire(signal);
    for (const track of tracks) {
      const stop = track.stop.bind(track);
      track.stop = () => {
        stop();
        if (track.stopped) sessionStorage.mockStops = Number(sessionStorage.mockStops || 0) + 1;
      };
    }
    return tracks;
  };
  mockVoice.transcript = async signal => {
    if (window.scenario === "error") throw new Error("simulated error");
    return transcript(signal);
  };
}
"""


@contextmanager
def visit(browser, base, run, student):
    demo = Practice(browser, base, run)
    page = demo.page
    issues, writes = [], []

    def stops():
        return page.evaluate("Number(sessionStorage.mockStops || 0)")

    def allowed(req):
        path = req.url.removeprefix(base)
        turn = re.fullmatch(HOME + "/(new/)?" + ID, path)
        if req.method == "GET":
            return turn or path in READ | ASSETS or re.fullmatch("/jobs/" + ID + r"\?result=imported", path)
        return req.method == "POST" and (turn or path in ("/sign-in", "/profile", "/jobs"))

    def observe(req):
        if not allowed(req):
            issues.append("off-list")
        if req.method == "POST" and re.fullmatch(HOME + "/" + ID, req.url.removeprefix(base)):
            fields = parse_qs(req.post_data, keep_blank_values=True)
            assert set(fields) == {"action", "answer", "basis"}
            writes.append(fields["action"][0])

    def audit(message):
        if message.text == "forbidden-api":
            issues.append("media")

    def private(response):
        if response.url.startswith(base + HOME):
            assert response.headers["cache-control"] == "no-store"
            assert "microphone=()" in response.headers["permissions-policy"]

    page.context.on("request", observe)
    page.context.route("**/*", lambda route: route.fallback() if allowed(route.request) else route.abort())
    page.on("response", private)
    page.on("console", audit)
    page.add_init_script(STUBS)
    try:
        demo.login(student)
        yield demo, stops, writes
    finally:
        demo.finish()
        assert not issues and run.external_requests == run.external_actions == 0


def tap(demo, name):
    demo.focus(demo.button(name))
    demo.page.keyboard.press("Enter")
    demo.layout()


def check(demo, selector):
    demo.focus(demo.page.locator(selector))
    demo.page.keyboard.press("Space")
    expect(demo.page.locator(selector)).to_be_checked()


def start(demo, scenario="normal"):
    page = demo.page
    page.evaluate("value => window.scenarioForTest(value)", scenario)
    tap(demo, "Try voice simulation")
    expect(page.locator("#voice-consent")).to_be_focused()
    expect(page.locator("#voice-consent")).not_to_be_checked()
    expect(demo.button("Start simulation")).to_be_disabled()
    check(demo, "#voice-consent")
    tap(demo, "Start simulation")
    expect(page.locator("#answer")).to_be_editable()
    if scenario not in ("unsupported", "deny", "late"):
        expect(demo.button("Stop and review")).to_be_focused()


def journey(browser, directory, run):
    with server(directory) as base, visit(browser, base, run, "A") as (demo, stops, writes):
        page = demo.page
        demo.follow("Open or resume your profile")
        enter(demo, "projects", "Library index")
        demo.follow("Confirm entered details", True)
        demo.follow("← Back to account")
        demo.follow("Mock interviews")
        demo.follow("Import a job")
        enter(demo, "title", ROLE)
        enter(demo, "employer", "Example Studio")
        enter(demo, "description", "Build a library search tool.")
        demo.follow("Import job", True)
        demo.follow("Practise a mock interview")
        demo.follow("Start round", True)
        path = demo.path()
        enter(demo, "answer", DRAFT)
        demo.follow("Save draft", True)
        expect(page.locator("#voice-notice")).to_contain_text("No microphone")
        expect(page.locator("#voice")).to_contain_text("Local test only")
        expect(page.locator("#voice-body")).to_be_hidden()
        expect(page.locator("audio, video, input[type=file], form #voice-text")).to_have_count(0)
        assert demo.assets == ASSETS | {"/account/refresh.js"}
        page.evaluate(INSTRUMENT)
        answer, sample = page.locator("#answer"), page.locator("#voice-text")
        status = page.locator("#voice-status")
        draft = "Unsubmitted edit"
        enter(demo, "answer", draft)
        for scenario, count in (("unsupported", 0), ("deny", 0), ("late", 2), ("error", 4), ("normal", 6)):
            start(demo, scenario)
            if scenario == "error":
                tap(demo, "Stop and review")
            if scenario in ("unsupported", "deny", "error"):
                expect(status).to_contain_text("unavailable")
                expect(page.locator("#voice-consent")).to_be_focused()
                assert "simulated " not in status.inner_text()
            tap(demo, "Discard simulation")
            if scenario == "late":
                page.evaluate("window.grantFake()")
            expect(demo.button("Try voice simulation")).to_be_focused()
            expect(answer).to_have_value(draft)
            expect(sample).to_have_value("")
            assert stops() == count and writes == ["save"]

        page.clock.install()
        start(demo)
        page.clock.fast_forward(30_001)
        expect(status).to_contain_text("timed out")
        expect(answer).to_have_value(draft)
        tap(demo, "Discard simulation")
        assert stops() == 8 and writes == ["save"]

        start(demo)
        tap(demo, "Stop and review")
        expect(sample).to_be_focused()
        expect(sample).to_have_value(re.compile("In this practice example"))
        tap(demo, "Discard simulation")
        expect(answer).to_have_value(draft)
        expect(sample).to_have_value("")
        assert stops() == 10
        start(demo)
        demo.follow("All interviews")
        assert stops() == 12 and writes == ["save"]
        demo.follow("Resume · " + ROLE)
        expect(answer).to_have_value(DRAFT)
        page.evaluate(INSTRUMENT)
        start(demo)
        enter(demo, "answer", draft)
        tap(demo, "Stop and review")
        assert stops() == 14
        expect(demo.button("Append reviewed text")).to_be_disabled()
        assert form_data(demo.button("Save draft"))["answer"] == draft
        enter(demo, "voice-text", "x" * 2000)
        check(demo, "#voice-checked")
        tap(demo, "Append reviewed text")
        expect(status).to_contain_text("within 2000 characters")
        expect(answer).to_have_value(draft)
        edit = "Edited example <b>inert</b>"
        enter(demo, "voice-text", edit)
        expect(page.locator("#voice-checked")).not_to_be_checked()
        expect(demo.button("Append reviewed text")).to_be_disabled()
        check(demo, "#voice-checked")
        tap(demo, "Append reviewed text")
        combined = draft + "\n" + edit
        expect(answer).to_be_focused()
        expect(answer).to_have_value(combined)
        expect(status).to_contain_text("Nothing saved yet")
        expect(sample).to_have_value("")
        assert writes == ["save"] and draft not in demo.local(path).text()
        demo.follow("Save draft", True)
        page.reload()
        expect(answer).to_have_value(combined)
        expect(sample).to_have_value("")
        old = form_data(demo.button("Record answer"))
        demo.follow("Record answer", True)
        expect(page.locator("article .text")).to_have_text(combined)
        expect(page.locator("article b")).to_have_count(0)
        assert writes == ["save", "save", "answer"] and demo.local(path, old).status == 409
        with visit(browser, base, run, "B") as (other, _, _):
            assert other.sid() != demo.sid()
            assert other.local(path).status == other.local(path, old).status == 404
            assert ROLE not in other.local(HOME).text()

    with server(directory) as base, visit(browser, base, run, "A") as (demo, _, writes):
        demo.follow("Mock interviews")
        demo.follow("Resume · " + ROLE)
        assert demo.path() == path and not writes
        expect(demo.page.locator("article .text")).to_have_text(combined)
        expect(demo.page.locator("#voice-body")).to_be_hidden()
        expect(demo.page.locator("#voice-text")).to_have_value("")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without optimization")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
        print("Chromium", browser.version, flush=True)
        for width in (1280, 360):
            with TemporaryDirectory() as directory, patch.dict(os.environ, SCHOLARCAMP_VOICE_MOCK="1"):
                journey(browser, directory, Run(width))
            assert not browser.contexts
            print(f"{width}x800 P34 keyboard, reflow, consent, unsupported, denial, late arrival, timeout, error, discard, exit, "
                  "review, explicit save, isolation and restart passed. 14 mock tracks stopped, "
                  "0 sensitive API calls, 0 off-list requests, 0 external actions", flush=True)
        browser.close()
