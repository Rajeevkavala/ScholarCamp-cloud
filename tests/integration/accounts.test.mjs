import { changeAccess } from "../helpers/access.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../../src/app/server.ts";

async function fixture(t, mode = "development", enabled = "1") {
  const directory = mkdtempSync(join(tmpdir(), "scholarcamp-home-"));
  let now = Date.parse("2026-08-15T09:00:00Z");
  const app = createApp({ NODE_ENV: mode, SCHOLARCAMP_DEMO_ACCOUNTS: enabled,
    SCHOLARCAMP_DEMO_DATA_DIR: directory }, () => now);
  const server = createServer(app).listen(0, "127.0.0.1");
  t.after(async () => {
    await server[Symbol.asyncDispose]();
    rmSync(directory, { recursive: true, force: true });
  });
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = (path, cookie, fields, source = origin) => fetch(origin + path, {
    method: fields ? "POST" : "GET",
    headers: { connection: "close", ...(cookie && { cookie }), ...(fields && source && { origin: source }) },
    body: fields instanceof FormData ? fields : fields && new URLSearchParams(fields),
    redirect: "manual",
  });
  const login = async (account, returnTo = "/account", cookie) => {
    const response = await request("/sign-in", cookie, { account, returnTo });
    assert.equal(response.status, 303);
    const setCookie = response.headers.get("set-cookie");
    assert.ok(setCookie && /HttpOnly/i.test(setCookie) && /SameSite=Strict/i.test(setCookie));
    return { cookie: setCookie.split(";")[0], location: response.headers.get("location") };
  };
  return { request, login, directory, expire: () => { now += 31 * 60 * 1000; }, tomorrow: () => { now += 86400000; } };
}

test("a session survives reload, returns to the requested note and is revoked on logout", async (t) => {
  const { request, login } = await fixture(t);
  const target = "/account?record=note-a";
  const redirect = await request(target);
  assert.equal(redirect.status, 303);
  const path = redirect.headers.get("location");
  assert.equal(path, "/sign-in?returnTo=%2Faccount%3Frecord%3Dnote-a");
  assert.match(await (await request(path)).text(), /name="returnTo" value="\/account\?record=note-a"/);
  const { cookie, location } = await login("student-a", target);
  assert.equal(location, target);
  for (let i = 0; i < 2; ++i) {
    const page = await request(location, cookie);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.match(await page.text(), /Welcome, Student A/);
  }
  const logout = await request("/sign-out", cookie, {});
  assert.equal(logout.status, 303);
  assert.ok(logout.headers.get("set-cookie")?.startsWith("scholarcamp.sid=;"));
  assert.equal((await request(target, cookie)).status, 303);
  assert.equal((await request(target, cookie, { status: "read" })).status, 401);
});

test("expired, malformed and absent sessions cannot access or mutate private state", async (t) => {
  const { request, login, expire } = await fixture(t);
  const { cookie } = await login("student-a");
  expire();
  for (const invalid of [cookie, "scholarcamp.sid=invalid", undefined]) {
    assert.equal((await request("/account", invalid)).status, 303);
    assert.equal((await request("/account", invalid, { status: "read" })).status, 401);
  }
  const fresh = await login("student-a");
  assert.match(await (await request("/account", fresh.cookie)).text(), /<strong>Unread/);
});

test("owner checks prevent cross-account reads and writes without changing either record", async (t) => {
  const { request, login } = await fixture(t);
  const a = await login("student-a");
  const b = await login("student-b");
  const target = "/account?record=note-a";
  assert.equal((await request(target, a.cookie, { status: "read" })).status, 303);
  const beforeA = await (await request("/account", a.cookie)).text();
  const beforeB = await (await request("/account", b.cookie)).text();
  assert.match(beforeA, /<strong>Read/);
  assert.match(beforeB, /<strong>Unread/);
  for (const fields of [undefined, { status: "unread" }]) {
    const denied = await request(target, b.cookie, fields);
    const absent = await request("/account?record=unknown", b.cookie, fields);
    assert.equal(denied.status, 404);
    assert.equal(absent.status, 404);
    assert.equal(await denied.text(), await absent.text());
  }
  assert.equal((await request("/account", b.cookie,
    { status: "read", owner: "student-a", record: "note-a" })).status, 400);
  assert.equal(await (await request("/account", a.cookie)).text(), beforeA);
  assert.equal(await (await request("/account", b.cookie)).text(), beforeB);
});

