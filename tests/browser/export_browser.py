"""Print two synthetic saved versions in Chromium. Optionally retain the PDFs for visual review."""

import argparse
import io
from pathlib import Path
from shutil import which
from private_temp import TemporaryDirectory

import pymupdf
from playwright.sync_api import expect, sync_playwright
from pypdf import PdfReader

from demo_server import server


SHORT = {
    "Education": "Example College of Engineering · Hyderabad\nB.Tech, Computer Science · 2023 - 2027",
    "Projects": "Reading room catalogue · April 2025\n"
                "• Created a searchable index of course books using Java and SQL.\n"
                "• Checked loan dates and displayed overdue returns in the student portal.",
    "Skills": "Java, SQL, Git and API testing",
    "Links": "https://example.invalid/catalogue?year=2025&view=public",
}
LONG = {
    "Education": "Example Institute of Engineering, Computing and Applied Mathematics, Department of "
                 "Computer Science and Information Technology, Centre for Undergraduate Research, Hyderabad\n"
                 "B.Tech, Computer Science · August 2023 - May 2027\nCGPA 8.40 / 10",
    "Projects": """Campus shuttle planner · January 2026
• Joined route and stop records using stable IDs in PostgreSQL.
• Added a timetable for riders who need a step-free route between labs.
• Compared arrival times against a small set of simulated journeys.

Water use dashboard · November 2025
• Read hourly meter data from a CSV file and separated missing values from zero use.
• Charted weekly totals for three campus buildings with keyboard-accessible filters.
• Documented how to repeat the analysis from an empty database.

Workshop registration · September 2025
• Created a waitlist that advances only after a confirmed cancellation.
• Tested simultaneous requests for the last place in a workshop.
• Wrote a guide to help volunteers record attendance without duplicate entries.

Study group directory · August 2025
• Built a Java search service for study groups organized by course and time.
• Reviewed empty results with students and added a way to clear individual filters.
• Wrote regression tests for groups that meet on more than one day.

Equipment register · May 2025
• Modeled lab equipment, checkout dates and maintenance windows as separate tables.
• Created sample records to exercise overdue returns and missing inventory.
• Tested the keyboard path for issuing an item and recording its return.

Accessible campus guide · March 2025
• Converted a set of building descriptions into a navigable text guide.
• Checked that headings and links remained meaningful at narrow screen widths.
• Documented the process for updating routes when buildings close.""",
    "Skills": "Languages · Java, Python, SQL\nTools · Git, PostgreSQL, Chromium\n"
              "Methods · Integration testing, data validation, accessible HTML",
    "Experience": """Software intern · Example Campus Lab · May - July 2026
• Reviewed import errors with lab coordinators and reduced duplicate form entries.
• Wrote repeatable tests for weekly summaries and corrected totals.
• Documented data checks for the next student team.
• Demonstrated the reporting workflow using synthetic examples.

Teaching assistant · Example Coding Club · January - April 2026
• Led practice sessions on joins, indexes and query plans.
• Prepared small examples showing how missing grades affect averages.
• Maintained a shared checklist for reviewing project submissions.
• Collected student questions and updated the next session's exercises.

Volunteer mentor · Example Student Society · August - December 2025
• Paired new students with project teams according to their interests.
• Prepared an introduction to version control and code review.
• Helped students describe their contributions with concrete examples.""",
    "Links": "https://example.invalid/portfolio/" + "CampusEngineeringPortfolio" * 7 + "?year=2026&lang=en\n"
             "https://example.invalid/shuttle-planner",
}


def compact_text(value):
    # Ignore line wrapping, but preserve case, punctuation, dates, bullets and order.
    return "".join(value.split())


def check_pdf(data, content, count, label):
    reader = PdfReader(io.BytesIO(data), strict=True)
    assert len(reader.pages) == count
    expected = "".join(key + value for key, value in content.items())
    pages = [page.extract_text() for page in reader.pages]
    assert all(text.strip() for text in pages)
    assert compact_text("".join(pages)) == compact_text(expected), "Unexpected print content or order"
    for title, body in content.items():
        first_entry = title + body.splitlines()[0]
        assert any(compact_text(first_entry) in compact_text(text) for text in pages), "Stranded heading"
        for block in body.split("\n\n"):
            assert any(compact_text(block) in compact_text(text) for text in pages), "Split short entry"

    links = set()
    with pymupdf.open(stream=data, filetype="pdf") as pdf:
        sizes = []
        for page in pdf:
            width, height = page.rect.width, page.rect.height
            sizes.append((round(width, 2), round(height, 2)))
            assert abs(width - 210 * 72 / 25.4) < 1 and abs(height - 297 * 72 / 25.4) < 1
            words = page.get_text("words")
            assert words
            # Allow a small rounding tolerance at the CSS 17 mm / 16 mm margins.
            for x0, y0, x1, y1, *_ in words:
                assert 46 <= x0 < x1 <= width - 46 and 43 <= y0 < y1 <= height - 43, "Outside print area"
            links.update(link["uri"] for link in page.get_links() if "uri" in link)
    assert links == set(content["Links"].splitlines()), "Missing or unexpected PDF link targets"
    print(label, "pages in points", sizes, "words per page", [len(p.split()) for p in pages],
          "links", len(links), "passed")


