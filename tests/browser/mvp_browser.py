"""Repeat one browser journey after a Node restart with the same private demo data."""

from datetime import datetime, timedelta, timezone
from io import BytesIO
from shutil import which
from private_temp import TemporaryDirectory
from urllib.parse import urlsplit

from playwright.sync_api import expect, sync_playwright
from pypdf import PdfReader

from demo_server import server
from resume_fixtures import docx, sample_pdf


TITLE = "Catalogue developer"
EMPLOYER = "Example Catalogue Studio"
PROJECT = "Built a Java catalogue with SQL"
COLLEGE = "Sample College of Engineering"
PROFILE = dict(degree="B.Tech", branch="CSE", college=COLLEGE, year="2027", grade="8.40",
               scale="10", advanced="Java, SQL", projects=PROJECT, roles=TITLE,
               cities="Hyderabad", availability="July 2027")
EMPTY = ["0 of 13", "No version", "0", "0", "0", "0"]
COMPLETE = ["13 of 13", "Version 2", "1", "1", "1", "0"]
ORDER = "Lead with relevant sections"


def flat(text):
    return " ".join(text.split())


def sheet_text(page):
    # Use heading text before CSS capitalization. Preserve case in the student's wording.
    return flat(" ".join(page.locator(".sheet h3, .sheet p").all_text_contents()))


def form_data(button):
    return button.evaluate("b => Object.fromEntries(new FormData(b.form, b))")


class Demo:
    def __init__(self, browser, base, width):
        self.base = base
        self.page = browser.new_page(viewport={"width": width, "height": 800}, service_workers="block")
        self.page.set_default_timeout(5000)
        self.external = []
        self.errors = []
        self.assets = set()
        self.page.context.route("**/*", self.restrict)
        self.page.context.route_web_socket("**/*", self.block_socket)
        self.page.on("pageerror", lambda _: self.errors.append("page error"))
        self.page.on("response", self.asset)

    def restrict(self, route):
        if route.request.url.startswith(self.base + "/"):
            route.continue_()
        else:
            self.external.append(route.request.resource_type)
            route.abort()

    def block_socket(self, socket):
        self.external.append("websocket")
        socket.close()

    def asset(self, response):
        if response.request.resource_type == "script":
            assert response.status == 200 and "javascript" in response.headers["content-type"]
            self.assets.add(urlsplit(response.url).path)

    def finish(self):
        self.page.context.close()
        assert not self.external and not self.errors, (self.external, self.errors)

    def link(self, name):
        return self.page.get_by_role("link", name=name, exact=True)

    def button(self, name):
        return self.page.get_by_role("button", name=name, exact=True)

    def login(self, student):
        assert self.page.goto(self.base + "/").status == 200
        self.link("Open demo account →").click()
        self.page.get_by_label("Demo account").select_option(label="Student " + student)
        self.button("Sign in").click()
        expect(self.page.locator("h1")).to_have_text("Welcome, Student " + student)

    def cards(self, values):
        expect(self.page.locator(".cards .value")).to_have_text(values)

    def local(self, path, form=None):
        # APIRequestContext shares this browser's session but bypasses page routing.
        assert path.startswith("/") and not path.startswith("//")
        options = {"max_redirects": 0}
        if form is not None:
            options.update(method="POST", form=form, headers={"Origin": self.base})
        reply = self.page.request.fetch(self.base + path, **options)
        assert "no-store" in reply.headers["cache-control"]
        return reply

    def reflow(self):
        assert self.page.evaluate("innerWidth === 320 && document.documentElement.scrollWidth === innerWidth")

    def path(self):
        assert self.page.url.startswith(self.base + "/")
        return self.page.url.removeprefix(self.base)


