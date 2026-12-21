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

async function fixture(t, mode = "development") {
  const directory = mkdtempSync(join(tmpdir(), "scholarcamp-profile-"));
  let now = Date.now();
  const app = createApp({
    NODE_ENV: mode, SCHOLARCAMP_DEMO_ACCOUNTS: "1", SCHOLARCAMP_DEMO_DATA_DIR: directory,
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
