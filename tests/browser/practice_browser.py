"""P22 keyboard review and reconciliation in synthetic, isolated browser contexts."""

from contextlib import closing
from pathlib import Path
from shutil import which
from private_temp import TemporaryDirectory
import re
import sqlite3

from playwright.sync_api import expect, sync_playwright

from demo_server import server
from preview_browser import ID, ROOT, allowed, visit


def prepare(page, follow, pick, base):
    follow("Prepare local preview")
    pick("version", 1)
    pick("group", 1)
    follow("Save draft and preview", True)
    path = page.url.removeprefix(base)
    assert re.fullmatch(ROOT + "/" + ID, path)
    follow("Review local practice")
    expect(page.get_by_role("status")).to_contain_text("Ready for review")
    expect(page.locator(".target")).to_contain_text("ScholarCamp practice desk")
    panel = page.get_by_role("region", name="Practice fields")
    for text in ("Sample Student", "2027", "Java graduate engineer", "Blue", "Résumé V1"):
        expect(panel).to_contain_text(text)
    return path


def check_counts(db, expected):
    with closing(sqlite3.connect(db)) as conn:
        counts = [conn.execute("SELECT COUNT(*) FROM " + table).fetchone()[0]
                  for table in ("practice_attempts", "practice_receipts", "practice_events")]
        assert counts == expected, counts


def journey(browser, width, directory, scenario):
    db = Path(directory) / "jobs" / "imports.sqlite"
    writes = []
    pending = scenario == "pending"
    with server(directory) as base:
        with visit(browser, base, width, "A", writes, review=True) as (page, focus, follow, pick):
            follow("Open or resume your profile")
            focus(page.locator("#year"))
            page.keyboard.type("2027")
            pick("demoName", 1)
            follow("Confirm entered details", True)
            follow("← Back to account")
            follow("Upload or download a résumé")
            follow("Edit résumé and view versions")
            focus(page.locator("#Projects"))
            page.keyboard.type("Synthetic practice project")
            follow("Save new version", True)
            follow("← ScholarCamp home")
            follow("Open demo account →")
            follow("Find opportunities")
            follow("Java graduate engineer")
            cancelled = prepare(page, follow, pick, base)
            follow("Cancel and delete draft", True)
            expect(page.locator("main")).to_contain_text("Local practice cancelled")
            check_counts(db, [0, 0, 0])

            path = prepare(page, follow, pick, base)
            assert cancelled != path
            button = page.get_by_role("button", name="Confirm local practice")
            box = page.get_by_role("checkbox", name="I reviewed these details for local practice only.")
            focus(button)
            page.keyboard.press("Enter")
            expect(box).to_be_focused()
            assert box.evaluate("e => e.validity.valueMissing")
            check_counts(db, [0, 0, 0])
            page.keyboard.press("Space")
            expect(box).to_be_checked()
            if pending:
                # This trigger exists only in the fresh test directory.
                with closing(sqlite3.connect(db)) as conn:
                    conn.execute("""CREATE TRIGGER interrupt_test BEFORE INSERT ON practice_events
                                    BEGIN SELECT RAISE(ABORT, 'test interruption'); END""")
            if scenario == "lost":
                def lose_response(route):
                    assert allowed(base, route.request, review=True)
                    response = route.fetch(max_redirects=0, max_retries=0)
                    assert response.status == 303 and response.headers["location"] == path
                    check_counts(db, [1, 1, 1])
                    route.abort("connectionclosed")

                page.route(base + path + "/confirm", lose_response, times=1)
                focus(button)
                # Chromium finishes navigating to its built-in network error page
                # after requestfailed. Wait for that load before checking the draft.
                with page.expect_event("load"):
                    with page.expect_event("requestfailed", predicate=lambda r: r.url == base + path + "/confirm"):
                        page.keyboard.press("Enter")
                assert page.goto(base + path).status == 200
            else:
                follow("Confirm local practice", True)
            assert page.url == base + path
            if pending:
                with closing(sqlite3.connect(db)) as conn:
                    conn.execute("DROP TRIGGER interrupt_test")
                expect(page.get_by_role("alert")).to_contain_text("Pending review")
                follow("Check local result")
                expect(page.get_by_role("heading", name="Uncertain result")).to_be_visible()
                expect(page.locator("form")).to_have_count(0)
            else:
                expect(page.get_by_role("status")).to_have_text("Confirmed locally · Nothing was sent.")
                receipt = page.locator("#receipt").inner_text()
                assert re.fullmatch(ID, receipt)
                page.reload()
                expect(page.locator("#receipt")).to_have_text(receipt)
                follow("View local practice events")
                event = page.get_by_role("region", name="Local practice events")
                expect(event.locator("li")).to_have_count(1)
                expect(event).to_contain_text("Confirmed locally · Java graduate engineer · Résumé V1")
                expect(page.locator("#matches")).to_contain_text("0 records")
                follow("Practice receipt " + receipt)
                assert page.url == base + path

    with server(directory) as base:
        with visit(browser, base, width, "B", writes, review=True) as (page, *_):
            for suffix in ("", "/review"):
                denied = page.goto(base + path + suffix)
                assert denied.status == 404 and "no-store" in denied.headers["cache-control"]
            assert page.goto(base + "/jobs/applications").status == 200
            expect(page.locator("main")).not_to_contain_text("Local practice events")
        with visit(browser, base, width, "A", writes, review=True) as (page, _, follow, _):
            follow("Find opportunities")
            follow("Java graduate engineer")
            follow("Prepare local preview")
            assert page.url == base + path
            if pending:
                follow("Check local result")
                expect(page.get_by_role("alert")).to_contain_text("Pending review")
            else:
                expect(page.locator("#receipt")).to_have_text(receipt)
            expect(page.locator("form")).to_have_count(0)
            assert page.goto(base + "/jobs/applications").status == 200
            expect(page.locator("#matches")).to_contain_text("0 records")
    assert writes == ["sign-in", "profile", "editor", "preview", "cancel", "preview", "confirm", "sign-in", "sign-in"]
    assert not browser.contexts
    check_counts(db, [1, 0, 0] if pending else [1, 1, 1])


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
        print("Chromium", browser.version, flush=True)
        for width in (1280, 360):
            for scenario in ("confirmed" if width == 1280 else "lost", "pending"):
                with TemporaryDirectory() as directory:
                    journey(browser, width, directory, scenario)
                assert not Path(directory).exists()
                print(f"{width}x800 P22 {scenario}, keyboard, cancel, restart, owner isolation passed, "
                      "3 contexts closed, 0 off-list requests, 0 submissions", flush=True)
        browser.close()
