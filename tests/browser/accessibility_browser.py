"""Chromium layout and keyboard checks on the local synthetic demo."""

from datetime import datetime, timezone, timedelta
from shutil import which
from private_temp import TemporaryDirectory

from playwright.sync_api import expect, sync_playwright

from demo_server import server


WIDTHS = (360, 390, 768, 1024, 1440)
COLLEGE = "Sample Institute of " + "InterdisciplinaryEngineering" * 4 + " Hyderabad"
TITLE = "Graduate " + "Development" * 12
DISCOVER = "/jobs/discover"
EDITOR = "/resumes/editor"
TRACKER = "/jobs/applications"


def post(page, origin, path, **form):
    response = page.request.post(origin + path, form=form, headers={"Origin": origin}, max_redirects=0)
    assert response.status == 303, response.status
    return response.headers["location"]


def seed(page, base):
    post(page, base, "/profile", revision="0", intent="confirm", degree="B.Tech", college=COLLEGE,
         year="2027", advanced="Java, SQL", projects="Built a Java catalogue")
    deadline = (datetime.now(timezone.utc) + timedelta(days=3)).date().isoformat()
    path = post(page, base, "/jobs", title=TITLE, employer="Sample Studio", description="Build a catalogue.",
                requiredSkills="Java, SQL", preferredSkills="JUnit", location="Hyderabad", deadline=deadline,
                sourceUrl="https://example.invalid/" + "sample" * 70)
    job = path.split("?")[0].split("/")[-1]
    page.goto(base + EDITOR)
    form = page.locator("#editor").evaluate("e => Object.fromEntries(new FormData(e))")
    post(page, base, EDITOR, **form)
    page.goto(base + EDITOR)
    first = page.locator("#history a").first.get_attribute("href").split("/")[-1]
    form.update(base=first, source="", Education=form["Education"] + " · Sample branch")
    post(page, base, EDITOR, **form)
    page.goto(base + EDITOR)
    second = page.locator("#history a").first.get_attribute("href").split("/")[-1]
    compare = f"{EDITOR}/compare?from={first}&to={second}"
    coverage = post(page, base, f"/jobs/{job}/coverage", version=first, required="Java, SQL", preferred="JUnit", base="")
    tailor = coverage.split("?")[0] + "/tailor/" + first
    return job, compare, tailor


# Inspect rendered sRGB colors, including ancestors of transparent controls.
# Use the least favorable endpoint on the dark dashboard gradient.
def contrast(control, label, prop="color"):
    foreground, surfaces = control.evaluate("""(el, prop) => {
        const style = getComputedStyle(el);
        let node = prop === 'color' ? el : el.parentElement;
        while (getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)') node = node.parentElement;
        const bg = getComputedStyle(node);
        return [style[prop], [bg.backgroundColor, ...(bg.backgroundImage.match(/rgb\\([^)]+\\)/g) || [])]];
    }""", prop)

    def luminance(rgb):
        parts = [int(part) / 255 for part in rgb.removeprefix("rgb(").removesuffix(")").split(", ")]
        channels = [c / 12.92 if c <= .04045 else ((c + .055) / 1.055) ** 2.4 for c in parts]
        return sum(c * w for c, w in zip(channels, (.2126, .7152, .0722), strict=True))

    def ratio(bg):
        a, b = sorted([luminance(foreground), luminance(bg)])
        return (b + .05) / (a + .05)

    measured = min(map(ratio, surfaces))
    minimum = 4.5 if prop == "color" else 3
    assert measured >= minimum, (label, foreground, surfaces, measured)
    ratios[label] = min(ratios.get(label, 22), measured)


