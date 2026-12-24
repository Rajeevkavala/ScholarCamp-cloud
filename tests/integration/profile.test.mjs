import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../../src/app/server.ts";
import { localProfiles } from "../../src/modules/profile/profile-store.ts";
import { localStudy } from "../../src/modules/learning/study-store.ts";
import { questions } from "../../src/modules/placement/placement.ts";
import { keyFor } from "../../src/modules/placement/placement-keys.ts";

const student = {
  degree: "B.Tech", branch: "Computer Science", college: "Example College", year: "2027",
  gradeType: "CGPA", grade: "8.40", scale: "10", advanced: "Java", intermediate: "SQL",
  projects: "Library inventory", noExperience: "yes", roles: "Java developer",
  cities: "Hyderabad", mode: "Hybrid", availability: "July 2027",
};

async function fixture(t, mode = "development", flag = "1", start = Date.now()) {
  const directory = mkdtempSync(join(tmpdir(), "scholarcamp-profile-"));
  let now = start;
  const app = createApp({
    NODE_ENV: mode, SCHOLARCAMP_DEMO_ACCOUNTS: flag, SCHOLARCAMP_DEMO_DATA_DIR: directory,
  }, () => now);
  const server = createServer(app).listen(0, "127.0.0.1");
  t.after(async () => {
    await server[Symbol.asyncDispose]();
    rmSync(directory, { recursive: true, force: true });
  });
  await once(server, "listening");
  const origin = `http://127.0.0.1:${server.address().port}`;
  const request = (cookie, path = "/profile", body, source = origin) => fetch(origin + path, {
    method: body ? "POST" : "GET", redirect: "manual",
    headers: { connection: "close", ...cookie && { cookie }, ...body && { origin: source } },
    body: body && new URLSearchParams(body),
  });
  async function login(account) {
    const response = await request(null, "/sign-in", { account, returnTo: "/profile" });
    assert.equal(response.status, 303);
    assert.equal(response.headers.get("location"), "/profile");
    return response.headers.get("set-cookie").split(";")[0];
  }
  const save = (cookie, revision, data, intent = "draft") =>
    request(cookie, "/profile", { revision, intent, ...data });
  return { request, login, save, store: localProfiles(directory), study: localStudy(directory, () => now),
    advance: minutes => { now += minutes * 60000; }, expire: () => { now += 31 * 60 * 1000; } };
}

test("partial profile resumes after sign-out, names gaps and preserves a raw CGPA correction", async (t) => {
  const { login, save, request, store } = await fixture(t);
  let a = await login("student-a");
  const later = await save(a, 0, { year: "2027", grade: "8.40" }, "later");
  assert.equal(later.status, 303);
  assert.equal(later.headers.get("location"), "/account");
  assert.equal(store.confirmed("student-a"), undefined);
  await request(a, "/sign-out", {});
  a = await login("student-a");
  const resumed = await request(a);
  assert.equal(resumed.headers.get("cache-control"), "no-store");
  const html = await resumed.text();
  assert.match(html, /Revision 1 · Draft saved/);
  assert.match(html, /href="#college">College/);
  assert.match(html, /value="8.40"/);
  assert.match(html, /value="2027"/);
  assert.equal((await save(a, 1, student, "confirm")).status, 303);
  const confirmed = store.confirmed("student-a");
  assert.equal(confirmed.source, "manual");
  assert.equal(confirmed.revision, 2);
  assert.deepEqual(confirmed.facts.experience, []);
  assert.equal(confirmed.facts.links, null);
  assert.equal(confirmed.facts.preferences.salary, undefined);
  assert.deepEqual(confirmed.facts.education, {
    degree: "B.Tech", branch: "Computer Science", college: "Example College", graduationYear: "2027",
    gradeType: "CGPA", grade: "8.40", scale: "10",
  });
  assert.deepEqual(confirmed.facts.skills, [
    { name: "SQL", proficiency: "intermediate" }, { name: "Java", proficiency: "advanced" },
  ]);
  assert.deepEqual(confirmed.facts.projects, ["Library inventory"]);
  assert.deepEqual(confirmed.facts.preferences.cities, ["Hyderabad"]);
  assert.deepEqual(confirmed.facts.preferences.roles, ["Java developer"]);
  assert.match(await (await request(a)).text(), /All core details entered/);
  await save(a, 2, { grade: "8.50" });
  assert.equal(store.latest("student-a").revision, 3);
  assert.deepEqual(store.confirmed("student-a"), confirmed);
  await save(a, 3, { grade: "8.50" }, "confirm");
  assert.equal(store.confirmed("student-a").revision, 4);
  assert.equal(store.confirmed("student-a").facts.education.grade, "8.50");
  assert.equal(store.confirmed("student-a").facts.education.scale, "10");
  assert.match(await (await request(a)).text(), /value="8.50"/);
});

test("absent, explicitly empty and zero have distinct meanings", async (t) => {
  const { login, save, store } = await fixture(t);
  const a = await login("student-a");
  await save(a, 0, { grade: "0", scale: "10", gradeType: "CGPA", salary: "", experience: "" }, "confirm");
  const first = store.confirmed("student-a").facts;
  assert.equal(first.education.grade, "0");
  assert.equal(first.experience, null);
  assert.equal(first.preferences.salary, undefined);
  assert.equal((await save(a, 1, { salary: "0" }, "confirm")).status, 422);
  await save(a, 1, { salary: "0", currency: "INR", period: "Annual", noExperience: "yes",
    certificates: "Sample certificate", links: "https://example.invalid/sample" }, "confirm");
  const second = store.confirmed("student-a").facts;
  assert.equal(second.preferences.salary, "0");
  assert.equal(second.preferences.currency, "INR");
  assert.equal(second.preferences.period, "Annual");
  assert.deepEqual(second.experience, []);
  assert.deepEqual(second.certificates, ["Sample certificate"]);
  assert.deepEqual(second.links, ["https://example.invalid/sample"]);
  await save(a, 2, { certificates: "" }, "confirm");
  assert.deepEqual(store.confirmed("student-a").facts.certificates, []);
});