test("switching demo accounts rotates the session and invalidates the prior cookie", async (t) => {
  const { request, login } = await fixture(t);
  const a = await login("student-a");
  const b = await login("student-b", "/account", a.cookie);
  assert.ok(a.cookie !== b.cookie);
  assert.equal((await request("/account", a.cookie)).status, 303);
  assert.match(await (await request("/account", b.cookie)).text(), /Welcome, Student B/);
});

test("redirects accept only a local account destination", async (t) => {
  const { login } = await fixture(t);
  for (const input of ["//example.invalid", "https://example.invalid", "/account/../health",
    "/account?record=note-a&next=/health", "/account?record=%22", "/account\r\nX-Test: 1"]) {
    assert.equal((await login("student-a", input)).location, "/account");
  }
});

test("invalid login and disabled recovery avoid account details and create no session", async (t) => {
  const { request } = await fixture(t);
  for (const [route, accounts, status] of [
    ["/sign-in", ["", "unknown"], 401],
    ["/recover", ["student-a", "unknown"], 200],
  ]) {
    const pages = [];
    for (const account of accounts) {
      const response = await request(route, null, { account });
      assert.equal(response.status, status);
      assert.ok(!response.headers.has("set-cookie"));
      pages.push(await response.text());
    }
    assert.equal(pages[0], pages[1]);
    assert.match(pages[0], /role="alert"/);
    assert.doesNotMatch(pages[0], /unknown/);
  }
});

test("missing and foreign origins cannot sign in, sign out or write", async (t) => {
  const { request, login } = await fixture(t);
  const { cookie } = await login("student-b");
  for (const source of [null, "https://example.invalid"]) {
    for (const path of ["/sign-in", "/sign-out", "/account"]) {
      assert.equal((await request(path, cookie, { status: "read" }, source)).status, 403);
    }
  }
  assert.match(await (await request("/account", cookie)).text(), /<strong>Unread/);
});

test("production ignores the fixture switch and development requires explicit opt-in", async (t) => {
  for (const [mode, flag] of [["production", "1"], ["development", "0"], ["", "1"]]) {
    const { request } = await fixture(t, mode, flag);
    assert.doesNotMatch(await (await request("/")).text(), /href="\/account"/);
    for (const path of ["/sign-in", "/sign-out", "/recover", "/account"]) {
      assert.equal((await request(path)).status, 404);
      assert.equal((await request(path, null, { account: "student-a" })).status, 404);
    }
  }
});

const empty = ["0 of 13", "No version", "0", "0", "0", "0"];
const values = html => [...html.matchAll(/<p class="value">([^<]+)<\/p>/g)].map(m => m[1]);
const day = "2026-08-15";
const tracker = "/jobs/applications";
const event = (action, revision, extra = {}) => ({
  action, revision, request: randomUUID(), ...action !== "undo" && { date: day }, ...extra,
});

async function student(t) {
  const f = await fixture(t);
  const { cookie } = await f.login("student-a");
  const get = async (url = "/account", user = cookie) => {
    const response = await f.request(url, user);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store");
    if (url.startsWith("/account") || url.startsWith("/jobs")) {
      assert.equal(response.headers.get("referrer-policy"), "same-origin");
    }
    const html = await response.text();
    assert.doesNotMatch(html, /(?:href|src|action)="https?:/);
    return html;
  };
  const post = async (url, data, expected = 303) => {
    const response = await f.request(url, cookie, data);
    assert.equal(response.status, expected);
    return response.headers.get("location");
  };
  async function job(title, deadline = "") {
    const url = await post("/jobs", { title, employer: "Sample Studio", description: "Build a catalogue.",
      requiredSkills: "Java, SQL", preferredSkills: "JUnit", deadline });
    return url.split("?")[0].split("/")[2];
  }
  const save = (id, action = "save") => post("/jobs/discover/" + id + "/saved", { action });
  const start = (id, extra = {}) => post(tracker + "/job/" + id, event("start", 0, { previous: "", ...extra }));
  async function version(text) {
    const editor = "/resumes/editor";
    const html = await get(editor);
    const data = Object.fromEntries([...html.matchAll(/name="(base|source|order)" value="([^"]*)"/g)]
      .map(m => [m[1], m[2]]));
    await post(editor, { ...data, Education: "", Projects: text, Skills: "", Experience: "", Certificates: "", Links: "" });
    return (await get(editor)).match(/href="\/resumes\/editor\/versions\/([^"]+)">Open V/)[1];
  }
  return { ...f, cookie, get, post, job, save, start, version };
}

