"""Real demo form, variant, letter and tracker. No clipboard reads or permissions."""

from datetime import datetime, timedelta, timezone
from shutil import which
from private_temp import TemporaryDirectory
from urllib.parse import parse_qs

from playwright.sync_api import expect, sync_playwright

from demo_server import server
from mvp_browser import Demo, EMPLOYER, PROJECT, TITLE, onboard, opportunity, original, source_version, variant


def journey(browser, directory, width):
    with server(directory) as base:
        demo = Demo(browser, base, 1280)
        page = demo.page
        demo.login("A")
        onboard(demo, False)
        review = original(demo, "pdf")[1]
        state = {"deadline": (datetime.now(timezone.utc) + timedelta(days=3)).date().isoformat(),
                 "v1": source_version(demo, False), "review": review}
        opportunity(demo, state, False)
        variant(demo, state, False)
        demo.link("View saved jobs").click()
        demo.link(TITLE).click()
        page.set_viewport_size({"width": width, "height": 800})

        def key(control, press="Enter"):
            for _ in range(90):
                if control.evaluate("e => e === document.activeElement"):
                    assert control.evaluate("e => e.matches(':focus-visible') && getComputedStyle(e).outlineStyle != 'none'")
                    page.keyboard.press(press)
                    return
                page.keyboard.press("Tab")
            raise AssertionError("Unreachable keyboard control")

        def follow(name, button=False):
            with page.expect_navigation() as navigation:
                key(demo.button(name) if button else demo.link(name))
            assert navigation.value.status == 200
            assert page.evaluate("document.documentElement.scrollWidth === innerWidth")

        follow("Cover letters")
        expect(page.locator("main")).to_contain_text("No saved letters yet")
        follow(TITLE + " · " + EMPLOYER)
        follow("Track application")
        follow("Track as Saved", True)
        picker = page.get_by_role("form", name="Preparing").get_by_role("combobox")
        key(picker, "Home")
        for _ in range(3):
            if picker.input_value() == state["v2"].split("/")[-1]:
                break
            page.keyboard.press("ArrowDown")
        expect(picker).to_have_value(state["v2"].split("/")[-1])
        follow("Start preparing", True)
        attempt = demo.path()
        follow("Cover letters for this attempt")
        index = demo.path()
        expect(demo.link("Use résumé V1")).to_have_count(0)
        follow("Use résumé V2")
        edit = demo.path()
        assert state["v2"].split("/")[-1] in edit and attempt.split("/")[-1] in edit
        assert "/jobs/letter-editor.js" in demo.assets
        words = page.get_by_label("Letter text")
        local = words.input_value()
        assert all(v in local for v in (TITLE, EMPLOYER, PROJECT, "Library inventory"))
        assert not any(v in local for v in ("Docker", "intern", "experience", "Questions"))
        expect(page.locator("#mode")).to_have_text("Local template")
        expect(page.locator("main")).to_contain_text("Profile revision 1")
        assert demo.link("PDF · Line 2").get_attribute("href") == review
        follow("Save new letter version", True)
        first = demo.path()
        page.reload()
        expect(words).to_have_value(local)
        follow("Edit latest letter")
        key(words, "Control+End")
        extra = "This is private manual wording."
        page.keyboard.insert_text("\n\n" + extra)
        manual = local + "\n\n" + extra
        expect(words).to_have_value(manual)
        expect(page.locator("#mode")).to_contain_text("Manual text")

        previews = []

        def fail_once(route):
            data = parse_qs(route.request.post_data or "")
            if data.get("action") == ["generate"]:
                assert set(data) == {"basis", "action"}
                previews.append(data)
                if len(previews) == 1:
                    return route.abort()
            route.fallback()

        page.route("**/letters/edit/**", fail_once)
        key(page.locator("#regenerate summary"))
        assert not previews
        key(demo.button("Confirm regeneration"))
        expect(page.get_by_role("status")).to_contain_text("Preview unavailable")
        assert len(previews) == 1
        expect(words).to_have_value(manual)
        assert "Letter L2" not in demo.local(index).text()
        assert extra not in demo.local(edit).text()
        for choice in ("Keep my text", "Replace my wording"):
            key(demo.button("Confirm regeneration"))
            expect(page.locator("#preview h3")).to_be_focused()
            expect(page.locator("#preview p")).to_have_text(local)
            expect(words).to_have_value(manual)
            key(demo.button(choice))
            expect(words).to_be_focused()
            if choice == "Keep my text":
                expect(words).to_have_value(manual)
                key(page.locator("#regenerate summary"))
        assert len(previews) == 3
        expect(words).to_have_value(local)
        key(words, "Control+End")
        page.keyboard.insert_text("\n\n" + extra)
        if width == 360:
            # Exercise fallback without asking Chromium for clipboard permissions.
            page.evaluate("Object.defineProperty(navigator, 'clipboard', {value: undefined})")
        key(demo.button("Copy letter"))
        status = page.get_by_role("status")
        expect(status).to_contain_text("copied" if width == 1280 else "Text selected")
        if width == 360:
            expect(words).to_be_focused()
            assert words.evaluate("e => e.selectionStart === 0 && e.selectionEnd === e.value.length")
        expect(words).to_have_value(manual)
        follow("Save new letter version", True)
        second = demo.path()
        key(page.locator("summary"))
        expect(page.locator("mark").last).to_have_text(extra)
        expect(page.locator("main")).to_contain_text("Manual text")
        assert "Attached letter" not in demo.local(attempt).text()
        follow("Letter L1 · Résumé V2 · Attempt 1")
        assert demo.path() == first
        follow("Restore L1 as a new version", True)
        third = demo.path()
        assert len({first, second, third}) == 3
        expect(words).to_have_value(local)
        expect(page.locator("main")).to_contain_text("Restored from L1")
        assert "Attached letter" not in demo.local(attempt).text()
        follow("Approve L3 for attempt 1", True)
        assert demo.path() == attempt
        page.reload()
        expect(demo.link("Attached letter L3 · Résumé V2")).to_be_visible()
        demo.finish()

    with server(directory) as base:
        demo = Demo(browser, base, width)
        page = demo.page
        demo.login("A")
        demo.cards(["13 of 13", "Version 2", "1", "1", "0", "1"])
        assert page.goto(base + attempt).status == 200
        expect(page.locator(".timeline li strong")).to_have_text(["Saved", "Preparing"])
        expect(page.get_by_role("region", name="Current status")).to_contain_text("Applied date · Not recorded")
        follow("Attached letter L3 · Résumé V2")
        assert demo.path() == third
        for number, path in enumerate((first, second, third), 1):
            follow(f"Letter L{number} · Résumé V2 · Attempt 1")
            assert demo.path() == path
            expect(page.get_by_label("Letter text")).to_have_value(manual if number == 2 else local)
            assert demo.link("Résumé V2").get_attribute("href") == state["v2"]
            assert demo.link("PDF · Line 2").get_attribute("href") == review
            assert demo.link("Attempt 1").get_attribute("href") == attempt
            assert demo.link("All letters for this job").get_attribute("href") == index.split("?")[0]
        expect(page.locator("main")).to_contain_text("Attached to this attempt")
        demo.finish()
        other = Demo(browser, base, width)
        other.login("B")
        for path in (index, edit, first, second, third, attempt):
            result = other.local(path)
            assert result.status == 404 and extra not in result.text() and PROJECT not in result.text()
        other.finish()


with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
    print("Chromium", browser.version, flush=True)
    for width in (1280, 360):
        with TemporaryDirectory() as directory:
            journey(browser, directory, width)
        print(f"{width}x800 keyboard, regeneration failure, copy, L1–L3, attachment, restart, owner B and no external requests passed",
              flush=True)
    browser.close()