def journey(page, base, width):
    external, errors = [], []

    def restrict(route):
        if route.request.url.startswith(base + "/"):
            route.continue_()
        else:
            external.append(route.request.resource_type)
            route.abort()

    page.route("**/*", restrict)
    page.on("pageerror", lambda _: errors.append("page error"))

    def check(route):
        # Log route templates, never private record IDs or submitted values.
        used, reduced, clipped = page.evaluate("""() => {
            const doc = document.documentElement;
            const controls = document.querySelectorAll('a, button, input, textarea, select, label, summary');
            const clipped = [...controls].filter(el => {
                const rect = el.getBoundingClientRect();
                return rect.width && (rect.left < -1 || rect.right > innerWidth + 1);
            }).map(el => el.tagName);
            return [doc.scrollWidth, matchMedia('(prefers-reduced-motion: reduce)').matches &&
                getComputedStyle(doc).scrollBehavior === 'auto' && !document.getAnimations().length, clipped];
        }""")
        ok = used == width and reduced and not clipped
        print(f"Chromium {width}x800 {route} scrollWidth={used} {'PASS' if ok else 'FAIL'}", flush=True)
        assert ok, (route, width, used, reduced, clipped)

    def visit(path):
        assert page.goto(base + path).status == 200

    def visible(control):
        expect(control).to_be_focused()
        assert control.evaluate("""el => {
            const s = getComputedStyle(el);
            return el.matches(':focus-visible') && s.outlineStyle !== 'none' && parseFloat(s.outlineWidth) >= 2 &&
                [...el.getClientRects()].some(r => r.bottom > 0 && r.top < innerHeight &&
                    r.left >= -1 && r.right <= innerWidth + 1);
        }"""), (width, control)
        contrast(control, "keyboard focus", "outlineColor")

    def focus(control):
        for _ in range(80):
            if control.evaluate("el => el === document.activeElement"):
                visible(control)
                return
            page.keyboard.press("Tab")
        raise AssertionError(f"{width} unreachable {control}")

    def activate(control, status=200):
        focus(control)
        with page.expect_navigation() as nav:
            page.keyboard.press("Enter")
        assert nav.value.status == status

    def enter(control, value):
        focus(control)
        page.keyboard.press("Control+a")
        page.keyboard.insert_text(value)

    def button(name):
        return page.get_by_role("button", name=name, exact=True)

    def link(name):
        return page.get_by_role("link", name=name, exact=True)

    visit("/")
    check("/")
    action = link("Open demo account →")
    box = action.bounding_box()
    assert box["height"] >= 44 and box["y"] + box["height"] <= 800
    contrast(page.locator("main p"), "welcome copy")
    contrast(action, "primary action")
    action.hover()
    contrast(action, "primary hover")
    page.mouse.move(0, 0)
    activate(action)
    check("/sign-in")
    activate_account = button("Sign in")
    focus(activate_account)
    page.keyboard.press("Enter")
    select = page.get_by_label("Demo account")
    visible(select)
    assert select.evaluate("el => el.validity.valueMissing && !!el.validationMessage")
    activate(button("Account recovery"))
    expect(page.get_by_role("alert")).to_be_focused()
    expect(page.get_by_role("alert")).to_contain_text("No email was sent")
    check("/recover")
    focus(select)
    page.keyboard.press("ArrowDown")
    activate(activate_account)
    check("/account (empty)")
    job, compare, tailor = seed(page, base)

    visit("/profile")
    college = page.get_by_label("College", exact=True)
    expect(college).to_have_value(COLLEGE)
    assert college.evaluate("""el => el.scrollWidth <= el.clientWidth + 1 &&
        el.scrollHeight <= el.clientHeight + 1 && el.clientHeight > 2 * parseFloat(getComputedStyle(el).lineHeight)""")
    contrast(college, "profile input")
    contrast(college, "profile border", "borderTopColor")
    check("/profile (long college)")
    focus(link("Go to save options"))
    page.keyboard.press("Enter")
    expect(page.locator("#save")).to_be_focused()
    focus(button("Save draft"))
    visit("/profile")
    year = page.get_by_label("Graduation year", exact=True)
    enter(year, "27")
    activate(button("Confirm entered details"), 422)
    expect(page.get_by_role("alert")).to_be_focused()
    expect(college).to_have_value(COLLEGE)
    expect(year).to_have_attribute("aria-invalid", "true")
    assert "year-error" in year.get_attribute("aria-describedby")
    contrast(page.locator("#year-error"), "error text")
    check("/profile (422)")
    focus(page.get_by_role("alert").get_by_role("link"))
    page.keyboard.press("Enter")
    expect(year).to_be_focused()
    enter(year, "2027")
    activate(button("Confirm entered details"))
    expect(page.get_by_role("status")).to_contain_text("Confirmed")
    visit("/jobs")
    check("/jobs (long labels)")
    visit(DISCOVER)
    focus(page.locator("#filters summary"))
    page.keyboard.press("Enter")
    expect(page.get_by_label("Minimum salary", exact=True)).to_be_visible()
    check(DISCOVER + " (expanded)")
    contrast(page.locator("#filters .hint").first, "filter hint")
    contrast(page.locator("#keyword"), "filter border", "borderTopColor")
    enter(page.get_by_label("Company", exact=True), "Sample Studio")
    grad = page.get_by_label("Graduation year", exact=True)
    enter(grad, "27")
    focus(button("Search jobs"))
    page.keyboard.press("Enter")
    visible(grad)
    assert grad.evaluate("el => el.validity.patternMismatch && !!el.validationMessage")
    page.keyboard.press("Control+a")
    page.keyboard.press("Backspace")
    activate(button("Search jobs"))
    expect(page.locator("#matches")).to_have_text("1 opportunity")
    check(DISCOVER + " (filtered)")
    activate(link(TITLE))
    check(DISCOVER + "/:job")
    activate(button("Save job"))
    bookmark = page.locator("#bookmark")
    expect(bookmark).to_be_focused()
    expect(bookmark).to_contain_text("Saved")
    contrast(bookmark, "saved status")
    check(DISCOVER + "/:job (saved)")
    page.reload()
    expect(button("Unsave job")).to_be_visible()
    activate(button("Unsave job"))
    expect(bookmark).to_be_focused()
    expect(bookmark).to_have_text("Not saved")
    contrast(bookmark, "unsaved status")
    check(DISCOVER + "/:job (unsaved)")
    activate(button("Save job"))
    expect(bookmark).to_be_focused()
    activate(link("Track application"))
    activate(button("Track as Saved"))
    activate(button("Start preparing"))
    current = page.get_by_role("region", name="Current status")
    expect(current.locator('[aria-live="polite"]')).to_contain_text("Preparing")
    expect(current).to_contain_text("Applied date · Not recorded")
    activate(button("Record Applied"))
    page.reload()
    expect(current.locator(".stage")).to_have_text("Applied")
    check(TRACKER + "/:attempt")
    activate(link("Table view"))
    expect(page.get_by_role("row").filter(has_text=TITLE)).to_have_count(1)
    contrast(page.locator('[aria-current="page"]'), "active tab")
    check(TRACKER)
    activate(link("Board view"))
    expect(page.get_by_role("region", name="Applied", exact=True)).to_contain_text(TITLE)
    check(TRACKER + "?view=board")
    activate(link("← Back to account"))
    expect(page.locator("#applications .value")).to_have_text("1")
    expect(page.locator("#saved .value")).to_have_text("1")
    focus(page.locator(".next a"))
    contrast(page.locator(".next a"), "next step ring", "outlineColor")
    contrast(page.locator(".next p"), "next step reason")
    check("/account (recorded)")


    visit(f"/jobs/{job}/fit")
    focus(page.locator(".estimate summary"))
    contrast(page.locator(".estimate summary"), "fit ring", "outlineColor")
    page.keyboard.press("Enter")
    check("/jobs/:job/fit")
    visit(tailor)
    activate(page.locator('button[value^="accept-"]').first)
    expect(page.get_by_role("status")).to_be_focused()
    focus(page.locator(".finish button"))
    contrast(page.locator(".finish button"), "tailoring ring", "outlineColor")
    check("/jobs/:job/coverage/:review/tailor/:version")
    visit(compare)
    expect(page.locator(".change .copy")).to_have_count(2)
    for copy in page.locator(".change .copy").all():
        expect(copy).to_contain_text(COLLEGE)
        assert copy.evaluate("el => el.scrollWidth <= el.clientWidth + 1")
    check(EDITOR + "/compare")
    visit(EDITOR)
    focus(link("Jump to preview"))
    page.keyboard.press("Enter")
    expect(page.locator("#preview")).to_be_focused()
    focus(link("Back to wording"))
    page.keyboard.press("Enter")
    expect(page.locator("#editor")).to_be_focused()
    focus(button("Move Skills up"))
    page.keyboard.press("Enter")
    visible(button("Move Skills down"))
    expect(button("Move Skills up")).to_be_disabled()
    contrast(button("Move Skills up"), "disabled reorder")
    expect(page.locator("#movement")).to_have_text("Skills moved to position 1.")
    expect(page.locator(".sheet h3").first).to_have_text("Skills")
    check(EDITOR + " (reordered)")
    enter(page.get_by_label("Links wording"), "invalid")
    activate(button("Save new version"), 422)
    alert = page.get_by_role("alert")
    expect(alert).to_be_focused()
    focus(alert.get_by_role("link"))
    page.keyboard.press("Enter")
    links = page.get_by_label("Links wording")
    expect(links).to_be_focused()
    assert "error-0" in links.get_attribute("aria-describedby")
    expect(page.locator(".sheet h3").first).to_have_text("Skills")
    check(EDITOR + " (422)")
    enter(links, "https://example.invalid/catalogue")
    activate(button("Save new version"))
    page.reload()
    expect(page.locator("#sections fieldset").first).to_have_attribute("data-name", "Skills")
    expect(page.locator("#preview")).to_contain_text(COLLEGE)
    check(EDITOR + " (V3)")
    assert not external and not errors


ratios = {}
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
    print("Chromium", browser.version)
    for width in WIDTHS:
        with TemporaryDirectory() as directory, server(directory) as base:
            page = browser.new_page(viewport={"width": width, "height": 800}, reduced_motion="reduce")
            page.set_default_timeout(5000)
            journey(page, base, width)
            page.close()
            print(f"{width}x800 keyboard and reduced motion passed")
    for label, score in sorted(ratios.items()):
        print(f"{label} minimum contrast {score:.2f}:1")
    browser.close()
