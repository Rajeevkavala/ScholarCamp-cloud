"""P29. Real local status writes, native date controls and owner-private report links."""

from contextlib import contextmanager
from datetime import date, timedelta
from pathlib import Path
import re
from shutil import which
from private_temp import TemporaryDirectory
from uuid import uuid4

from playwright.sync_api import expect, sync_playwright

from assisted_browser import Practice, Run
from demo_server import server
from preview_browser import ID
from study_browser import approve, choose


ROOT = "/progress"
TRACK = "/jobs/applications/"
READ = {"/", "/account", "/account/refresh.js", "/sign-in?returnTo=%2Faccount", ROOT}


@contextmanager
def visit(browser, base, run, student):
    demo = Practice(browser, base, run)
    unexpected = []

    def allowed(request):
        path = request.url.removeprefix(base)
        if request.method == "GET":
            if path in READ or re.fullmatch(ROOT + r"\?filter=" + ID, path) or re.fullmatch(TRACK + ID, path):
                return True
        if request.method == "POST" and path in ("/sign-in", ROOT):
            return True
        return request.method in ("GET", "POST") and re.fullmatch("/study(/" + ID + ")?", path)

    def observe(request):
        if not allowed(request):
            unexpected.append(request.method)

    def private(response):
        if response.url.startswith(base + ROOT):
            assert response.headers["cache-control"] == "no-store"

    demo.page.context.on("request", observe)
    demo.page.context.route("**/*", lambda route: route.fallback() if allowed(route.request) else route.abort())
    demo.page.on("response", private)
    try:
        demo.login(student)
        assert demo.sid()
        yield demo
    finally:
        demo.finish()
        assert not unexpected and run.external_requests == run.external_actions == 0


def fixture(demo, today):
    # API probes share the live browser session and the P16 loopback-only
    # helper. Drive genuine P13 writes with fixed local job IDs and no redirects.
    paths = []
    for i, days in enumerate((6, 5, 2, 1, 7), start=1):
        day = (today - timedelta(days=days)).isoformat()
        start = dict(request=str(uuid4()), action="start", previous="", revision="0", date=day)
        created = demo.local(TRACK + f"job/demo-0{i}", start)
        assert created.status == 303
        path = created.headers["location"]
        assert re.fullmatch(TRACK + ID, path)
        paths.append(path)
        applied = dict(request=str(uuid4()), action="record-applied", version="", revision="1", date=day)
        for _ in range(2):
            assert demo.local(path, applied).status == 303
        if i in (1, 2, 5):
            for revision, action in [(2, "Interview"), (3, "Rejected" if i == 1 else "Offer")]:
                change = dict(request=str(uuid4()), revision=str(revision), action=action, date=today.isoformat())
                assert demo.local(path, change).status == 303
    return paths


def keyboard_date_format(browser):
    # Native date segment order follows the OS even when the page locale is US.
    # Probe a separate, offline input. Keep the journey itself keyboard-only.
    page = browser.new_page()
    try:
        for pattern, digits in (("%m%d%Y", "01232026"), ("%d%m%Y", "23012026"), ("%Y%m%d", "20260123")):
            page.set_content('<input type="date">')
            page.keyboard.press("Tab")
            page.keyboard.type(digits)
            if page.locator("input").input_value() == "2026-01-23":
                return pattern
        raise AssertionError("Unsupported keyboard date order")
    finally:
        page.close()


def period(demo, first, last):
    for name, value in (("from", first), ("to", last)):
        entry = demo.page.locator(f'input[name="{name}"]')
        demo.focus(entry)
        demo.page.keyboard.type(value.strftime(date_format))
        expect(entry).to_have_value(value.isoformat())
    demo.follow("Update dates", True)
    assert re.fullmatch(ROOT + r"\?filter=" + ID, demo.path())
    expect(demo.page.locator("#period")).to_have_text(f"{first} to {last} · UTC")


def check(page, paths, interviews, offers):
    count = len(paths)
    for stage, ids in [("Interview", interviews), ("Offer", offers)]:
        total = len(ids)
        rate = str(round(100 * total / count)) + "%"
        bar = page.get_by_role("img", name=f"{stage} · {total} of {count} · {rate}", exact=True)
        expect(bar).to_be_visible()
        width = bar.locator(".track").evaluate("e => e.firstElementChild.offsetWidth - e.offsetWidth * " + str(total / count))
        assert abs(width) <= 1
        row = page.get_by_role("row").filter(has_text=stage)
        expect(row.locator("td")).to_have_text([f"{total} / {count}", rate])
    for key, records in (("applications", paths), ("interview", interviews), ("offer", offers)):
        links = page.locator(f"#{key} + ul a").evaluate_all("links => links.map(e => e.getAttribute('href'))")
        assert sorted(links) == sorted(path + "#timeline" for path in records)


