"""Observe three fixed P31 pages. No account, supplied URL, editable form or submission handler."""

from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from shutil import which
from subprocess import check_output
from threading import Thread

from playwright.sync_api import sync_playwright


LAYOUTS = {
    "original": ["name", "role", "year", "city", "version", "group"],
    "reordered": ["group", "city", "role", "version", "year", "name"],
    "ambiguous": ["name", "role", "year", "city", "version", "group"],
}
LABELS = {"name": "Name", "role": "Role", "year": "Graduation year", "city": "Current city",
          "version": "Synthetic résumé version", "group": "Practice group"}
POLICY = "default-src 'none'; form-action 'none'; base-uri 'none'; frame-ancestors 'none'; sandbox allow-same-origin"


@contextmanager
def fixture():
    pages = json.loads(check_output(["node", "tests/unit/form-evaluation.test.ts", "--pages"], timeout=15))
    assert list(pages) == list(LAYOUTS)
    bodies = {"/" + name: html.encode("utf-8") for name, html in pages.items()}
    received = []

    class Static(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_GET(self):
            valid = (self.path in bodies and self.headers.get("Host") == authority and
                     not any(key in self.headers for key in ("Cookie", "Authorization", "Content-Length",
                                                            "Transfer-Encoding", "Upgrade", "Referer")))
            received.append(self.path if valid else "unexpected")
            if not valid:
                return self.send_error(404)
            body = bodies[self.path]
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Content-Security-Policy", POLICY)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Referrer-Policy", "no-referrer")
            self.end_headers()
            self.wfile.write(body)

    assert [key for key in dir(Static) if key.startswith("do_")] == ["do_GET"]
    with ThreadingHTTPServer(("127.0.0.1", 0), Static) as server:
        authority = f"127.0.0.1:{server.server_port}"
        thread = Thread(target=server.serve_forever)
        thread.start()
        try:
            yield "http://" + authority, received
        finally:
            server.shutdown()
            thread.join()


def allowed(request, page, target):
    return (request.method == "GET" and request.url == target and request.is_navigation_request()
            and request.resource_type == "document" and request.frame == page.main_frame
            and request.redirected_from is None and request.post_data is None)


def observe(browser, base, name, width):
    target = base + "/" + name
    requests, actions = [], []
    context = browser.new_context(viewport={"width": width, "height": 800}, java_script_enabled=False,
                                  service_workers="block", accept_downloads=False)
    try:
        assert not context.cookies()
        page = context.new_page()
        page.set_default_timeout(4000)

        def reject_socket(socket):
            actions.append("socket")
            socket.close()

        def inspect(request):
            requests.append((request.method, request.resource_type, allowed(request, page, target)))

        context.on("request", inspect)
        context.route("**/*", lambda route: route.continue_() if allowed(route.request, page, target) else route.abort())
        context.route_web_socket("**/*", reject_socket)
        context.on("page", lambda _: actions.append("window"))
        page.on("download", lambda _: actions.append("download"))
        page.on("dialog", lambda dialog: (actions.append("dialog"), dialog.dismiss()))
        page.on("pageerror", lambda _: actions.append("page error"))
        response = page.goto(target)
        assert response.status == 200 and response.headers["cache-control"] == "no-store"
        assert response.headers["content-security-policy"] == POLICY and "set-cookie" not in response.all_headers()
        assert page.locator("form, button, a, script, iframe, [action], [form], [formaction], [name]:not(meta), "
                            "[src], [href], [contenteditable], input:not([readonly]), select:not([disabled]), "
                            "input[type=file], input[type=submit], textarea").count() == 0
        assert len(page.frames) == 1 and "Nothing was sent" in page.locator("main").inner_text()
        controls = page.locator("input, select").all()
        assert [c.get_attribute("id") for c in controls] == LAYOUTS[name]
        assert page.locator("label").count() == 6
        for key, control in zip(LAYOUTS[name], controls):
            label = "Year" if name == "ambiguous" and key == "year" else LABELS[key]
            assert page.get_by_label(label, exact=True).get_attribute("id") == key
            assert not control.is_editable()
            if key in ("group", "version"):
                assert control.is_disabled() and control.locator("option").count() == 1
            else:
                assert control.get_attribute("type") == ("number" if key == "year" else "text")
            expected = {"name": "Sample Student", "role": 'Java graduate engineer · R&D "Lab"',
                        "year": "" if name == "ambiguous" else "2027"}.get(key, "")
            assert control.input_value() == expected
        before = page.content()
        page.keyboard.press("Tab")
        page.keyboard.press("Enter")
        assert page.url == target and page.content() == before
        assert not context.cookies()
    finally:
        context.close()
    assert requests == [("GET", "document", True)] and not actions, (requests, actions)
    print(f"{width}x800 {name} PASS · 6 controls · 1 local GET · 0 off-list requests or actions", flush=True)


if __name__ == "__main__":
    with fixture() as (base, received), sync_playwright() as playwright:
        browser = playwright.chromium.launch(executable_path=which("chromium") or which("chromium-browser"))
        print("Chromium", browser.version, flush=True)
        try:
            for width in (1280, 360):
                for name in LAYOUTS:
                    observe(browser, base, name, width)
        finally:
            browser.close()
    assert received == ["/" + name for name in LAYOUTS] * 2
    print("PASS · 6 isolated contexts · 6 bodyless loopback GETs · no cookies, files or submission controls")
