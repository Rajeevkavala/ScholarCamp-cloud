"""Replay the P38 private-route matrix against the current entry point."""
from http.client import HTTPConnection
import json, os, subprocess, tempfile
from pathlib import Path

if not __debug__:
    raise RuntimeError("Assertions required")
private = ("/sign-in /recover /sign-out /account /account/next /account/refresh.js "
           "/profile /resumes /resumes/editor /jobs /jobs/discover /jobs/applications "
           "/jobs/applications/export.csv /progress /network /social/java /placement "
           "/placement/track /study /interviews /offers /scholarships").split()
with tempfile.TemporaryDirectory() as root:
    for mode, flag in (("production", "1"), ("production", "0"), ("development", "0")):
        env = dict(os.environ, NODE_ENV=mode, PORT="0",
                   SCHOLARCAMP_DEMO_DATA_DIR=root, SCHOLARCAMP_DEMO_ACCOUNTS=flag,
                   SCHOLARCAMP_VOICE_MOCK="1")
        with subprocess.Popen(["node", "src/app/server.ts"], env=env, text=True,
                              stdout=subprocess.PIPE, stderr=subprocess.PIPE) as process:
            try:
                port = int(process.stdout.readline().split(":")[-1])
                def check(method, path, status):
                    with_connection = HTTPConnection("127.0.0.1", port, timeout=5)
                    try:
                        with_connection.request(method, path)
                        response = with_connection.getresponse()
                        assert response.status == status and not response.getheader("Set-Cookie")
                        return response.read()
                    finally:
                        with_connection.close()
                home = check("GET", "/", 200)
                assert b"ScholarCamp" in home and b'href="/account"' not in home
                assert json.loads(check("GET", "/health", 200)) == {"status": "ok"}
                check("GET", "/missing", 404)
                for path in private:
                    for method in ("GET", "POST"):
                        assert check(method, path, 404) == b"Not found"
                assert not list(Path(root).iterdir())
                print("PASS", mode, flag, len(private)*2, "private checks, 3 public, no state")
            finally:
                process.terminate()
                out, err = process.communicate(timeout=5)
                assert not out and not err
