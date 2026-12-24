"""Exercise synthetic private tracker edits and the actual attachment at two widths."""

import csv
from datetime import datetime, timedelta, timezone
from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from demo_server import server
from mvp_browser import Demo


def journey(browser, directory, width):
    today = datetime.now(timezone.utc).date()
    marker = "Panel-synthetic"
    wording = 'Project, "Java" · తెలుగు\n${example} </textarea><b>literal</b>'
    with server(directory) as base:
        demo = Demo(browser, base, width)
        page = demo.page
        demo.login("A")

        def focus(control):
            for _ in range(100):
                if control.evaluate("e => e === document.activeElement"):
                    assert control.evaluate("e => e.matches(':focus-visible') && getComputedStyle(e).outlineStyle != 'none'")
                    return
                page.keyboard.press("Tab")
            raise AssertionError("Control unreachable by Tab")

        def follow(name, button=False, status=200):
            focus(demo.button(name) if button else demo.link(name))
            with page.expect_navigation() as nav:
                page.keyboard.press("Enter")
            assert nav.value.status == status
            assert page.evaluate("document.documentElement.scrollWidth === innerWidth")

        def enter(field, value):
            control = page.locator("#" + field)
            focus(control)
            if control.get_attribute("type") in ("date", "time"):
                control.fill(value)
            else:
                page.keyboard.press("Control+a")
                page.keyboard.press("Backspace")
                page.keyboard.insert_text(value)
            expect(control).to_have_value(value)

        def choose(field, index):
            focus(page.locator("#" + field))
            page.keyboard.press("Home")
            for _ in range(index):
                page.keyboard.press("ArrowDown")

        assert demo.local("/jobs/discover/demo-02/saved", {"action": "save"}).status == 303
        follow("Find opportunities")
        follow("Java graduate engineer")
        follow("Track application")
        follow("Track as Saved", True)
        follow("Private details")
        path = demo.path()
        summary = page.get_by_role("region", name="Saved details")
        enter("contact", marker)
        enter("notes", wording)
        enter("interviewDate", "2027-02-01")
        enter("interviewTime", "00:15")
        enter("offset", "IST")
        enter("due", (today - timedelta(days=1)).isoformat())
        enter("compensation", "  =1+1")
        enter("offer", "@Sample")
        follow("Save private details", True, 422)
        expect(page.get_by_role("alert")).to_be_focused()
        expect(page.locator("#notes")).to_have_value(wording)
        enter("offset", "+05:30")
        follow("Save private details", True)
        page.reload()
        expect(page.locator("#offset")).to_have_value("+05:30")
        expect(summary).to_contain_text("2027-01-31 18:45 UTC")
        expect(summary).to_contain_text("Overdue")
        expect(page.locator("b", has_text="literal")).to_have_count(0)
        enter("interviewDate", "2027-02-02")
        enter("offset", "")
        enter("due", today.isoformat())
        follow("Reschedule follow-up", True)
        expect(summary).to_contain_text("2027-02-02 00:15")
        expect(summary).to_contain_text("Offset unknown")
        expect(summary).to_contain_text("Due today")
        follow("← Attempt 1")
        expect(page.get_by_role("region", name="Current status")).to_contain_text("Applied date · Not recorded")
        follow("Table view")
        expect(page.locator("#matches")).to_contain_text("2 records")
        expect(page.locator("table")).to_contain_text("Due today")
        enter("q", marker)
        choose("status", 1)
        choose("when", 3)
        enter("from", today.isoformat())
        enter("to", today.isoformat())
        follow("Apply filters", True)
        assert marker not in page.url
        expect(page.locator("#matches")).to_contain_text("1 record")
        expect(page.locator("table")).not_to_contain_text("Cedar Workshop")
        follow("Board view")
        expect(page.locator("#q")).to_have_value(marker)
        expect(page.locator("#when")).to_have_value("due")
        expect(page.get_by_role("article")).to_have_count(1)
        expect(page.get_by_role("article")).to_contain_text("Due today")
        follow("Private details")
        follow("Complete follow-up", True)
        expect(summary).to_contain_text("Completed")
        expect(demo.button("Complete follow-up")).to_have_count(0)
        follow("← Attempt 1")
        follow("Board view")
        expect(page.get_by_role("article")).to_contain_text("Completed")
        expect(page.locator("#matches")).to_contain_text("1 record")
        link = demo.link("Download filtered CSV")
        export = link.get_attribute("href")
        assert "?filter=" in export and marker not in export
        focus(link)
        with page.expect_download() as download:
            page.keyboard.press("Enter")
        file = download.value
        assert file.suggested_filename == "scholarcamp-tracker.csv"
        with file.path().open(encoding="utf-8-sig", newline="") as stream:
            rows = list(csv.DictReader(stream, strict=True))
        assert len(rows) == 1 and len(rows[0]) == 24
        row = rows[0]
        assert row["Status"] == "Saved" and row["Applied date"] == "" and row["Employer"] == "Riverbend Labs"
        assert row["Recruiter or contact"] == marker and row["Private notes"] == wording.replace("\n", "\r\n")
        assert row["Compensation"] == "'  =1+1" and row["Offer details"] == "'@Sample"
        assert row["Follow-up state"] == "Completed" and row["Completed UTC"].endswith("Z")
        assert row["Interview date (local)"] == "2027-02-02" and row["Interview UTC"] == row["UTC offset"] == ""
        follow("Clear filters")
        expect(page.locator("#matches")).to_contain_text("2 records")
        demo.finish()

    with server(directory) as base:
        demo = Demo(browser, base, width)
        demo.login("A")
        assert demo.page.goto(base + path).status == 200
        expect(demo.page.locator("#notes")).to_have_value(wording)
        expect(demo.page.get_by_role("region", name="Saved details")).to_contain_text("Completed")
        expect(demo.page.locator("#offset")).to_have_value("")
        expect(demo.page.locator('input[name="edit"]')).to_have_value("3")
        assert demo.local(export).status == 404
        demo.finish()
        other = Demo(browser, base, width)
        other.login("B")
        for url in (path, export):
            assert other.local(url).status == 404
        assert marker not in other.local("/jobs/applications/export.csv").text()
        other.finish()


if __name__ == "__main__":
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
        for width in (1280, 360):
            with TemporaryDirectory() as directory:
                journey(browser, directory, width)
            print(f"{width}x800 private tracker, keyboard follow-up, filtered CSV and restart passed, external requests 0")
        browser.close()
