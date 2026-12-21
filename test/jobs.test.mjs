import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { localJobs } from "../src/job-store.ts";
import { createApp } from "../src/server.ts";

const sample = {
  title: "Java trainee", employer: "Example Studio", description: "Build a library search tool.",
  location: "Hyderabad", requiredSkills: "Java, SQL", preferredSkills: "JUnit",
  graduation: "B.Tech, 2027 graduates", salary: "600000.00", currency: "INR", period: "Annual",
  deadline: "2027-02-28",
};

async function fixture(t, mode = "development") {
  const directory = mkdtempSync(join(tmpdir(), "scholarcamp-import-"));
  let now = Date.parse("2026-08-15T09:00:00Z");
  const app = createApp({ NODE_ENV: mode, SCHOLARCAMP_DEMO_ACCOUNTS: "1",
    SCHOLARCAMP_DEMO_DATA_DIR: directory }, () => now);
  const server = createServer(app).listen(0, "127.0.0.1");
  t.after(async () => {
    await server[Symbol.asyncDispose]();
    rmSync(directory, { recursive: true, force: true });
  });
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  const request = (cookie, path = "/jobs", body, source = origin, method = body ? "POST" : "GET") =>
    fetch(origin + path, {
      method, redirect: "manual", body: body && new URLSearchParams(body),
      headers: { connection: "close", ...cookie && { cookie }, ...body && source && { origin: source } },
    });
  async function login(account = "student-a") {
    const res = await request(null, "/sign-in", { account, returnTo: "/jobs" });
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), "/jobs");
    return res.headers.get("set-cookie").split(";")[0];
  }
  async function submit(cookie, input) {
    const res = await request(cookie, "/jobs", input);
    assert.equal(res.status, 303);
    const path = res.headers.get("location");
    assert.match(path, /^\/jobs\/[a-f0-9-]{36}\?result=(imported|duplicate)$/);
    const detail = await request(cookie, path);
    assert.equal(detail.status, 200);
    assert.equal(detail.headers.get("cache-control"), "no-store");
    assert.equal(detail.headers.get("referrer-policy"), "same-origin");
    return { path, id: path.split("?")[0].split("/")[2], html: await detail.text() };
  }
  return { directory, login, request, submit, store: localJobs(directory), advance: minutes => { now += minutes * 60000; } };
}