def onboard(demo, repeat, *, demo_name=None):
    page = demo.page
    viewport = page.viewport_size
    demo.link("Open or resume your profile").click()
    expect(page.locator("#college")).to_be_visible()
    if not repeat:
        for key, value in PROFILE.items():
            page.locator("#" + key).fill(value)
        if demo_name:
            page.locator("#demoName").select_option(label=demo_name)
        page.locator("#gradeType").select_option("CGPA")
        page.locator("#mode").select_option("Hybrid")
        page.get_by_label("No work experience yet").check()
        demo.button("Confirm entered details").click()
        expect(page.get_by_role("status")).to_contain_text("Confirmed")
    page.reload()
    for key, value in PROFILE.items():
        expect(page.locator("#" + key)).to_have_value(value)
    if demo_name:
        expect(page.locator("#demoName")).to_have_value(demo_name)
    expect(page.locator('input[name="revision"]')).to_have_value("1")
    expect(page.locator("#gradeType")).to_have_value("CGPA")
    expect(page.locator("#mode")).to_have_value("Hybrid")
    expect(page.get_by_label("No work experience yet")).to_be_checked()
    page.set_viewport_size({"width": 320, "height": 800})
    field = page.locator("#college")
    field.fill("Sample Institute of " + "InterdisciplinaryEngineering" * 4 + " Hyderabad")
    demo.reflow()
    assert field.evaluate("e => e.scrollWidth <= e.clientWidth + 1 && e.scrollHeight <= e.clientHeight + 1")
    page.reload()  # discard the long sample without changing the profile
    expect(field).to_have_value(COLLEGE)
    demo.link("← Back to account").click()
    demo.reflow()
    page.set_viewport_size(viewport)
    demo.cards(COMPLETE if repeat else ["13 of 13", "No version", "0", "0", "0", "0"])


def upload(demo, fmt, reuse=False):
    page = demo.page
    name = "Sample." + fmt
    data = sample_pdf("facts-pdf") if fmt == "pdf" else docx("facts-docx")
    mime = "application/pdf" if fmt == "pdf" else "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
    demo.link("Upload or download a résumé").click()
    if not reuse:
        page.get_by_label("Choose a résumé").set_input_files({"name": name, "mimeType": mime, "buffer": data})
        demo.button("Upload résumé").click()
    expect(page.locator("main li")).to_have_count(1)
    download = demo.link("Download " + name).get_attribute("href")
    response = demo.local(download)
    assert response.status == 200 and response.body() == data
    assert response.headers["content-type"] == mime and "attachment" in response.headers["content-disposition"]
    return download


def review_upload(demo, fmt, reuse=False):
    page = demo.page
    demo.link("Review Sample." + fmt).click()
    if not reuse:
        demo.button("Extract text").click()
        expect(page.locator("#value1")).to_have_value("Library inventory")
        expect(page.locator("#value2")).to_have_value("Java")
        expect(page.locator("#value3")).to_have_value("SQL")
        # Keep the manual degree and skills. Reject the uncertain internship.
        decisions = ["keep", "include", "keep", "keep", "reject"] if fmt == "pdf" else [
            "accept", "accept", "accept", "accept", "reject"]
        for i, choice in enumerate(decisions):
            page.locator("#choice" + str(i)).select_option(choice)
        demo.button("Save reviewed facts").click()
    expect(page.get_by_role("status")).to_contain_text("Review complete")
    page.reload()
    expect(page.get_by_role("status")).to_contain_text("Review complete")
    expect(page.locator("article")).to_have_count(1 if fmt == "pdf" else 4)
    expect(page.locator("main")).to_contain_text(fmt.upper() + " · Line 2")
    expect(page.locator("main")).to_contain_text("Projects: Library inventory")
    expect(page.locator("main")).not_to_contain_text("Summer intern")
    return demo.path()


def original(demo, fmt, reuse=False):
    return upload(demo, fmt, reuse), review_upload(demo, fmt, reuse)


def source_version(demo, repeat):
    page = demo.page
    demo.link("View confirmed résumé facts").click()
    expect(page.locator("li")).to_have_count(1)
    demo.link("Edit résumé and view versions").click()
    expect(page.get_by_label("Projects wording")).to_have_value(PROJECT + "\nLibrary inventory")
    if not repeat:
        demo.button("Move Projects up").press("Enter")
        expect(page.locator("#movement")).to_have_text("Projects moved to position 2.")
        demo.button("Save new version").click()
    expect(page.locator("#history ol li")).to_have_count(2 if repeat else 1)
    demo.link("Open V1").click()
    expect(page.locator(".sheet h3")).to_have_text(["Education", "Projects", "Skills"])
    expect(page.locator(".sheet")).not_to_contain_text("Docker")
    source = demo.path()
    demo.link("← ScholarCamp home").click()
    demo.link("Open demo account →").click()
    return source