test("P14 new student, draft and confirmed completion use P03 details and only saved versions enable export", async t => {
  const { get, post, version } = await student(t);
  const first = await get();
  assert.deepEqual(values(first), empty);
  assert.match(first, /href="\/profile#degree">Start profile/);
  assert.match(await get("/account/assessed"), /No current assessments/);
  assert.match(await get("/account/applications"), /No submissions recorded/);
  assert.match(await get("/account/deadlines"), /No known upcoming deadlines/);
  await post("/profile", { revision: 0, intent: "later", grade: "0", degree: "B.Tech", year: "2027", advanced: "Java" });
  const draft = await get();
  assert.deepEqual(values(draft), ["4 of 13", ...empty.slice(1)]);
  assert.match(draft, /Draft 1 saved/);
  assert.match(draft, /href="\/profile#branch"/);
  assert.match(await get("/profile"), /4 of 13 core details/);
  await post("/profile", { revision: 1, intent: "draft", branch: "CS", college: "Example College", gradeType: "CGPA",
    scale: "10", projects: "Catalogue", roles: "Developer", cities: "Hyderabad", mode: "Hybrid", availability: "July" });
  assert.match(await get(), /Confirm your profile/);
  await post("/profile", { revision: 2, intent: "confirm" });
  const complete = await get();
  assert.equal(values(complete)[0], "13 of 13");
  assert.match(complete, /Revision 3 confirmed/);
  const form = new FormData();
  const pdf = execFileSync(process.platform === "win32" ? "python.exe" : "python3", ["-IB", "tests/browser/resume_fixtures.py", "pdf"]);
  form.append("resume", new Blob([pdf], { type: "application/pdf" }), "sample.pdf");
  const upload = await post("/resumes", form);
  const uploaded = await get();
  assert.equal(values(uploaded)[1], "No version");
  assert.ok(uploaded.includes("/resumes/" + upload.split("=")[1] + "/review"));
  const firstId = await version("Version one");
  assert.ok((await get()).includes("/resumes/editor/versions/" + firstId));
  const secondId = await version("Version two");
  const changed = await get();
  assert.equal(values(changed)[1], "Version 2");
  assert.ok(changed.includes("/resumes/editor/versions/" + secondId) && !changed.includes(firstId));
  assert.match(await get("/resumes/editor/versions/" + secondId), /Export V2 on A4/);
});

test("P14 all saved pages reconcile, upcoming dates deduplicate, order and roll over at UTC midnight", async t => {
  const { get, save, job, start, post, tomorrow, login } = await student(t);
  const today = await job("Today & tomorrow", day);
  const later = await job("Next week", "2026-08-21");
  const past = await job("Past date", "2026-08-14");
  const unknown = await job("Missing deadline");
  for (const id of [today, later, past, unknown, "demo-01", "demo-05", "demo-07", today]) await save(id);
  const attempt = await start(today);
  await post(attempt, event("Preparing", 1, { version: "" }));
  const html = await get();
  assert.deepEqual(values(html), ["0 of 13", "No version", "7", "0", "0", "3"]);
  assert.match(html, /including 2 expired/);
  assert.match(html, /Today &amp; tomorrow at Sample Studio closes today/);
  assert.match(html, /href="\/jobs\/discover\?view=saved#results"/);
  const saved = await get("/jobs/discover?view=saved");
  assert.match(saved, /7 opportunities/);
  assert.match(saved, /Page 1 of 2/);
  const list = await get("/account/deadlines");
  assert.match(list, /Due today or later \(3\)/);
  assert.match(list, /2 unknown dates · 2 past deadlines/);
  assert.match(list, /Today &amp; tomorrow[\s\S]+Next week[\s\S]+Java graduate engineer/);
  assert.doesNotMatch(list, /Missing deadline|Past date|Archived testing trainee/);
  assert.equal(list.split('href="' + attempt + '"').length, 2);
  await save(today, "unsave");
  assert.deepEqual(values(await get()).slice(2), ["6", "0", "0", "3"]);
  await save(later, "unsave");
  assert.equal(values(await get())[5], "2");
  tomorrow();
  const fresh = (await login("student-a")).cookie;
  assert.equal(values(await get("/account", fresh))[5], "1");
  assert.doesNotMatch(await get("/account/deadlines", fresh), /Today &amp; tomorrow/);
});

