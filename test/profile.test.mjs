import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../src/server.ts";
import { localProfiles } from "../src/profile-store.ts";

const student = {
  degree: "B.Tech", branch: "Computer Science", college: "Example College", year: "2027",
  gradeType: "CGPA", grade: "8.40", scale: "10", advanced: "Java", intermediate: "SQL",
  projects: "Library inventory", noExperience: "yes", roles: "Java developer",
  cities: "Hyderabad", mode: "Hybrid", availability: "July 2027",
};

async function fixture(t, mode = "development", flag = "1") {
  const directory = mkdtempSync(join(tmpdir(), "scholarcamp-profile-"));
  let now = Date.now();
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
  return { request, login, save, store: localProfiles(directory), expire: () => { now += 31 * 60 * 1000; } };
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