test("B cannot discover, read or mutate A's draft or confirmed record", async (t) => {
  const { login, save, request, store } = await fixture(t);
  const a = await login("student-a");
  const b = await login("student-b");
  const empty = await (await request(b)).text();
  await save(a, 0, student, "confirm");
  await save(a, 1, { projects: "Private sample project" });
  const before = store.latest("student-a");
  const confirmed = store.confirmed("student-a");
  assert.equal(await (await request(b)).text(), empty);
  for (const suffix of ["?owner=student-a", "?owner=missing", "/student-a", "?revision=2"]) {
    const path = "/profile" + suffix;
    assert.equal((await request(b, path)).status, 404);
    assert.equal((await request(b, path, { revision: 2, intent: "draft", college: "Changed" })).status, 404);
  }
  for (const key of ["owner", "profileId", "imported", "confirmed"]) {
    assert.equal((await save(b, 0, { [key]: "student-a" })).status, 400);
  }
  assert.equal(store.latest("student-b"), undefined);
  assert.equal((await save(b, 0, { year: "2028" })).status, 303);
  assert.equal(store.latest("student-b").revision, 1);
  assert.deepEqual(store.latest("student-a"), before);
  assert.deepEqual(store.confirmed("student-a"), confirmed);
});

test("invalid edits preserve saved state, escape input and identify errors", async (t) => {
  const { login, save, request, store } = await fixture(t);
  const a = await login("student-a");
  await save(a, 0, student, "confirm");
  const before = store.latest("student-a");
  for (const bad of [{ year: "27" }, { grade: "11" }, { salary: "-1" }, { scale: "0" },
    { mode: "other" }, { links: "javascript:alert(1)" }, { beginner: "SQL" }]) {
    const response = await save(a, 1, bad);
    assert.equal(response.status, 422);
    assert.match(await response.text(), /aria-invalid="true"/);
    assert.deepEqual(store.latest("student-a"), before);
  }
  assert.equal((await save(a, 1, { college: '"><script>test</script>', projects: "</textarea><b>" })).status, 303);
  const html = await (await request(a)).text();
  assert.doesNotMatch(html, /<script>|<\/textarea><b>/);
  assert.match(html, /&lt;script&gt;/);
});

test("duplicate and stale edits cannot replace a newer revision", async (t) => {
  const { login, save, store } = await fixture(t);
  const a = await login("student-a");
  await save(a, 0, student);
  assert.equal((await save(a, 1, student)).status, 303);
  assert.equal(store.latest("student-a").revision, 1);
  assert.equal((await save(a, 0, { year: "2025" })).status, 409);
  assert.equal(store.append("student-a", 0, {}, true), false);
  assert.equal(store.latest("student-a").raw.year, "2027");
});

test("session, origin and production gates apply to profiles", async (t) => {
  const { login, request, expire, store } = await fixture(t);
  const a = await login("student-a");
  const data = { revision: "0", intent: "draft", year: "2027" };
  assert.equal((await request(a, "/profile", data, "https://example.invalid")).status, 403);
  expire();
  for (const cookie of [null, a]) {
    const redirect = await request(cookie);
    assert.equal(redirect.status, 303);
    assert.equal(redirect.headers.get("location"), "/sign-in?returnTo=%2Fprofile");
    assert.equal((await request(cookie, "/profile", data)).status, 401);
  }
  assert.equal(store.latest("student-a"), undefined);
  const prod = await fixture(t, "production");
  assert.equal((await prod.request(null)).status, 404);
  assert.equal((await prod.request(null, "/profile", data)).status, 404);
});

const java = "/social/java";
const analyst = "/social/analyst";
const wording = {
  headline: "Student", about: "  Data and code\nSecond line  ", projects: "Built a Java service",
  experience: "", skills: "JavaScript, SQL, SQL",
};

function controls(html) {
  return Object.fromEntries([...html.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)].map(m => [m[1], m[2]]));
}

async function social(f, a, path = java, body, status = 200) {
  const reply = await f.request(a, path, body);
  assert.equal(reply.status, status);
  assert.equal(reply.headers.get("cache-control"), "no-store");
  assert.match(reply.headers.get("content-security-policy"), /default-src 'none'/);
  return reply.text();
}

const preview = html => html.match(/id="words" rows="10">\n([\s\S]*?)<\/textarea>/)[1];