test("P08 tracked URL variants preserve both original submissions, first import and verification state", async t => {
  const { login, submit, store, advance, directory } = await fixture(t);
  const a = await login();
  const original = {
    ...sample, title: " Java   trainee  ", description: "Build   a library\r\n search tool. ",
    sourceUrl: " HTTPS://JOBS.EXAMPLE.INVALID:443/jobs/42?utm_source=campus&team=IT&ref=42#role ",
  };
  const first = await submit(a, original);
  assert.match(first.html, /Manual · Unverified/);
  assert.match(first.html, /Last verified · Never/);
  advance(3);
  const other = { ...sample, sourceUrl: "https://jobs.example.invalid/jobs/42?team=IT&ref=42&utm_campaign=week&gclid=sample#role" };
  const second = await submit(a, other);
  assert.equal(second.id, first.id);
  assert.match(second.html, /Already imported. Matched by posting URL/);
  assert.match(second.html, /utm_source=campus/);
  assert.match(second.html, /utm_campaign=week/);
  assert.doesNotMatch(second.html, /href="https?:/);
  await submit(a, other);
  assert.equal(store.list("student-a").length, 1);
  const record = localJobs(directory).read("student-a", first.id);
  assert.equal(record.listing.title, "Java trainee");
  assert.equal(record.listing.description, "Build a library\nsearch tool.");
  assert.equal(record.listing.sourceUrl, "https://jobs.example.invalid/jobs/42?team=IT&ref=42#role");
  assert.equal(record.listing.salary, "600000.00");
  assert.equal(record.source, "manual");
  assert.equal(record.verification, "unverified");
  assert.equal(record.lastVerifiedAt, null);
  assert.equal(record.importedAt, "2026-08-15T09:00:00.000Z");
  assert.equal(record.evidence.length, 2);
  assert.equal(record.evidence[0].raw.sourceUrl, original.sourceUrl);
  assert.equal(record.evidence[0].raw.description, original.description);
  assert.equal(record.evidence[1].raw.sourceUrl, other.sourceUrl);
  assert.equal(record.evidence[1].submittedAt, "2026-08-15T09:03:00.000Z");
  assert.equal(statSync(join(directory, "jobs")).mode & 0o777, 0o700);
  assert.equal(statSync(join(directory, "jobs", "imports.sqlite")).mode & 0o777, 0o600);
});

test("P08 posting IDs are scoped to origin, employer and role even when links are reused", async t => {
  const { login, submit, store } = await fixture(t);
  const a = await login();
  const job = { ...sample, postingId: "ENG-42", sourceUrl: "https://example.invalid/jobs/42" };
  const first = await submit(a, job);
  const alias = await submit(a, { ...job, sourceUrl: "https://example.invalid/careers/trainee" });
  assert.equal(alias.id, first.id);
  assert.match(alias.html, /Matched by posting ID/);
  const roles = [
    { ...job, title: "Design trainee" },
    { ...job, employer: "Example Workshop" },
    { ...job, sourceUrl: "https://other.invalid/jobs/42" },
    { ...job, postingId: "ENG-43" },
  ];
  for (const role of roles) {
    const separate = await submit(a, role);
    assert.notEqual(separate.id, first.id);
    if (role.postingId === "ENG-43") {
      assert.match(separate.html, /Possible matches/);
      assert.ok(separate.html.includes("/jobs/" + first.id));
      assert.match(separate.html, /Java trainee · Example Studio · ENG-42/);
      assert.equal((await submit(a, role)).id, separate.id);
      assert.equal(store.read("student-a", separate.id).evidence.length, 1);
    }
  }
  assert.equal(store.list("student-a").length, 5);
});

test("P08 unknown URL parameters and route fragments keep separate postings available for review", async t => {
  const { login, submit, store } = await fixture(t);
  const a = await login();
  const base = "https://example.invalid/jobs/57?";
  const variants = ["utm_custom=1&ref=42#north", "utm_custom=2&ref=42#north",
    "utm_custom=1&ref=43#north", "utm_custom=1&ref=42#south"];
  for (const suffix of variants) {
    const { id } = await submit(a, { ...sample, sourceUrl: base + suffix });
    assert.equal(store.read("student-a", id).listing.sourceUrl, base + suffix);
  }
  assert.equal(store.list("student-a").length, variants.length);
});

test("P08 exact pasted content deduplicates without a URL, uncertain matches remain separate", async t => {
  const { login, submit, store } = await fixture(t);
  const a = await login();
  const first = await submit(a, sample);
  assert.match(first.html, /No source URL provided/);
  const copy = await submit(a, { ...sample, description: "  Build  a library\nsearch tool. " });
  assert.equal(copy.id, first.id);
  assert.match(copy.html, /Already imported. Matched by exact content/);
  const different = await submit(a, { ...sample, description: "Build a library lending tool." });
  assert.notEqual(different.id, first.id);
  assert.match(different.html, /Possible matches/);
  assert.ok(different.html.includes("/jobs/" + first.id));
  const generic = { ...sample, sourceUrl: "https://example.invalid/careers?utm_medium=student" };
  const one = await submit(a, generic);
  const two = await submit(a, { ...generic, location: "Mumbai" });
  assert.notEqual(one.id, two.id);
  const team = { ...sample, sourceUrl: "https://example.invalid/teams/platform" };
  const third = await submit(a, team);
  const fourth = await submit(a, { ...team, description: "Build a different library tool." });
  assert.notEqual(third.id, fourth.id);
  assert.equal(store.list("student-a").length, 6);
});

test("P08 unsafe URLs, markup, invalid dates and incomplete pay fail without records or navigation", async t => {
  const { login, request, submit, store } = await fixture(t);
  const a = await login();
  const userinfo = new URL("https://example.invalid/jobs");
  userinfo.username = "guest";
  for (const fields of [
    { sourceUrl: "ftp://example.invalid/opening" }, { sourceUrl: "mailto:example" },
    { sourceUrl: "//example.invalid/jobs/3" }, { sourceUrl: userinfo.href },
    { sourceUrl: "https://@example.invalid/" }, { description: "<b>Java</b>" },
    { title: "<em>Role</em>" }, { employer: " " }, { description: "x".repeat(16001) },
    { deadline: "2026-02-29" }, { salary: "-2" }, { salary: "" }, { period: "" }, { currency: "OTHER" },
  ]) {
    const res = await request(a, "/jobs", { ...sample, ...fields });
    assert.equal(res.status, 422);
    const html = await res.text();
    assert.match(html, /role="alert"/);
    assert.match(html, /aria-invalid="true"/);
    assert.doesNotMatch(html, /<b>Java|<em>Role|guest@|href="(?:ftp|mailto|https?):/);
  }
  assert.equal((await request(a, "/jobs", { ...sample, description: "s".repeat(230000) })).status, 413);
  assert.deepEqual(store.list("student-a"), []);
  const accepted = await submit(a, { ...sample, description: 'CGPA >= 7 & Java "basics"', salary: "0" });
  assert.match(accepted.html, /CGPA &gt;= 7 &amp; Java &quot;basics&quot;/);
  assert.equal(store.read("student-a", accepted.id).listing.salary, "0");
});

test("P08 owners cannot discover copied IDs, supply an owner or bypass session and origin checks", async t => {
  const { login, request, submit, store, advance } = await fixture(t);
  const a = await login();
  const b = await login("student-b");
  const first = await submit(a, sample);
  const before = store.read("student-a", first.id);
  for (const method of ["GET", "HEAD"]) {
    const denied = await request(b, "/jobs/" + first.id, undefined, undefined, method);
    assert.equal(denied.status, 404);
    assert.equal(denied.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(await denied.text(), /Java trainee/);
  }
  assert.equal((await request(b, first.path)).status, 404);
  assert.equal((await request(b, "/jobs/" + first.id + "?owner=student-a")).status, 404);
  assert.equal((await request(b, "/jobs/" + first.id, sample)).status, 404);
  assert.equal(store.read("student-b", first.id), undefined);
  assert.doesNotMatch(await (await request(b)).text(), /Java trainee/);
  assert.equal((await request(b, "/jobs", { ...sample, owner: "student-a" })).status, 400);
  assert.equal((await request(b, "/jobs", { ...sample, verification: "verified" })).status, 400);
  assert.equal((await request(b, "/jobs", sample, "https://example.invalid")).status, 403);
  assert.equal((await request(b, "/jobs", sample, null)).status, 403);
  assert.equal((await request(null, "/jobs", sample)).status, 401);
  assert.equal((await request(null)).headers.get("location"), "/sign-in?returnTo=%2Fjobs");
  assert.deepEqual(store.list("student-b"), []);
  const second = await submit(b, sample);
  assert.notEqual(first.id, second.id);
  assert.doesNotMatch(second.html, /Already imported|Possible matches/);
  assert.equal((await request(a, second.path)).status, 404);
  advance(31);
  assert.equal((await request(a, first.path)).status, 303);
  assert.equal((await request(b, "/jobs", sample)).status, 401);
  assert.deepEqual(store.read("student-a", first.id), before);
});

test("P08 concurrent imports create one job and failed evidence writes roll back", async t => {
  const { login, request, submit, store, directory } = await fixture(t);
  const a = await login();
  const values = await Promise.all([submit(a, sample), submit(a, sample)]);
  assert.equal(values[0].id, values[1].id);
  const snapshot = store.read("student-a", values[0].id);
  assert.equal(snapshot.evidence.length, 1);
  const db = new DatabaseSync(join(directory, "jobs", "imports.sqlite"));
  try {
    db.exec("CREATE TRIGGER fail BEFORE INSERT ON evidence BEGIN SELECT RAISE(ABORT, 'synthetic error'); END");
    const failed = await request(a, "/jobs", { ...sample, title: "Different role" });
    assert.equal(failed.status, 503);
    assert.doesNotMatch(await failed.text(), /synthetic error|Different role/);
  } finally {
    db.close();
  }
  assert.equal(store.list("student-a").length, 1);
  assert.deepEqual(store.read("student-a", values[0].id), snapshot);
});

test("P08 production keeps manual import and detail routes disabled", async t => {
  const { request, directory } = await fixture(t, "production");
  assert.equal((await request(null)).status, 404);
  assert.equal((await request(null, "/jobs", sample)).status, 404);
  assert.equal((await request(null, "/jobs/unknown")).status, 404);
  assert.deepEqual(readdirSync(directory), []);
});
