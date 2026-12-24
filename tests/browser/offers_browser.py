"""P35 · keyboard-only comparison edits after sign-in, synthetic loopback fixtures."""
from contextlib import contextmanager
from pathlib import Path
from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from assisted_browser import Practice, Run
from demo_server import server
from mvp_browser import form_data
from social_browser import enter

ROOT = "/offers"
EDITS = {f"{ROOT}/{slot}/{section}" for slot in ("a", "b") for section in ("terms", "assumptions")}
READ = {"/", "/account", "/account/refresh.js", "/sign-in?returnTo=%2Faccount", ROOT} | EDITS
WRITE = {"/sign-in"} | EDITS
LABEL = "Example <b>Studio</b> & " + ("X" * 30)


@contextmanager
def visit(browser, base, run, student="A"):
    demo = Practice(browser, base, run)
    page = demo.page
    issues = []

    def allowed(req):
        path = req.url.removeprefix(base)
        return (req.method == "GET" and path in READ) or (req.method == "POST" and path in WRITE)

    def private(response):
        if response.url.startswith(base + ROOT):
            assert response.headers["cache-control"] == "no-store"
            assert "default-src 'none'" in response.headers["content-security-policy"]

    page.context.on("request", lambda req: None if allowed(req) else issues.append(req.method))
    page.context.route("**/*", lambda route: route.fallback() if allowed(route.request) else route.abort())
    page.on("response", private)
    try:
        demo.login(student)
        demo.follow("Compare offers")
        assert demo.sid() and demo.path() == ROOT
        yield demo
    finally:
        demo.finish()
        assert not issues and run.external_requests == run.external_actions == 0


def row(demo, key, a, b="Unknown"):
    expect(demo.page.locator(f"tr#{key} td")).to_have_text([a, b])


def compare(demo):
    row(demo, "fixed", "₹6,00,000", "₹6,00,001 Entered as 6.00001 LPA")
    row(demo, "firstYear", "₹6,50,000", "₹6,00,001")
    row(demo, "gross", "₹50,000", "₹50,000.08")
    row(demo, "variable", "Unknown", "₹0")
    row(demo, "location", "Pune")
    row(demo, "cash", "₹47,500")
    row(demo, "balance", "₹32,500")
    expect(demo.page.locator("#difference")).to_contain_text("Annual fixed cash · ₹1")
    expect(demo.page.locator("article h2").first).to_have_text(LABEL)
    expect(demo.page.locator("main b, script, iframe, input[type=file]")).to_have_count(0)
    assert demo.page.evaluate("Array.from(document.querySelectorAll('th,td')).every(e => e.scrollWidth <= e.clientWidth)")
    demo.layout()


def journey(browser, directory, run):
    with server(directory) as base, visit(browser, base, run) as demo:
        page = demo.page
        row(demo, "firstYear", "Unknown")
        demo.follow("Edit Offer A terms")
        enter(demo, "label", LABEL)
        enter(demo, "ctc", "8.50")
        demo.choose(page.locator("#ctcUnit"), "LPA")
        enter(demo, "fixed", "600000.1")
        enter(demo, "joining", "50000")
        demo.choose(page.locator("#joiningStatus"), "guaranteed")
        enter(demo, "joiningMonth", "1")
        enter(demo, "retention", "30000")
        demo.choose(page.locator("#retentionStatus"), "guaranteed")
        enter(demo, "retentionMonth", "13")
        enter(demo, "stock", "100000")
        enter(demo, "vesting", "Unvested until month 48")
        save = demo.button("Save Offer A terms")
        demo.focus(save)
        with page.expect_navigation() as nav:
            page.keyboard.press("Enter")
        assert nav.value.status == 422
        expect(page.get_by_role("alert")).to_contain_text("No changes saved")
        expect(page.locator("#fixed")).to_be_focused()
        expect(page.locator("#fixed")).to_have_attribute("aria-describedby", "fixed-error")
        expect(page.locator("#joining")).to_have_value("50000")
        expect(page.locator("#joiningStatus")).to_have_value("guaranteed")
        demo.layout()
        enter(demo, "fixed", "6,00,000")
        first = form_data(save)
        demo.follow("Save Offer A terms", True)
        row(demo, "gross", "₹50,000")
        row(demo, "firstYear", "₹6,50,000")
        row(demo, "cash", "Unknown")
        expect(page.locator("tr#retention td").first).to_contain_text("Month 13 · No extra cash counted")
        expect(page.locator("main")).to_contain_text("Ask whether there is a variable target")
        demo.follow("Edit Offer B terms")
        enter(demo, "fixed", "6.00001")
        demo.choose(page.locator("#fixedUnit"), "LPA")
        enter(demo, "variable", "0")
        demo.follow("Save Offer B terms", True)
        for city in ("Hyderabad", "Pune"):
            demo.follow("Edit Offer A assumptions")
            expect(page.locator("input#fixed, input#joining")).to_have_count(0)
            enter(demo, "location", city)
            if city == "Hyderabad":
                enter(demo, "deductions", "2500")
                enter(demo, "expenses", "15000")
            old = form_data(demo.button("Save Offer A assumptions"))
            demo.follow("Save Offer A assumptions", True)
            row(demo, "location", city)
            row(demo, "firstYear", "₹6,50,000", "₹6,00,001")
        assert demo.local(ROOT + "/a/terms", first).status == 303
        assert demo.local(ROOT + "/a/assumptions", dict(old, expenses="1")).status == 409
        page.reload()
        expect(page.get_by_role("status")).to_have_text("Saved comparison · Revision 4")
        compare(demo)
        demo.follow("Edit Offer A terms")
        assert form_data(demo.button("Save Offer A terms"))["fixed"] == "6,00,000"
        enter(demo, "fixed", "1")
        demo.follow("Cancel and return to comparison")
        compare(demo)
        with visit(browser, base, run, "B") as other:
            assert other.sid() != demo.sid()
            row(other, "firstYear", "Unknown")
            assert other.local(ROOT + "/a/terms", first).status == 409
            assert "Studio" not in other.local(ROOT + "/a/terms").text()
            other.follow("Edit Offer A terms")
            enter(other, "fixed", "0")
            other.follow("Save Offer A terms", True)
            row(other, "firstYear", "₹0")
        page.reload()
        compare(demo)
    with server(directory) as base, visit(browser, base, run) as demo:
        compare(demo)
        assert demo.local(ROOT + "/a/terms", first).status == 409
        demo.follow("Edit Offer B terms")
        expect(demo.page.locator("#fixedUnit")).to_have_value("LPA")
        expect(demo.page.locator("#fixed")).to_have_value("6.00001")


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
            print(f"{width}x800 P35 keyboard, reflow, correction, terms, assumptions, replay, isolation and restart "
                  "passed, 0 off-list requests, 0 external actions", flush=True)
        browser.close()