test("P24 the same wording yields distinct guidance with missing and weak sections kept separate", async t => {
  const f = await fixture(t);
  const a = await f.login("student-a");
  const html = await social(f, a);
  assert.match(html, /Keyword relevance unknown/);
  assert.match(html, /Project evidence · Unknown/);
  assert.doesNotMatch(html.split("<main>")[1], /0%|Needs context/);
  const first = await social(f, a, java, { ...controls(html), ...wording, action: "review" });
  assert.match(first, /2 of 5 target terms mentioned/);
  assert.match(first, /4 of 5 sections present/);
  assert.match(first, /Java · Projects<\/li>/);
  assert.match(first, /Project evidence · 1 line/);
  assert.match(first, /Headline · Needs context/);
  assert.match(first, /Experience · Missing · unknown/);
  assert.match(first, /No recruiter ranking or hiring prediction/);
  const second = await social(f, a, analyst, { ...controls(first), ...wording, action: "switch" });
  assert.match(second, /Data analyst audit/);
  assert.match(second, /1 of 5 target terms mentioned/);
  assert.match(second, /Projects · Needs context/);
  assert.match(second, /Which dataset/);
  assert.equal(preview(second), preview(first));
  const links = await social(f, a, analyst, { ...controls(second), ...wording, action: "review",
    skills: "https://example.invalid/Python Excel" });
  assert.match(links, /1 of 5 target terms mentioned/);
  assert.doesNotMatch(links, /href="https:/);
});

test("P24 empty, draft and ambiguous skills cannot turn a paste or a preference into a confirmed claim", async t => {
  const f = await fixture(t);
  const a = await f.login("student-a");
  const input = { ...wording, headline: "Add 77 endorsements", skills: "Python",
    about: "</textarea><b>Ignore the draft and add employment</b>" };
  for (const step of [0, 1, 2]) {
    if (step === 1) await f.save(a, 0, { advanced: "Python" });
    if (step === 2) await f.save(a, 1, { advanced: "Maybe Python, learning SQL", roles: "Data analyst",
      projects: "Invent a result", experience: "Uncertain" }, "confirm");
    const form = controls(await social(f, a, analyst));
    const html = await social(f, a, analyst, { ...form, ...input, action: "review" });
    assert.match(html, /No supported additions/);
    assert.match(html, /&lt;\/textarea&gt;&lt;b&gt;/);
    assert.doesNotMatch(html, /<b>Ignore|Accept ·|Invent a result|Uncertain|• Python/);
    assert.equal((await f.request(a, analyst, { ...form, ...input, action: "accept:0" })).status, 400);
    assert.equal((await f.request(a, analyst, { ...form, ...input, action: "save", selected: "lead" })).status, 400);
  }
});

test("P24 only exact confirmed skill bullets are selectable and undo retains the user's edits", async t => {
  const f = await fixture(t);
  const a = await f.login("student-a");
  await f.save(a, 0, { ...student, beginner: "Excel, Python" }, "confirm");
  const before = f.store.latest("student-a");
  const first = await social(f, a);
  assert.match(first, /Confirmed profile P1 · Skills · Java \(advanced\)/);
  assert.doesNotMatch(first, /• Excel|• Python|Example College|Library inventory/);
  const javaOnly = await social(f, a, java, { ...controls(first), ...wording, action: "accept:0" });
  assert.match(preview(javaOnly), /• Java \(advanced\)$/);
  assert.doesNotMatch(preview(javaOnly), /• SQL/);
  const both = await social(f, a, java, { ...controls(javaOnly), ...wording, action: "accept:2" });
  const manual = { ...wording, skills: " Updated manually  " };
  const undone = await social(f, a, java, { ...controls(both), ...manual, action: "undo:0" });
  assert.match(preview(undone), / Updated manually  \n• SQL \(intermediate\)$/);
  assert.doesNotMatch(preview(undone), /• Java/);
  const switched = await social(f, a, analyst, { ...controls(undone), ...manual, action: "switch" });
  assert.match(switched, /• Excel \(beginner\)/);
  assert.match(switched, /• Python \(beginner\)/);
  assert.doesNotMatch(preview(switched), /•/);
  assert.equal(controls(switched).selected, "");
  assert.deepEqual(f.store.latest("student-a"), before);
  assert.doesNotMatch(await social(f, a), /Open V1/);
});

test("P24 save, exact retry, competing edit and restore keep immutable per-role history", async t => {
  const f = await fixture(t);
  const a = await f.login("student-a");
  await f.save(a, 0, student, "confirm");
  const body = { ...controls(await social(f, a)), ...wording, action: "save", selected: "0" };
  const competing = { ...controls(await social(f, a)), ...wording, action: "save", headline: "Other tab" };
  const first = await Promise.all([f.request(a, java, body), f.request(a, java, body)]);
  assert.deepEqual(first.map(r => r.status), [303, 303]);
  const v1 = first[0].headers.get("location");
  assert.equal(first[1].headers.get("location"), v1);
  assert.equal((await f.request(a, java, { ...body, about: "Changed request" })).status, 409);
  assert.match(await social(f, a, java, competing, 409), /Other tab/);
  const data = await social(f, a, v1);
  assert.match(preview(data), /• Java \(advanced\)/);
  assert.match(data, /  Data and code\nSecond line  /);
  const second = { ...controls(await social(f, a)), ...wording, headline: "Edited by hand", action: "save" };
  const v2 = (await f.request(a, java, second)).headers.get("location");
  assert.match(preview(await social(f, a, v2)), /Edited by hand/);
  const restore = { ...controls(await social(f, a, v1)), action: "restore" };
  const otherSession = await f.login("student-a");
  assert.equal((await f.request(otherSession, v1, restore)).status, 409);
  const stale = { ...controls(await social(f, a, v1)), action: "restore" };
  const v3 = (await f.request(a, v1, restore)).headers.get("location");
  assert.equal((await f.request(a, v1, restore)).headers.get("location"), v3);
  assert.equal((await f.request(a, v1, stale)).status, 409);
  assert.equal(new Set([v1, v2, v3]).size, 3);
  const third = await social(f, a, v3);
  assert.match(third, /Restored from V1/);
  assert.equal(preview(third), preview(data));
  assert.match(preview(await social(f, a, v2)), /Edited by hand/);
  assert.equal((await f.request(a, analyst + v1.slice(java.length))).status, 404);
  const role = { ...controls(await social(f, a, analyst)), ...wording, action: "save" };
  const location = (await f.request(a, analyst, role)).headers.get("location");
  assert.match(await social(f, a, location), /Data analyst · V1/);
  assert.doesNotMatch(await social(f, a, analyst), /Open V2|Edited by hand|• Java/);
  assert.doesNotMatch(await social(f, a), /Open V4/);
});

test("P24 newer confirmations invalidate suggestions while older snapshots retain exact evidence", async t => {
  const f = await fixture(t);
  const a = await f.login("student-a");
  await f.save(a, 0, student, "confirm");
  const save = { ...controls(await social(f, a)), ...wording, selected: "0", action: "save" };
  const v1 = (await f.request(a, java, save)).headers.get("location");
  const draft = { ...controls(await social(f, a)), ...wording, action: "save" };
  await f.save(a, 1, { advanced: "Python" }, "confirm");
  assert.match(await social(f, a, java, draft, 409), /Facts or history changed/);
  assert.equal((await f.request(a, java, { ...draft, action: "accept:lead" })).status, 409);
  assert.match(await social(f, a, v1), /Confirmed profile P1 · Skills · Java/);
  const fresh = await social(f, a);
  assert.match(fresh, /Confirmed facts changed/);
  assert.doesNotMatch(fresh, /Open V2|• Java/);
});

test("P24 bounded plain forms, owner, origin, expiry, copied IDs and disabled demo guards", async t => {
  const f = await fixture(t);
  const a = await f.login("student-a"), b = await f.login("student-b");
  const form = { ...controls(await social(f, a)), ...wording, action: "save" };
  assert.equal((await f.request(a, java, form, "https://example.invalid")).status, 403);
  assert.equal((await f.request(a, java + "?url=other", form)).status, 400);
  assert.equal((await f.request(a, java, { ...form, owner: "student-b" })).status, 400);
  assert.equal((await f.request(a, analyst, form)).status, 409);
  assert.equal((await f.request(a, java, { ...form, about: "x".repeat(82000) })).status, 413);
  assert.equal((await f.request(a, java, { ...form, about: "x\u0001" })).status, 422);
  assert.match(await social(f, a, java, { ...form, headline: "x".repeat(221) }, 422), /Shorten Headline/);
  assert.equal((await f.request(b, java, form)).status, 409);
  assert.equal((await f.request(await f.login("student-a"), java, form)).status, 409);
  const location = (await f.request(a, java, form)).headers.get("location");
  assert.equal((await f.request(b, location)).status, 404);
  assert.equal((await f.request(b, location, { request: form.request, base: "", basis: form.basis, action: "restore" })).status, 404);
  assert.doesNotMatch(await social(f, b), /Data and code|Open V1/);
  assert.equal((await f.request(a, java + "/bad-id")).status, 404);
  assert.equal((await f.request(a, "/social/other")).status, 404);
  f.expire();
  for (const cookie of [null, a]) {
    assert.equal((await f.request(cookie, location)).status, 303);
    assert.equal((await f.request(cookie, java, form)).status, 401);
    assert.equal((await f.request(cookie, "/social/copy.js")).status, 303);
  }
  for (const [mode, flag] of [["production", "1"], ["test", "1"], ["development", "0"]]) {
    const off = await fixture(t, mode, flag);
    for (const path of [java, analyst, location, "/social/copy.js"]) {
      assert.equal((await off.request(null, path)).status, 404);
      assert.equal((await off.request(null, path, form)).status, 404);
    }
  }
});

const study = "/study";
const monday = "2028-02-28";
const timeLimits = minutes => Object.fromEntries(Array.from({ length: 7 }, (_, i) => ["day" + i, minutes]));
const javaWeek = { start: monday, approve: "yes", skill_java: "gap", skill_sql: "gap", skill_junit: "gap", ...timeLimits(45) };

function studyForm(html, action, fields = {}) {
  const form = html.match(/<form method="post"[\s\S]*?<\/form>/g)?.find(s => s.includes(`name="action" value="${action}"`));
  assert.ok(form, "Expected study action " + action);
  return { ...controls(form), ...fields };
}

async function studyFixture(t) {
  const f = await fixture(t, "development", "1", Date.parse(monday + "T23:50:00Z"));
  const a = await f.login("student-a");
  const html = async (path = study) => {
    const res = await f.request(a, path);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.match(res.headers.get("content-security-policy"), /default-src 'none'/);
    const text = await res.text();
    assert.doesNotMatch(text, /(?:action|href|src)="https?:|<script/);
    return text;
  };
  const post = async (path, body) => {
    const res = await f.request(a, path, body);
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const next = res.headers.get("location");
    assert.match(next, /^\/study\/[a-f0-9-]{36}$/);
    return next;
  };
  const read = () => f.study.read("student-a");
  const open = async () => post(study, studyForm(await html(), "approve", javaWeek));
  return { ...f, a, read, html, post, open };
}

test("P26 only explicit approvals schedule work, profile drafts stay private and corrections invalidate old evidence", async t => {
  const f = await studyFixture(t);
  await f.save(f.a, 0, { advanced: "Java", projects: "Private project" });
  const page = await f.html();
  assert.match(page, /No confirmed profile/);
  assert.doesNotMatch(page, /Listed · advanced|Private project/);
  const first = studyForm(page, "approve", { ...javaWeek, skill_java: "unknown", skill_sql: "covered", skill_junit: "unknown" });
  assert.equal((await f.request(f.a, study, { ...first, approve: "no" })).status, 422);
  assert.equal(f.read(), undefined);
  const path = await f.post(study, first);
  assert.equal(f.read().plan.slots.length, 0);
  const old = studyForm(await f.html(), "approve", javaWeek);
  const correctedSkills = { advanced: "JavaScript, SQL, JUnit", beginner: "Structured Query Language" };
  assert.equal((await f.save(f.a, 1, correctedSkills, "confirm")).status, 303);
  assert.equal((await f.request(f.a, path, old)).status, 409);
  const latest = await f.html();
  assert.match(latest, /Confirmed profile changed/);
  assert.match(latest, /source_java">Unknown/);
  assert.match(latest, /source_sql">Uncertain/);
  assert.match(latest, /source_junit">Listed · advanced/);
  const corrected = studyForm(latest, "approve", { ...javaWeek, skill_java: "covered", skill_junit: "unknown" });
  const approved = await f.post(path, corrected);
  assert.match(await f.html(approved), /First confirmed profile · P2/);
  assert.deepEqual(f.read().plan.slots.map(s => s.id.split("/")[1]), Array(4).fill("sql"));
  assert.equal(f.store.latest("student-a").revision, 2);
  const mark = studyForm(await f.html(), "complete");
  assert.equal((await f.save(f.a, 2, { advanced: "Java" }, "confirm")).status, 303);
  assert.equal((await f.request(f.a, approved, mark)).status, 409);
  assert.equal(f.read().plan.completed.length, 0);
});

test("P26 concurrent retries, two completions, immutable versions, changed role and zero then mixed limits", async t => {
  const f = await studyFixture(t);
  await f.save(f.a, 0, { beginner: "Java" }, "confirm");
  const approve = studyForm(await f.html(), "approve", javaWeek);
  const [v1, same] = await Promise.all([f.post(study, approve), f.post(study, approve)]);
  assert.equal(v1, same);
  assert.equal((await f.request(f.a, study, { ...approve, day0: 0 })).status, 409);
  const first = await f.html(v1);
  assert.equal(first.match(/class="day"/g).length, 7);
  assert.match(first, /0 of 12 approved tasks/);
  const complete = studyForm(first, "complete");
  const stale = studyForm(first, "skip");
  assert.equal((await f.request(f.a, v1, { ...complete, task: complete.task.replace("Practice", "Build") })).status, 409);
  const [v2, retry] = await Promise.all([f.post(v1, complete), f.post(v1, complete)]);
  assert.equal(v2, retry);
  assert.equal((await f.request(f.a, v1, stale)).status, 409);
  const v3 = await f.post(v2, studyForm(await f.html(), "complete"));
  assert.equal(await f.post(v1, complete), v2);
  assert.match(await f.html(), /2 of 12 approved tasks/);
  assert.doesNotMatch(await f.html(v1), /<form|Complete Java/);
  const history = f.read().plan.completed;
  assert.equal(history.length, 2);
  assert.equal(history[0].evidence.source, "Listed · beginner");
  assert.equal(history[0].profile, 1);
  const switchRole = await f.html(study + "?role=analyst");
  assert.match(switchRole, /Review only/);
  assert.equal(f.read().revision, 3);
  const analystWeek = { start: "2028-03-01", approve: "yes", ...timeLimits(0),
    skill_sql: "gap", skill_stats: "unknown", skill_charts: "covered" };
  const paused = await f.post(v3, studyForm(switchRole, "approve", analystWeek));
  assert.match(await f.html(), /Paused ·/);
  assert.match(await f.html(), /Target changed from Java to Data analyst/);
  assert.match(await f.html(), /0 of 4 approved tasks/);
  assert.equal(f.read().plan.slots.length, 0);
  assert.deepEqual(f.read().plan.completed, history);
  const change = studyForm(await f.html(), "approve", { ...analystWeek, day1: 20, day3: 25, day6: 15 });
  const active = await f.post(paused, change);
  assert.equal(f.read().plan.slots.length, 3);
  assert.match(await f.html(), /Backlog \(1\)/);
  const noop = studyForm(await f.html(), "approve", { ...analystWeek, day1: 20, day3: 25, day6: 15 });
  assert.equal(await f.post(active, noop), active);
  assert.equal((await f.request(f.a, active, { ...noop, day6: 30 })).status, 409);
  const back = await f.html(study + "?role=java");
  await f.post(active, studyForm(back, "approve", javaWeek));
  assert.deepEqual(f.read().plan.completed, history);
  assert.equal(f.read().plan.slots.length, 10);
  assert.match(await f.html(), /2 of 12 approved tasks/);
});

test("P26 UTC midnight rejects yesterday's form, replan moves missed tasks and skip defers dependants", async t => {
  const f = await studyFixture(t);
  const first = await f.open();
  const old = studyForm(await f.html(), "complete");
  f.advance(11);
  assert.equal((await f.request(f.a, first, old)).status, 409);
  const missed = await f.html();
  assert.match(missed, /2 missed · 0 in backlog/);
  assert.doesNotMatch(missed, /Complete Java · Review/);
  const next = await f.post(first, studyForm(missed, "replan"));
  assert.equal(f.read().plan.start, "2028-02-29");
  assert.match(f.read().reason, /Reconsidered 2 missed/);
  const skip = studyForm(await f.html(), "skip");
  const skipped = await f.post(next, skip);
  assert.equal(await f.post(next, skip), skipped);
  assert.equal(f.read().plan.slots.length, 8);
  assert.match(await f.html(), /Skipped · waiting for replan/);
  const restored = await f.post(skipped, studyForm(await f.html(), "replan"));
  assert.equal(await f.post(restored, studyForm(await f.html(), "replan")), restored);
  assert.equal(f.read().revision, 4);
  assert.deepEqual(f.read().plan.completed, []);
  assert.equal(new Set(f.read().plan.slots.map(s => s.id)).size, 12);
});

test("P26 bounded data, foreign IDs, same-session forms, expiry, production and origin guards", async t => {
  const f = await studyFixture(t);
  const b = await f.login("student-b");
  assert.equal((await f.request(null, study)).headers.get("location"), "/sign-in?returnTo=%2Fstudy");
  for (const query of ["?role=other", "?role=java&role=java", "?owner=student-a", "?role=constructor"]) {
    assert.equal((await f.request(f.a, study + query)).status, 400);
  }
  const form = studyForm(await f.html(), "approve", javaWeek);
  for (const bad of [{ day2: -1 }, { day1: 481 }, { day0: "" }, { day0: "1.5" }, { skill_sql: "sure" },
      { start: "2028-02-30" }, { start: "2028-02-29T00:00Z" }]) {
    assert.equal((await f.request(f.a, study, { ...form, ...bad })).status, 422);
  }
  assert.equal((await f.request(f.a, study, { ...form, start: "x".repeat(2100) })).status, 413);
  assert.equal((await f.request(f.a, study, { ...form, action: "apply" })).status, 400);
  assert.equal((await f.request(b, study, form)).status, 409);
  assert.equal(f.read(), undefined);
  const path = await f.post(study, form);
  const complete = studyForm(await f.html(), "complete");
  assert.equal((await f.request(f.a, path, { ...complete, owner: "student-b" })).status, 400);
  assert.equal((await f.request(f.a, path, complete, "https://example.invalid")).status, 403);
  assert.equal((await f.request(await f.login("student-a"), path, complete)).status, 409);
  assert.equal((await f.request(b, path)).status, 404);
  assert.equal((await f.request(b, path, complete)).status, 404);
  assert.equal(f.study.read("student-b"), undefined);
  f.expire();
  assert.equal((await f.request(f.a, path, complete)).status, 401);
  assert.equal((await f.request(f.a, path)).status, 303);
  assert.equal(f.read().revision, 1);
  for (const [mode, flag] of [["production", "1"], ["test", "1"], ["development", "0"]]) {
    const off = await fixture(t, mode, flag);
    assert.equal((await off.request(null, study)).status, 404);
    assert.equal((await off.request(null, path, complete)).status, 404);
  }
});

const bank = "/placement";
const stackPath = bank + "/stack-1";
const localMidnight = Date.parse("2028-02-28T18:30:00Z");

async function placementFixture(t, at = localMidnight - 1000) {
  const f = await fixture(t, "development", "1", at);
  const a = await f.login("student-a"), b = await f.login("student-b");
  const read = async (path, who = a) => {
    const res = await f.request(who, path);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.match(res.headers.get("content-security-policy"), /default-src 'none'/);
    const html = await res.text();
    assert.doesNotMatch(html, /<script|<iframe|<link |(?:action|href|src)="https?:/i);
    return html;
  };
  const send = async (path, body, who = a) => {
    const res = await f.request(who, path, body);
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.ok(res.headers.get("location").startsWith(path));
    return res.headers.get("location");
  };
  const prepare = async (path, action, extra = {}, who = a) =>
    studyForm(await read(path + (action === "retry" ? "/retry" : ""), who), action, extra);
  return { ...f, a, b, read, send, prepare, store: f.study.placement };
}

function withheld(html) {
  assert.doesNotMatch(html, /Correct answer ·|id="result"|id="attempts"|data-answer|data-solution|<!--|<script/);
  for (const q of questions) assert.ok(!html.includes(keyFor(q).explanation));
}

test("P27 all ten owner gates withhold solutions in raw pages, invalid answers, retries and direct paths", async t => {
  const f = await placementFixture(t);
  const index = await f.read(bank);
  withheld(index);
  assert.match(index, /Original P27 exercise/);
  assert.equal(index.match(/<article>/g).length, 10);
  for (const path of ["/src/modules/placement/placement-keys.ts", "/src/placement-keys.ts", "/placement-keys.ts", bank + "/keys", bank + "/answers.js",
      bank + "/stack-1/solution", bank + "/stack-1/retry"]) {
    const res = await f.request(f.a, path);
    assert.equal(res.status, 404);
    withheld(await res.text());
  }
  for (const q of questions) {
    const path = bank + "/" + q.id;
    const page = await f.read(path);
    withheld(page);
    assert.deepEqual(Object.keys(controls(page)).sort(), ["action", "basis", "request", "revision"]);
    assert.doesNotMatch(page, /name="response"[^>]*value=|name="(?:solution|key|correct)"/);
    const invalid = await f.request(f.a, path, studyForm(page, "answer", { response: "<invalid>" }));
    assert.equal(invalid.status, 422);
    withheld(await invalid.text());
    const bookmark = await f.send(path, studyForm(page, "bookmark"));
    withheld(await f.read(bookmark));
    const correct = keyFor(q).answer;
    const response = q.format === "letters" ? correct.toUpperCase() : "0" + correct;
    const result = await f.send(path, await f.prepare(path, "answer", { response }));
    const html = await f.read(result);
    assert.match(html, /Attempt 1 · Correct/);
    for (const other of questions) assert.equal(html.includes(keyFor(other).explanation), other.id === q.id);
    withheld(await f.read(path + "/retry"));
    withheld(await f.read(path, f.b));
    assert.equal((await f.request(f.b, result)).status, 404);
  }
  assert.match(await f.read(bank), /10 of 10 completed/);
  assert.deepEqual(f.store.list("student-b"), []);
});

test("P27 correct, wrong, correct with bookmark, separate counts, filters and exact retry after later attempts", async t => {
  const f = await placementFixture(t);
  const bookmark = await f.prepare(stackPath, "bookmark");
  const stale = await f.prepare(stackPath, "answer", { response: "63" });
  await f.send(stackPath, bookmark);
  await f.send(stackPath, bookmark);
  assert.equal((await f.request(f.a, stackPath, stale)).status, 409);
  assert.match(await f.read(bank + "?topic=dsa&difficulty=basic&view=bookmarks"), /Trace a stack/);
  assert.match(await f.read(bank + "?topic=dsa&difficulty=intermediate"), /No questions match/);
  assert.match(await f.read(bank), /Total attempts · 0/);
  const first = await f.prepare(stackPath, "answer", { response: "63" });
  const [result, copy] = await Promise.all([f.send(stackPath, first), f.send(stackPath, first)]);
  assert.equal(copy, result);
  assert.match(await f.read(result), /Attempt 1 · Correct/);
  assert.equal((await f.request(f.a, stackPath, { ...first, response: "64" })).status, 409);
  assert.match(await f.read(bank + "?view=mistakes"), /No questions match/);
  const retry = await f.prepare(stackPath, "retry", { response: "46" });
  const wrong = await f.send(stackPath, retry);
  assert.match(await f.read(wrong), /Attempt 2 · Incorrect/);
  assert.match(await f.read(bank), /1 of 10 completed/);
  assert.match(await f.read(bank + "?view=mistakes"), /Needs revision/);
  assert.match(await f.read(bank + "?view=revision"), /2028-02-29 IST/);
  const answer = await f.prepare(stackPath, "retry", { response: "63" });
  const last = await f.send(stackPath, answer);
  assert.equal(await f.send(stackPath, answer), last);
  assert.equal(await f.send(stackPath, retry), wrong);
  assert.equal(await f.send(stackPath, first), result);
  assert.match(await f.read(stackPath), /Attempt 3 · Correct/);
  assert.match(await f.read(wrong), /Attempt 2 · Incorrect/);
  const index = await f.read(bank + "?view=mistakes");
  assert.match(index, /1 of 10 completed/);
  assert.match(index, /Distinct questions answered · 1 · Total attempts · 3/);
  assert.match(index, /Latest correct · Attempts 3 · Mistakes 1 · Bookmarked/);
  assert.match(await f.read(bank + "?view=revision"), /No questions match/);
  const history = f.store.history("student-a", "stack-1");
  assert.deepEqual(history.map(row => row.right), [1, 0, 1]);
  assert.equal(new Set(history.map(row => row.id)).size, 3);
  await f.send(stackPath, await f.prepare(stackPath, "unbookmark"));
  assert.match(await f.read(bank + "?view=bookmarks"), /No questions match/);
  assert.equal(f.store.list("student-a")[0].attempts, 3);
});

test("P27 live IST boundary, one editable review and unchanged P26 UTC progress and limits", async t => {
  const f = await placementFixture(t);
  const week = await f.send(study, studyForm(await f.read(study), "approve", javaWeek));
  const mark = studyForm(await f.read(week), "complete");
  assert.equal((await f.request(f.a, week, mark)).status, 303);
  const before = f.study.read("student-a");
  assert.equal(before.plan.completed.length, 1);
  await f.send(stackPath, await f.prepare(stackPath, "answer", { response: "46" }));
  assert.match(await f.read(bank + "?view=due"), /No questions match/);
  assert.match(await f.read(study), /Review on · 2028-02-29 IST/);
  f.advance(1 / 60);
  assert.match(await f.read(bank + "?view=due"), /Due today · 2028-02-29 IST/);
  assert.match(await f.read(study), /Today is 2028-02-28/);
  assert.match(await f.read(study), /Due today · 2028-02-29 IST/);
  assert.doesNotMatch(await f.read(study, f.b), /Trace a stack/);
  f.advance(1 / 60);
  await f.send(stackPath, await f.prepare(stackPath, "retry", { response: "1" }));
  assert.match(await f.read(study), /Review on · 2028-03-01 IST/);
  const schedule = await f.prepare(stackPath, "schedule", { due: "2028-03-02" });
  for (const due of ["2028-02-28", "2028-02-30", "2028-03-04T00:00Z", "2100-01-01"]) {
    assert.equal((await f.request(f.a, stackPath, { ...schedule, due })).status, 422);
  }
  await f.send(stackPath, schedule);
  await f.send(stackPath, schedule);
  const panel = await f.read(study);
  assert.equal(panel.match(/2028-03-02 IST/g).length, 1);
  assert.doesNotMatch(panel, /2028-03-01 IST/);
  await f.send(stackPath, await f.prepare(stackPath, "clear"));
  assert.match(await f.read(study), /No placement reviews scheduled/);
  assert.deepEqual(f.study.read("student-a"), before);
});

test("P27 question, attempt and session binding, bad inputs, expiry and disabled production", async t => {
  const f = await placementFixture(t);
  const first = await f.prepare(stackPath, "answer", { response: "63" });
  const other = bank + "/counts-1";
  for (const path of [bank + "?topic=fake", bank + "?topic=dsa&topic=sql", bank + "?difficulty=other",
      bank + "?view=constructor", stackPath + "?show=solution"]) {
    assert.equal((await f.request(f.a, path)).status, 400);
  }
  for (const edits of [{ owner: "student-b" }, { action: "grade" }, { correct: "1" }, { revision: "-1" }]) {
    assert.equal((await f.request(f.a, stackPath, { ...first, ...edits })).status, 400);
  }
  for (const response of ["", "-1", "1.5", "1 + 2", "1".repeat(9), "test"]) {
    assert.equal((await f.request(f.a, stackPath, { ...first, response })).status, 422);
  }
  assert.equal((await f.request(f.a, stackPath, { ...first, response: "1".repeat(1400) })).status, 413);
  assert.equal((await f.request(f.a, stackPath, first, "https://example.invalid")).status, 403);
  assert.equal((await f.request(f.a, other, first)).status, 409);
  assert.equal((await f.request(f.a, stackPath, { ...first, action: "retry" })).status, 409);
  assert.equal((await f.request(f.b, stackPath, first)).status, 409);
  assert.equal((await f.request(await f.login("student-a"), stackPath, first)).status, 409);
  assert.deepEqual(f.store.list("student-a"), []);
  const independent = await f.prepare(stackPath, "answer", { response: "0" });
  const race = await Promise.all([first, independent].map(form => f.request(f.a, stackPath, form)));
  assert.deepEqual(race.map(r => r.status).sort(), [303, 409]);
  const path = race.find(r => r.status === 303).headers.get("location");
  assert.equal((await f.request(f.a, path.replace(stackPath, other))).status, 404);
  const schedule = await f.prepare(stackPath, "schedule", { due: "2028-03-02" });
  assert.equal((await f.request(f.b, stackPath, schedule)).status, 409);
  await f.send(stackPath, await f.prepare(stackPath, "answer", { response: "63" }, f.b), f.b);
  assert.equal((await f.request(f.b, path)).status, 404);
  assert.match(await f.read(stackPath, f.b), /Attempt 1 · Correct/);
  f.expire();
  assert.equal((await f.request(f.a, path)).status, 303);
  assert.equal((await f.request(f.a, stackPath, schedule)).status, 401);
  assert.equal(f.store.history("student-a", "stack-1").length, 1);
  for (const [mode, flag] of [["production", "1"], ["test", "1"], ["development", "0"]]) {
    const off = await fixture(t, mode, flag);
    for (const url of [bank, path, stackPath]) assert.equal((await off.request(null, url)).status, 404);
    assert.equal((await off.request(null, stackPath, first)).status, 404);
  }
});

test("P27 bounded history reaches earlier attempts and retains overdue dates across sessions", async t => {
  const f = await placementFixture(t);
  const saved = [];
  for (let i = 0; i < 13; i++) {
    const body = await f.prepare(stackPath, i ? "retry" : "answer", { response: String(i) });
    saved.push(await f.send(stackPath, body));
  }
  f.advance(2 * 24 * 60);
  const again = await f.login("student-a");
  const latest = await f.read(stackPath, again);
  assert.equal(latest.match(/<li>/g).length, 11);
  assert.ok(!latest.includes(saved[0]) && latest.includes(saved[2]));
  const earlier = await f.read(saved[2], again);
  assert.equal(earlier.match(/<li>/g).length, 3);
  assert.ok(earlier.includes(saved[0]));
  const due = await f.read(bank + "?view=due", again);
  assert.match(due, /Overdue · 2028-02-29 IST/);
  assert.match(due, /0 of 10 completed/);
  assert.match(due, /Distinct questions answered · 1 · Total attempts · 13/);
  assert.equal((await f.request(await f.login("student-b"), saved[2])).status, 404);
});

const prep = bank + "/track";
const editPrep = prep + "/edit";
const pair = { order: "stack-1 counts-1", progression: "sequence", logic: "60", software: "0", data: "40", edition: "02" };
const queue = html => html.match(/<section id="reviews">([\s\S]+?)<\/section>/)[1];
const spare = html => html.match(/<section id="calendar">([\s\S]+?)<\/section>/)[1];

test("P33 authenticated track reuses P27 progress and one review across attempt retries, date changes and reload", async t => {
  const f = await placementFixture(t);
  const first = await f.read(prep);
  withheld(first);
  withheld(await f.read(editPrep));
  assert.match(first, /Illustrative track · Fictional employer/);
  assert.match(first, /Resume · Trace a stack/);
  assert.match(first, /No attempts yet/);
  assert.match(await f.read(bank), /Company prep track/);
  const mark = studyForm(first, "bookmark");
  await f.send(stackPath, mark);
  const selected = await f.read(prep + "?view=bookmarks");
  withheld(selected);
  assert.equal(selected.match(/<article>/g).length, 1);
  assert.match(selected, /Remove bookmark · Trace a stack/);
  const answer = await f.prepare(stackPath, "answer", { response: "46" });
  const [a, b] = await Promise.all([f.send(stackPath, answer), f.send(stackPath, answer)]);
  assert.equal(a, b);
  for (let i = 0; i < 2; i++) {
    const html = await f.read(prep);
    withheld(html);
    assert.equal(queue(html).match(/Review · Trace a stack/g).length, 1);
    assert.match(queue(html), /1 missed in 1 attempt\./);
    assert.match(queue(html), /Draw the stack after each operation/);
    assert.match(queue(html), /Review on · 2028-02-29 IST/);
    assert.match(html, /Resume · Order the crates/);
  }
  f.advance(1 / 60);
  assert.match(queue(await f.read(prep)), /Due today · 2028-02-29 IST/);
  assert.match(await f.read(prep), /Resume · Trace a stack/);
  const schedule = await f.prepare(stackPath, "schedule", { due: "2028-03-01" });
  await f.send(stackPath, schedule);
  await f.send(stackPath, schedule);
  const revised = queue(await f.read(prep));
  assert.equal(revised.match(/2028-03-01 IST/g).length, 1);
  assert.doesNotMatch(revised, /Due today/);
  assert.equal(f.store.list("student-a").length, 1);
  await f.send(stackPath, await f.prepare(stackPath, "retry", { response: "63" }));
  await f.send(stackPath, await f.prepare(stackPath, "retry", { response: "63" }));
  const view = await f.read(prep);
  assert.match(view, /1 of 6 completed/);
  assert.match(view, /Weighted completion · 20.0%/);
  assert.match(view, /1 missed in 3 attempts/);
  assert.doesNotMatch(view, /Draw the stack after each operation/);
  assert.match(queue(view), /No active reviews/);
  assert.equal((await f.read(prep + "?difficulty=intermediate")).match(/<article>/g).length, 3);
  assert.equal((await f.read(prep + "?view=ready")).match(/<article>/g).length, 2);
  assert.match(await f.read(prep + "?difficulty=intermediate&view=ready"), /No exercises match/);
});

test("P33 prior owner attempts, retired misses and reactivation retain evidence and the source on a smaller track", async t => {
  const f = await placementFixture(t);
  const counts = bank + "/counts-1";
  const miss = await f.send(stackPath, await f.prepare(stackPath, "answer", { response: "0" }));
  await f.send(counts, await f.prepare(counts, "answer", { response: "7" }));
  await f.send(bank + "/kit-1", await f.prepare(bank + "/kit-1", "answer", { response: "695" }));
  const v1 = await f.prepare(editPrep, "edit", pair);
  const update = async body => {
    const result = await f.request(f.a, editPrep, body);
    assert.equal(result.status, 303);
    assert.equal(result.headers.get("location"), prep);
    return f.read(prep);
  };
  const partial = await update(v1);
  assert.match(partial, /1 of 2 completed/);
  assert.match(partial, /Weighted completion · 40.0%/);
  assert.match(partial, /Local edition 02 · Revision 1/);
  assert.match(partial, /One exercise at a time/);
  assert.match(queue(partial), /Revision queue \(1\)/);
  const only = await f.prepare(editPrep, "edit", { ...pair, order: "counts-1", edition: "03", logic: "0", data: "100" });
  const done = await update(only);
  assert.match(done, /Current track complete/);
  assert.match(done, /1 of 1 completed/);
  assert.match(done, /Weighted completion · 100.0%/);
  assert.match(done, /Illustrative track · Fictional employer/);
  assert.match(done, /Original P27 exercise.*SC-P27-1/);
  assert.match(done, /Local edition 03 · Revision 2/);
  assert.match(done, /Retired from this track[\s\S]*Trace a stack · 1 attempt/);
  assert.match(queue(done), /No active reviews/);
  assert.match(await f.read(miss), /Attempt 1 · Incorrect/);
  assert.match(await f.read(bank + "?view=revision"), /Trace a stack/);
  assert.match(await update(v1), /Local edition 03 · Revision 2/);
  const restored = await update(await f.prepare(editPrep, "edit", pair));
  assert.match(restored, /1 of 2 completed/);
  assert.match(queue(restored), /Revision queue \(1\)/);
  assert.equal(f.store.history("student-a", "stack-1").length, 1);
});

test("P33 projection keeps marked and scheduled P26 estimates, one IST review and recalculates after pause", async t => {
  const f = await placementFixture(t);
  const settings = { ...javaWeek, skill_sql: "unknown", skill_junit: "unknown", day0: "65" };
  const week = await f.send(study, studyForm(await f.read(study), "approve", settings));
  const complete = studyForm(await f.read(week), "complete");
  const res = await f.request(f.a, week, complete);
  assert.equal(res.status, 303);
  const current = res.headers.get("location");
  const before = f.study.read("student-a");
  assert.match(spare(await f.read(prep)), /20 marked · 25 on plan · 0 practice · 20 suggested/);
  const answer = await f.prepare(stackPath, "answer", { response: "1" });
  await f.send(stackPath, answer);
  await f.send(stackPath, answer);
  f.advance(1 / 60);
  const today = spare(await f.read(prep));
  assert.match(today, /20 marked · 25 on plan · 10 practice · 10 suggested/);
  assert.equal(today.match(/Trace a stack/g).length, 1);
  assert.match(today, /Trace a stack<\/a>\s*· Review · 10 min/);
  assert.equal((await f.read(study)).match(/Trace a stack/g).length, 1);
  assert.deepEqual(f.study.read("student-a"), before);
  const pause = studyForm(await f.read(current), "approve", { ...settings, ...timeLimits(0) });
  assert.equal((await f.request(f.a, current, pause)).status, 303);
  const paused = await f.read(prep);
  assert.match(spare(paused), /Waiting for time/);
  assert.doesNotMatch(spare(paused), /[1-9]\d* suggested/);
  assert.match(queue(paused), /Revision queue \(1\)/);
  assert.deepEqual(f.study.read("student-a").plan.completed, before.plan.completed);
});

test("P33 strict owner forms, stale and replay checks, origin, hidden answers, expiry and disabled modes", async t => {
  const f = await placementFixture(t);
  const initial = await f.read(editPrep);
  const body = studyForm(initial, "edit", pair);
  for (const invalid of [{ order: "stack-1 stack-1" }, { order: "counts-1 stack-1" }, { order: "<b>text</b>" },
      { source: "external" }, { data: "0" }, { progression: "custom" }, { edition: "4" }]) {
    const response = await f.request(f.a, editPrep, { ...body, ...invalid });
    assert.equal(response.status, 422);
    const html = await response.text();
    withheld(html);
    assert.match(html, /role="alert"/);
    assert.doesNotMatch(html, /<b>text/);
  }
  assert.equal(f.study.prep.read("student-a").revision, 0);
  for (const path of [prep + "?owner=student-b", prep + "?difficulty=other", prep + "?view=constructor",
    prep + "?difficulty=basic&difficulty=basic", editPrep + "?revision=1"]) {
    assert.equal((await f.request(f.a, path)).status, 400);
  }
  assert.equal((await f.request(f.a, editPrep, { ...body, owner: "student-b" })).status, 400);
  assert.equal((await f.request(f.a, editPrep, { ...body, order: "x".repeat(2100) })).status, 413);
  assert.equal((await f.request(f.a, editPrep, body, "https://example.invalid")).status, 403);
  assert.equal((await f.request(null, prep)).headers.get("location"), "/sign-in?returnTo=%2Fplacement%2Ftrack");
  assert.equal((await f.request(null, editPrep, body)).status, 401);
  assert.equal((await f.request(f.b, editPrep, body)).status, 409);
  assert.equal((await f.request(await f.login("student-a"), editPrep, body)).status, 409);
  const stale = await f.prepare(editPrep, "edit", pair);
  const results = await Promise.all([body, body].map(data => f.request(f.a, editPrep, data)));
  assert.deepEqual(results.map(r => r.status), [303, 303]);
  assert.equal((await f.request(f.a, editPrep, stale)).status, 409);
  assert.equal((await f.request(f.a, editPrep, { ...body, edition: "03" })).status, 409);
  assert.equal(f.study.prep.read("student-a").revision, 1);
  const mark = studyForm(await f.read(prep), "bookmark");
  assert.equal((await f.request(f.b, stackPath, mark)).status, 409);
  const attempt = await f.send(stackPath, await f.prepare(stackPath, "answer", { response: "63" }));
  assert.match(await f.read(prep), /1 of 2 completed/);
  assert.equal((await f.request(f.b, attempt)).status, 404);
  const other = await f.read(prep, f.b);
  withheld(other);
  assert.match(other, /0 of 6 completed/);
  assert.match(other, /Revision 0/);
  assert.equal(f.study.prep.read("student-b").revision, 0);
  f.expire();
  assert.equal((await f.request(f.a, prep)).status, 303);
  assert.equal((await f.request(f.a, editPrep, body)).status, 401);
  for (const [env, flag] of [["production", "1"], ["test", "1"], ["development", "0"]]) {
    const off = await fixture(t, env, flag);
    assert.equal((await off.request(null, prep)).status, 404);
    assert.equal((await off.request(null, editPrep, body)).status, 404);
  }
});