def import_and_save(demo, state, repeat, *, source_url="https://example.invalid/jobs/catalogue?utm_source=sample"):
    page = demo.page
    demo.link("Import a job").click()
    for attempt in range(2):
        for key, value in dict(title=TITLE, employer=EMPLOYER, location="Hyderabad",
                               description="Build a catalogue using Java and SQL. Docker preferred.",
                               requiredSkills="Java, SQL", preferredSkills="Docker", experience="0",
                               sourceUrl=source_url,
                               gradYear="2027", deadline=state["deadline"]).items():
            page.locator("#" + key).fill(value)
        page.locator("#workMode").select_option("Hybrid")
        page.locator("#fresher").select_option("Yes")
        demo.button("Import job").click()
        expect(page.get_by_role("status")).to_contain_text(
            "Already imported" if repeat or attempt else "Job imported")
        path = demo.path().split("?")[0]
        assert path == state.setdefault("import", path)
        demo.link("← Import a job").click()
        expect(demo.link("Your imports (1)")).to_be_visible()
    demo.link("Find opportunities").click()
    for key, value in dict(technology="Java", location="Hyderabad", company=EMPLOYER, gradYear="2027").items():
        page.locator("#" + key).fill(value)
    page.locator("#fresher").select_option("Yes")
    demo.button("Search jobs").click()
    expect(page.locator("#matches")).to_have_text("1 opportunity")
    demo.link(TITLE).click()
    detail = demo.path().split("?")[0]
    assert detail == state.setdefault("detail", detail)
    if repeat:
        expect(demo.button("Unsave job")).to_be_visible()
        retry = demo.local(state["save_path"], state["save_form"])
        assert retry.status == 303
    else:
        save = demo.button("Save job")
        state["save_path"] = save.evaluate("b => b.form.getAttribute('action')")
        state["save_form"] = form_data(save)
        save.press("Enter")
        expect(page.locator("#bookmark")).to_contain_text("Saved")
    page.reload()
    expect(demo.button("Unsave job")).to_be_visible()


def score_coverage(demo, state):
    page = demo.page
    demo.link("Check ATS keyword coverage").click()
    page.locator('select[name="version"]').select_option(state["v1"].split("/")[-1])
    demo.button("Confirm and check").click()
    expect(page.locator("table td")).to_have_text(["100%", "0%"])
    expect(page.locator(".badge")).to_contain_text("Job review R1")
    expect(page.locator("article .flag").last).to_contain_text("Missing · Docker")
    report = demo.path()
    assert report == state.setdefault("coverage", report)


def assess_fit(demo, state):
    page = demo.page
    demo.link("Check candidate fit").click()
    expect(page.locator(".sources")).to_contain_text("Confirmed profile P1 · Reviewed terms R1")
    expect(page.locator(".rule b")).to_have_text(["Met · Graduation year", "Met · Minimum experience"])
    expect(page.locator(".evidence")).to_contain_text("Missing evidence · Docker")
    expect(page.locator(".figure")).to_have_text("88.2%")
    expect(page.locator(".estimate")).to_contain_text("75 of 85 known points earned")
    fit = demo.path()
    assert fit == state.setdefault("fit", fit)
    demo.button("Record fit assessment").click()
    expect(page.locator(".list li")).to_have_count(1)
    assert page.goto(demo.base + state["coverage"]).status == 200


def opportunity(demo, state, repeat):
    import_and_save(demo, state, repeat)
    score_coverage(demo, state)
    assess_fit(demo, state)