test("P14 counts effective submissions per attempt across retries, corrections, reversal, closure and deliberate reapplication", async t => {
  const { get, post, save, start } = await student(t);
  const id = "demo-01";
  await save(id);
  const path = await start(id, { date: "2026-08-01" });
  await post(path, event("Preparing", 1, { version: "", date: "2026-08-02" }));
  const totals = async (submitted, deadlines) => {
    assert.deepEqual(values(await get()).slice(4), [String(submitted), String(deadlines)]);
    const list = await get("/account/applications");
    assert.ok(list.includes(`Submitted attempts (${submitted})`));
    assert.equal((list.match(/<li>/g) ?? []).length, submitted);
    return list;
  };
  await totals(0, 1);
  const apply = event("record-applied", 2, { version: "", date: "2026-08-03" });
  await post(path, apply);
  await post(path, apply);
  await post(path, event("Interview", 3));
  await post(path, event("correct", 4, { target: 3, reason: "Calendar", date: "2026-08-04", version: "" }));
  const corrected = await totals(1, 0);
  assert.match(corrected, /Applied 2026-08-04 · Interview/);
  assert.ok(corrected.includes('href="' + path + '"'));
  await post(path, event("undo", 5, { target: 4, reason: "Wrong interview" }));
  await post(path, event("undo", 6, { target: 5, reason: "Wrong submission" }));
  await post(path, apply);
  await totals(0, 1);
  await post(path, event("record-applied", 7, { version: "" }));
  await post(path, event("Rejected", 8));
  assert.match(await totals(1, 0), /Rejected/);
  const second = await post(tracker + "/job/" + id, event("retry", 9, { previous: path.split("/").at(-1) }));
  await totals(1, 1);
  await post(second, event("record-applied", 1, { version: "" }));
  await post(second, event("Withdrawn", 2));
  assert.match(await totals(2, 0), /Withdrawn/);
  const other = await start("demo-02");
  await post(other, event("Withdrawn", 1));
  await totals(2, 0);
});

const checkBasis = html => html.match(/\/fit\?basis=([a-f0-9]{64})/)[1];

test("P14 fit requires an explicit current manual assessment, never counts browsing or a score alone", async t => {
  const { get, post, job, version, cookie, request } = await student(t);
  const id = await job("Private import");
  const path = "/jobs/" + id + "/fit";
  const record = path + "/record";
  const count = async n => assert.equal(values(await get())[3], String(n));
  const insufficient = await get(path);
  assert.doesNotMatch(insufficient, /Record fit assessment/);
  await post(record, { basis: checkBasis(insufficient) }, 422);
  await post("/profile", { revision: 0, intent: "confirm", advanced: "Java, SQL, JUnit" });
  const demo = await get("/jobs/demo-01/fit");
  assert.doesNotMatch(demo, /Record fit assessment/);
  await post("/jobs/demo-01/fit/record", { basis: checkBasis(demo) }, 404);
  const report = await get(path);
  assert.match(report, /100\.0%/);
  const basis = checkBasis(report);
  await count(0);
  for (const body of [{ basis, owner: "student-b" }, {}, { basis: "wrong" }, { basis, score: 100 }]) {
    await post(record, body, 400);
  }
  await post(record + "?basis=" + basis, { basis }, 400);
  assert.equal((await request(record, cookie, { basis }, "https://example.invalid")).status, 403);
  await post(record, { basis: checkBasis(demo) }, 409);
  await count(0);
  assert.equal(await post(record, { basis }), "/account/assessed");
  await post(record, { basis });
  await count(1);
  const list = await get("/account/assessed");
  assert.ok(list.includes(`href="${path}?basis=${basis}"`));
  assert.match(await get(path + "?basis=" + basis), /100\.0%/);
  await post("/profile", { revision: 1, intent: "draft", advanced: "CSS" });
  await count(1);
  assert.match(await get(), /Fit uses confirmed revision 1/);
  await post("/profile", { revision: 2, intent: "confirm" });
  await count(0);
  assert.match(await get("/account/assessed"), /Needs review \(1\)/);
  await post(record, { basis }, 409);
  const low = await get(path);
  assert.match(low, /class="figure">0\.0%/);
  const second = checkBasis(low);
  await post(record, { basis: second });
  await count(1);
  await post("/jobs/" + id + "/coverage", { base: "", required: "CSS", preferred: "SQL", version: await version("Catalogue") });
  await count(0);
  await post(record, { basis: second }, 409);
  await post(record, { basis: checkBasis(await get(path)) });
  await count(1);
  assert.doesNotMatch(await get("/account/assessed"), /Needs review/);
});

