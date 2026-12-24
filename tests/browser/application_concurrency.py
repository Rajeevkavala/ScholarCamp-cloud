"""Race two real demo servers against one private jobs database on loopback."""

import sqlite3
from contextlib import closing
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from pathlib import Path
from private_temp import TemporaryDirectory
from threading import Barrier
from urllib.parse import urlencode
from uuid import uuid4

from demo_server import server


def post(base, path, data, cookie=""):
    conn = HTTPConnection(base.removeprefix("http://"), timeout=10)
    try:
        conn.request("POST", path, urlencode(data), {
            "Origin": base, "Cookie": cookie, "Content-Type": "application/x-www-form-urlencoded",
        })
        reply = conn.getresponse()
        reply.read()
        return reply.status, reply.getheader("Location"), (reply.getheader("Set-Cookie") or "").split(";")[0]
    finally:
        conn.close()


def race(pool, sessions, path, same):
    barrier = Barrier(2, timeout=5)
    payload = dict(request=str(uuid4()), revision=0, previous="", action="start", date="2026-01-01")
    pair = [payload, payload if same else dict(payload, request=str(uuid4()))]

    def send(args):
        (origin, cookie), data = args
        barrier.wait()
        return post(origin, path, data, cookie)

    replies = list(pool.map(send, zip(sessions, pair)))
    codes = sorted(reply[0] for reply in replies)
    assert codes == ([303, 303] if same else [303, 409]), codes
    if same:
        assert replies[0][1] == replies[1][1]


with TemporaryDirectory() as directory, server(directory) as a, server(directory) as b, ThreadPoolExecutor(2) as pool:
    sessions = []
    for base in (a, b):
        status, _, cookie = post(base, "/sign-in", {"account": "student-a"})
        assert status == 303 and cookie
        sessions.append((base, cookie))
    for i in range(12):
        listing = dict(title=f"Sample developer {i}", employer="Demo", description="Build an example app.")
        status, location, _ = post(a, "/jobs", listing, sessions[0][1])
        assert status == 303
        job = location.split("?")[0].split("/")[-1]
        race(pool, sessions, "/jobs/applications/job/" + job, same=i % 2 == 0)

    with closing(sqlite3.connect(Path(directory) / "jobs" / "imports.sqlite")) as db:
        counts = db.execute("SELECT COUNT(*), COUNT(DISTINCT job_id), SUM(active) FROM applications").fetchone()
        assert counts == (12, 12, 12)
        assert db.execute("SELECT COUNT(*) FROM application_events").fetchone() == (12,)
    print("Two processes, 6 exact retries and 6 competing starts passed with 12 attempts and 12 events")