def variant(demo, state, repeat):
    page = demo.page
    demo.link("Tailor V1 for this job").click()
    expect(page.locator(".open")).to_contain_text("Docker")
    expect(page.locator(".sheet")).not_to_contain_text("Docker")
    demo.button("Accept · " + ORDER).click()
    expect(page.locator(".sheet h3")).to_have_text(["Projects", "Skills", "Education"])
    preview = sheet_text(page)
    assert "docker" not in preview.lower() and "Summer intern" not in preview
    if repeat:
        # Accept again to check the computed draft, then reuse the immutable saved variant.
        demo.link("Source V1").click()
        demo.link("Version history").click()
        demo.link("Open V2").click()
    else:
        demo.button("Save as new version").click()
    expect(page.locator("h1")).to_have_text("Résumé V2")
    path = demo.path()
    assert path == state.setdefault("v2", path)
    expect(page.locator(".change > ul li")).to_have_count(1)
    expect(page.locator(".change > ul")).to_contain_text(ORDER)
    assert demo.link("Source V1").get_attribute("href") == state["v1"]
    assert page.locator(".change details a", has_text="PDF · Line 2").get_attribute("href") == state["review"]
    assert sheet_text(page) == preview
    assert preview == state.setdefault("preview", preview)
    demo.link("Compare keyword coverage · SC-ATS-1").click()
    expect(page.locator("table td")).to_have_text(["100%", "0%", "100%", "0%"])
    demo.link("Open saved preview V2").click()
    demo.link("Compare with source V1").click()
    expect(page.get_by_role("status")).to_have_text("Changed sections · Education, Skills, Projects")
    changes = demo.link("Open V2")
    expect(changes).to_have_count(3)
    assert all(link.get_attribute("href") == path for link in changes.all())
    changes.first.click()
    demo.link("Export V2 on A4").click()
    export = demo.path()
    assert export == state.setdefault("export", export) == path + "/export"
    expect(demo.button("Print / Save as PDF")).to_be_visible()
    article = page.get_by_role("article", name="Saved résumé V2")
    assert flat(article.inner_text()) == preview
    pdf = PdfReader(BytesIO(page.pdf(prefer_css_page_size=True)))
    assert len(pdf.pages) == 1
    sheet = pdf.pages[0]
    assert abs(float(sheet.mediabox.width) - 595) < 1 and abs(float(sheet.mediabox.height) - 842) < 1
    rendered = flat(sheet.extract_text())
    assert rendered == preview and "docker" not in rendered.lower()
    assert all(term in rendered for term in (PROJECT, "Library inventory", "Java (advanced)", "SQL (advanced)",
                                              "B.Tech", "2027", "8.40"))
    demo.link("← ScholarCamp home").click()
    demo.link("Open demo account →").click()


def record(demo, state, repeat):
    page = demo.page
    demo.cards(COMPLETE if repeat else ["13 of 13", "Version 2", "1", "1", "0", "1"])
    demo.link("View saved jobs").click()
    expect(page.locator("#matches")).to_have_text("1 opportunity")
    demo.link(TITLE).click()
    demo.link("Track application").click()
    current = page.get_by_role("region", name="Current status")
    if repeat:
        assert demo.path() == state["attempt"]
        reply = demo.local(state["attempt"], state["applied"])
        assert reply.status == 303 and reply.headers["location"] == state["attempt"]
    else:
        demo.button("Track as Saved").click()
        state["attempt"] = demo.path()
        prepare = page.get_by_role("form", name="Preparing")
        prepare.get_by_role("combobox").select_option(state["v2"].split("/")[-1])
        demo.button("Start preparing").click()
        expect(current).to_contain_text("Applied date · Not recorded")
        button = demo.button("Record Applied")
        state["applied"] = form_data(button)
        button.press("Enter")
        expect(current.locator(".stage")).to_have_text("Applied")
    page.reload()
    expect(current.locator(".stage")).to_have_text("Applied")
    expect(current).to_contain_text("Applied date · " + state["applied"]["date"])
    assert current.get_by_role("link", name="V2").get_attribute("href") == state["v2"]
    timeline = page.get_by_role("region", name="Timeline")
    expect(timeline.locator("li strong")).to_have_text(["Saved", "Preparing", "Applied"])
    events = flat(timeline.inner_text())
    assert events == state.setdefault("history", events)
    demo.link("Table view").click()
    expect(page.locator("tbody tr")).to_have_count(1)
    expect(page.locator("tbody .stage")).to_have_text("Applied")
    demo.link("← Back to account").click()
    demo.cards(COMPLETE)
    page.reload()
    demo.cards(COMPLETE)
    demo.link("View submissions").click()
    expect(page.locator(".list li")).to_have_count(1)
    assert demo.link("Open attempt 1 · " + TITLE).get_attribute("href") == state["attempt"]
    demo.link("← Back to dashboard").click()