test("P14 switching identity clears all six cards and denies copied details, form fields and stale sessions", async t => {
  const { get, post, job, save, start, request, cookie, login, expire, version } = await student(t);
  const id = await job("Private catalogue job", day);
  const other = await job("Private schedule", day);
  await post("/profile", { revision: 0, intent: "confirm", advanced: "Java, SQL, JUnit" });
  const v = await version("Private example");
  const fit = "/jobs/" + id + "/fit";
  const basis = checkBasis(await get(fit));
  await post(fit + "/record", { basis });
  await save(id);
  await save(other);
  const path = await start(id);
  await post(path, event("record-applied", 1, { version: v }));
  const before = await get();
  assert.deepEqual(values(before), ["1 of 13", "Version 1", "2", "1", "1", "1"]);
  const b = (await login("student-b", "/account", cookie)).cookie;
  for (const url of ["/account", "/account/assessed", "/account/deadlines", "/account/applications"]) {
    const html = await get(url, b);
    assert.doesNotMatch(html, /Private catalogue job|Private schedule|Student A/);
    assert.ok(![id, other, v, basis, path].some(s => html.includes(s)));
    if (url === "/account") assert.deepEqual(values(html), empty);
    assert.equal((await request(url + "?owner=student-a", b)).status, 404);
    assert.equal((await request(url, cookie)).status, 303);
    assert.equal((await request(url)).status, 303);
  }
  for (const url of [fit, path, "/resumes/editor/versions/" + v, "/jobs/discover/" + other]) {
    assert.equal((await request(url, b)).status, 404);
  }
  assert.equal((await request(fit + "/record", b, { basis })).status, 404);
  assert.equal((await request(fit + "/record", cookie, { basis })).status, 401);
  const a = (await login("student-a", "/account", b)).cookie;
  assert.equal(await get("/account", a), before);
  expire();
  assert.equal((await request("/account/applications", a)).status, 303);
  assert.equal((await request(fit + "/record", a, { basis })).status, 401);
  const prod = await fixture(t, "production");
  assert.equal((await prod.request("/account/assessed", a)).status, 404);
  assert.equal((await prod.request(fit + "/record", a, { basis })).status, 404);
});

test("P14 unavailable storage gives a private retry state and never presents missing data as zero", async t => {
  const { save, get, cookie, request, directory } = await student(t);
  await save("demo-01");
  const before = await get();
  for (const area of ["jobs", "intake", "versions"]) {
    const target = join(directory, area);
    changeAccess(target, 0o755);
    try {
      for (const url of ["/account", "/account/deadlines"]) {
        const result = await request(url, cookie);
        assert.equal(result.status, 503);
        assert.equal(result.headers.get("cache-control"), "no-store");
        const html = await result.text();
        assert.deepEqual(values(html), []);
        assert.match(html, /role="alert"/);
        assert.ok(html.includes(`href="${url}">Try again`));
        assert.ok(!html.includes(directory));
        assert.doesNotMatch(html, /Student A|\.sqlite|Java graduate engineer/);
      }
    } finally {
      changeAccess(target, 0o700);
    }
    assert.equal(await get(), before);
  }
});