def journey(page, base, output):
    page.route("**/*", lambda route: route.continue_() if route.request.url.startswith(base + "/") else route.abort())
    page.add_init_script("""
      window.printCalls = 0;
      const nativePrint = window.print.bind(window);
      window.print = () => { window.printCalls++; nativePrint(); };
    """)

    def focus(control):
        for _ in range(64):
            page.keyboard.press("Tab")
            if control.evaluate("el => document.activeElement === el"):
                assert control.evaluate("el => getComputedStyle(el).outlineStyle !== 'none'")
                return
        raise AssertionError("Control not reachable by keyboard")

    def follow(name, role="link"):
        focus(page.get_by_role(role, name=name, exact=True))
        with page.expect_navigation():
            page.keyboard.press("Enter")
        assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")

    def enter(field, value):
        focus(page.get_by_label(field + " wording", exact=True))
        page.keyboard.press("Control+a")
        page.keyboard.insert_text(value)

    def history():
        focus(page.get_by_role("link", name="Version history", exact=True))
        page.keyboard.press("Enter")
        expect(page.locator("#history")).to_be_focused()

    page.goto(base)
    follow("Open demo account →")
    focus(page.get_by_label("Demo account"))
    page.keyboard.press("ArrowDown")
    follow("Sign in", "button")
    follow("Upload or download a résumé")
    follow("Edit résumé and view versions")
    enter("Education", SHORT["Education"])
    enter("Skills", SHORT["Skills"])
    enter("Projects", SHORT["Projects"])
    focus(page.get_by_role("button", name="Move Projects up", exact=True))
    page.keyboard.press("Enter")
    enter("Certificates", "Hidden example certificate")
    focus(page.get_by_label("Hide Certificates"))
    page.keyboard.press("Space")
    enter("Links", SHORT["Links"])
    follow("Save new version", "button")
    for key, value in LONG.items():
        enter(key, value)
    follow("Save new version", "button")
    page.reload()
    history()
    for number, content in [(1, SHORT), (2, LONG)]:
        follow(f"Open V{number}")
        follow(f"Export V{number} on A4")
        for style in ("Simple", "Compact"):
            if style == "Compact":
                follow("Compact")
            expect(page.get_by_role("link", name=style, exact=True)).to_have_attribute("aria-current", "page")
            expect(page.get_by_role("article")).to_have_accessible_name(f"Saved résumé V{number}")
            expect(page.locator("article h2")).to_have_text(list(content))
            expect(page.locator("article")).not_to_contain_text("Hidden example certificate")
            assert page.evaluate("document.documentElement.scrollWidth <= innerWidth")
            focus(page.get_by_role("button", name="Print / Save as PDF", exact=True))
            page.keyboard.press("Enter")
            assert page.evaluate("window.printCalls") == 1
            data = page.pdf(prefer_css_page_size=True, display_header_footer=False, tagged=True)
            label = f"v{number}-{style.lower()}"
            if output:
                (output / (label + ".pdf")).write_bytes(data)
            check_pdf(data, content, number, label)
        if number == 1:
            follow("← Back to V1")
            follow("Version history")


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--output", type=Path, help="New or empty scratch directory for four synthetic PDFs")
    args = parser.parse_args()
    if args.output:
        args.output.mkdir(mode=0o700, parents=True, exist_ok=True)
        if any(args.output.iterdir()):
            parser.error("Choose an empty output directory")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
        print("Chromium", browser.version)
        for width in (1280, 360):
            with TemporaryDirectory() as directory, server(directory) as base:
                page = browser.new_page(viewport={"width": width, "height": 800})
                page.set_default_timeout(5000)
                journey(page, base, args.output if width == 1280 else None)
                page.close()
                print(f"{width}x800 keyboard and print journey passed")
        browser.close()