def isolation(demo, state):
    page = demo.page
    demo.button("Sign out").click()
    signed_out = demo.local(state["download"])
    assert signed_out.status == 303 and signed_out.headers["location"].startswith("/sign-in?")
    demo.login("B")
    demo.cards(EMPTY)
    keys = ("download", "review", "v1", "v2", "export", "import", "detail", "coverage", "fit", "attempt")
    for key in keys:
        reply = demo.local(state[key])
        assert reply.status == 404 and "content-disposition" not in reply.headers, key
        assert all(marker.encode() not in reply.body() for marker in (TITLE, COLLEGE, PROJECT, "Library inventory"))
    assert demo.local(state["save_path"], state["save_form"]).status == 404
    assert demo.local(state["attempt"], state["applied"]).status == 404
    for route, empty in [("/jobs", "Your imports (0)"), ("/resumes", "No résumés saved yet"),
                         ("/resumes/facts", "No résumé facts confirmed yet"), ("/jobs/applications", "No entries yet")]:
        assert page.goto(demo.base + route).status == 200
        expect(page.locator("main")).to_contain_text(empty)
    demo.link("← Back to account").click()
    demo.cards(EMPTY)
    demo.button("Sign out").click()
    demo.login("A")
    demo.cards(COMPLETE)
    demo.button("Sign out").click()


def journey(browser, directory, state, repeat):
    with server(directory) as base:
        demo = Demo(browser, base, 1280)
        health = demo.page.request.get(base + "/health", max_redirects=0)
        assert health.status == 200 and health.json() == {"status": "ok"}
        assert demo.page.request.get(base + "/missing", max_redirects=0).status == 404
        demo.login("A")
        demo.cards(COMPLETE if repeat else EMPTY)
        onboard(demo, repeat)
        download, review = original(demo, "pdf", repeat)
        assert download == state.setdefault("download", download)
        assert review == state.setdefault("review", review)
        v1 = source_version(demo, repeat)
        assert v1 == state.setdefault("v1", v1)
        opportunity(demo, state, repeat)
        variant(demo, state, repeat)
        record(demo, state, repeat)
        isolation(demo, state)
        assert {"/account/refresh.js", "/jobs/discover/status.js"} <= demo.assets
        demo.finish()
    print(f"PASS {2 if repeat else 1} · profile, PDF, V1, duplicate import, save, ATS 100/0, fit 88.2, "
          "V2 A4, no Docker claim, 1 Applied, B empty, 10 reads + 2 writes denied, "
          "320px dashboard/profile, 0 external requests", flush=True)


def main():
    if not __debug__:
        raise RuntimeError("Run without optimization so checks are enabled")
    with sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
        print("Chromium", browser.version, flush=True)
        state = {"deadline": (datetime.now(timezone.utc) + timedelta(days=3)).date().isoformat()}
        with TemporaryDirectory() as directory:
            journey(browser, directory, state, False)
            journey(browser, directory, state, True)
        with TemporaryDirectory() as directory, server(directory) as base:
            demo = Demo(browser, base, 360)
            demo.login("A")
            original(demo, "docx")
            demo.link("View confirmed résumé facts").click()
            expect(demo.page.locator("li")).to_have_count(4)
            expect(demo.page.locator("ul")).to_contain_text("Java")
            expect(demo.page.locator("ul")).to_contain_text("SQL")
            demo.finish()
        print("PASS DOCX · original bytes, four confirmed facts, rejected experience, 0 external requests")
        browser.close()


if __name__ == "__main__":
    main()