def empty(page):
    expect(page.locator("#empty")).to_contain_text("Conversion rates are unavailable")
    expect(page.locator('table, [role="img"], #applications')).to_have_count(0)


def journey(browser, directory, run):
    with server(directory) as base, visit(browser, base, run, "A") as demo:
        page = demo.page
        demo.follow("Weekly progress")
        empty(page)
        today = date.fromisoformat(page.locator('input[name="to"]').input_value())
        paths = fixture(demo, today)
        demo.follow("Dashboard")
        demo.follow("Weekly study plan")
        choose(demo, "java", "gap")
        approve(demo)
        demo.follow("Complete Java · Practice", True)
        evidence = demo.path()
        demo.follow("Complete Java · Build", True)
        latest = demo.path()
        assert evidence != latest
        demo.follow("Dashboard")
        demo.follow("Weekly progress")
        check(page, paths[:4], paths[:2], paths[1:2])
        expect(page.locator("#learning")).to_contain_text("2 tasks marked complete")
        expect(page.locator("#learning")).to_contain_text("1 of 7 days with completions · 45 estimated minutes")
        expect(page.locator("#activity li")).to_have_count(18)
        expect(page.locator("#activity li").filter(has_text="Marked complete")).to_have_count(2)
        expect(page.locator("#india")).to_contain_text("Asia/Kolkata")
        demo.follow("See completion evidence")
        assert demo.path() == latest + "#history"
        expect(page.locator("#history li")).to_have_count(2)
        demo.follow("Dashboard")
        demo.follow("Weekly progress")
        period(demo, today - timedelta(days=6), today - timedelta(days=1))
        selected = demo.path()
        check(page, paths[:4], paths[:2], paths[1:2])
        expect(page.locator("#learning")).to_contain_text("0 tasks marked complete")
        expect(page.locator("#activity")).to_contain_text("No changes recorded")
        page.reload()
        check(page, paths[:4], paths[:2], paths[1:2])
        demo.focus(demo.link("Interview"))
        page.keyboard.press("Enter")
        expect(page.locator("#interview")).to_be_focused()
        rejected = page.locator("#interview + ul a").filter(has_text="Java graduate engineer")
        demo.focus(rejected)
        with page.expect_navigation():
            page.keyboard.press("Enter")
        assert demo.path() == paths[0] + "#timeline"
        expect(page.locator(".timeline strong")).to_have_text(["Saved", "Applied", "Interview", "Rejected"])
        page.go_back()
        expect(page.locator("#period")).to_be_visible()
        period(demo, today - timedelta(days=2), today - timedelta(days=1))
        check(page, paths[2:4], [], [])
        period(demo, today, today)
        empty(page)
        demo.follow("Last seven days")
        check(page, paths[:4], paths[:2], paths[1:2])
        with visit(browser, base, run, "B") as other:
            assert other.sid() != demo.sid()
            other.follow("Weekly progress")
            empty(other.page)
            expect(other.page.locator("#activity li")).to_have_count(0)
            expect(other.page.locator("#learning")).to_contain_text("0 tasks marked complete")
            for path in [selected, latest, *paths]:
                assert other.local(path).status == 404
            assert "Java graduate engineer" not in other.page.content()
        # Switch the live session in this same context, then reload the
        # existing report tab. Neither its records nor its saved filter travel.
        previous = demo.sid()
        switched = demo.local("/sign-in", {"account": "student-b", "returnTo": ROOT})
        assert switched.status == 303 and switched.headers["location"] == ROOT
        assert demo.sid() != previous
        page.reload()
        empty(page)
        expect(page.locator("#activity li")).to_have_count(0)
        expect(page.locator("#learning")).to_contain_text("0 tasks marked complete")
        assert "Java graduate engineer" not in page.content()
        assert demo.local(selected).status == 404
        demo.layout()

    with server(directory) as base, visit(browser, base, run, "A") as demo:
        assert demo.local(selected).status == 404
        demo.follow("Weekly progress")
        check(demo.page, paths[:4], paths[:2], paths[1:2])
        expect(demo.page.locator("#learning")).to_contain_text("2 tasks marked complete")
        demo.layout()


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Run without optimization")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
        date_format = keyboard_date_format(browser)
        print("Chromium", browser.version, flush=True)
        for width in (1280, 360):
            with TemporaryDirectory() as directory:
                journey(browser, directory, Run(width))
            assert not browser.contexts and not Path(directory).exists()
            print(f"{width}x800 P29 keyboard, reflow, 2/4 and 1/4, measured zero and empty, later stages, "
                  "evidence, owner isolation, restart passed, 0 off-list requests, 0 external actions", flush=True)
        browser.close()
