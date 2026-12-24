import { assertPrivate, changeAccess } from "../helpers/access.mjs";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { localJobs } from "../../src/modules/jobs/job-store.ts";
import { localVersions } from "../../src/modules/resumes/version-store.ts";
import { localResumes } from "../../src/modules/resumes/resume-store.ts";
import { localProfiles } from "../../src/modules/profile/profile-store.ts";
import { fromConfirmed } from "../../src/modules/resumes/draft.ts";
import { facts } from "../../src/modules/profile/profile.ts";
import { createApp } from "../../src/app/server.ts";
import { csvCell, exportCsv, trackerEntries, clear } from "../../src/modules/applications/tracker.ts";
import { followUp, interviewUTC } from "../../src/modules/applications/attempt-notes.ts";
import { permitted } from "../../src/modules/application-practice/preview.ts";

const sample = {
  title: "Java trainee", employer: "Example Studio", description: "Build a library search tool.",
  location: "Hyderabad", requiredSkills: "Java, SQL", preferredSkills: "JUnit",
  graduation: "B.Tech, 2027 graduates", salary: "600000.00", currency: "INR", period: "Annual",
  deadline: "2027-02-28",
};

async function fixture(t, mode = "development", demo = "1") {
  const directory = mkdtempSync(join(tmpdir(), "scholarcamp-import-"));
  let now = Date.parse("2026-08-15T09:00:00Z");
  const app = createApp({ NODE_ENV: mode, SCHOLARCAMP_DEMO_ACCOUNTS: demo,
    SCHOLARCAMP_DEMO_DATA_DIR: directory }, () => now);
  const server = createServer(app).listen(0, "127.0.0.1");
  const connections = [];
  t.after(async () => {
    for (const db of connections) db.close();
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
  return { directory, connections, login, request, submit, store: localJobs(directory), advance: minutes => { now += minutes * 60000; } };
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
  assertPrivate(join(directory, "jobs"), 0o700);
  assertPrivate(join(directory, "jobs", "imports.sqlite"), 0o600);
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

const discover = "/jobs/discover";
const campus = "technology=Java&fresher=Yes&gradYear=2027";

async function readPage(request, cookie, path) {
  const response = await request(cookie, path);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.equal(response.headers.get("referrer-policy"), "same-origin");
  const html = await response.text();
  assert.doesNotMatch(html, /(?:href|src|action)="https?:/i);
  return html;
}

test("P09 combines criteria, keeps filters in detail links and separates Java from JavaScript", async t => {
  const { login, request } = await fixture(t);
  const a = await login();
  const results = q => readPage(request, a, discover + "?" + q);
  const query = campus + "&location=Hyderabad";
  const local = await results(query);
  assert.match(local, /1 opportunity</);
  assert.match(local, /Java graduate engineer/);
  assert.match(local, /Synthetic example/);
  assert.match(local, /Posted · 2 days ago/);
  assert.match(local, /600000 INR · Annual/);
  assert.doesNotMatch(local, /Web development intern|Java platform trainee/);
  const encoded = query.replaceAll("&", "&amp;");
  assert.ok(local.includes(discover + "/demo-01?" + encoded));
  const detail = await readPage(request, a, discover + "/demo-01?" + query);
  assert.ok(detail.includes(discover + "?" + encoded + "#results"));
  assert.match(detail, /integration tests with a mentor/);
  assert.match(detail, /https:\/\/example.invalid\/openings\/01/);
  const expanded = await results(campus);
  assert.match(expanded, /2 opportunities</);
  assert.match(expanded, /Java platform trainee/);
  assert.match(expanded, /Pay<\/dt><dd>Unknown/);
  assert.match(await results(query + "&keyword=catalogue&company=RIVER&workMode=Hybrid&internship=No" +
    "&experience=0&age=7&salary=600000&currency=INR&period=Annual"), /1 opportunity</);
  for (const term of ["workMode=Remote", "age=1", "internship=Yes", "company=Orchard", "keyword=inventory"]) {
    assert.match(await results(query + "&" + term), /No jobs match/);
  }
  assert.match(await results(campus + "&workMode=Remote"), /Java platform trainee/);
  assert.match(await results("technology=JavaScript&internship=Yes&age=1"), /Web development intern/);
  assert.match(await results("company=Riverbend&experience=0"), /1 opportunity</);
  assert.match(await results("company=Riverbend&experience=2"), /2 opportunities</);
});

test("P09 strict salary compares like units and preserves explicit zero and unknowns", async t => {
  const { login, request, submit } = await fixture(t);
  const a = await login();
  const listing = { ...sample, employer: "Unit Studio", title: "Unpaid example", salary: "0" };
  await submit(a, listing);
  await submit(a, { ...listing, title: "Unstated pay", salary: "", currency: "", period: "" });
  await submit(a, { ...listing, title: "Monthly pay", salary: "999999", period: "Monthly" });
  await submit(a, { ...listing, title: "Different currency", salary: "999999", currency: "USD" });
  const results = q => readPage(request, a, discover + "?company=Unit" + q);
  const all = await results("");
  assert.match(all, /4 opportunities</);
  assert.match(all, /Pay<\/dt><dd>Unknown/);
  assert.match(all, /0 INR · Annual/);
  const strict = await results("&salary=0&currency=INR&period=Annual");
  assert.match(strict, /1 opportunity</);
  assert.match(strict, /Unpaid example/);
  assert.doesNotMatch(strict, /Unstated pay|Monthly pay|Different currency/);
  for (const term of ["salary=0.01&currency=INR&period=Annual", "experience=0", "workMode=Hybrid",
    "gradYear=2027", "internship=No", "fresher=Yes", "age=90"]) {
    assert.match(await results("&" + term), /No jobs match/);
  }
});

test("P09 manual listings retain source evidence and P08 imports work without new fields", async t => {
  const { login, request, submit, store, directory } = await fixture(t);
  const a = await login();
  const facts = { ...sample, title: "Java & SQL", employer: "Example & Co", workMode: "Remote", gradYear: "2027",
    fresher: "Yes", internship: "No", experience: "0", postedOn: "2026-08-09",
    sourceUrl: "https://example.invalid/jobs/12?utm_source=sample&team=one" };
  const first = await submit(a, facts);
  const html = await readPage(request, a, discover + "?" + campus + "&workMode=Remote&age=7&experience=0");
  assert.match(html, /1 opportunity</);
  assert.match(html, /Manual · Unverified/);
  assert.match(html, /Java &amp; SQL/);
  assert.match(html, /utm_source=sample&amp;team=one/);
  assert.match(html, /Posted · 6 days ago/);
  const detail = await readPage(request, a, discover + "/" + first.id);
  assert.match(detail, /Normalized URL<\/dt><dd>https:\/\/example.invalid\/jobs\/12\?team=one/);
  assert.match(detail, /utm_source=sample&amp;team=one/);
  assert.match(detail, /Minimum experience<\/dt><dd>0 years/);
  const old = await submit(a, sample);
  const file = join(directory, "jobs", "imports.sqlite");
  const db = new DatabaseSync(file);
  try {
    // Simulate P08 JSON and the original 13-key fingerprint in this temporary database.
    const original = { title: sample.title, employer: sample.employer, description: sample.description,
      location: sample.location, sourceUrl: "", postingId: "", requiredSkills: sample.requiredSkills,
      preferredSkills: sample.preferredSkills, graduation: sample.graduation, salary: sample.salary,
      currency: sample.currency, period: sample.period, deadline: sample.deadline };
    const { digest } = await import("../../src/modules/jobs/job.ts");
    db.prepare("UPDATE jobs SET listing=?, match_key=? WHERE id=?")
      .run(JSON.stringify(original), digest(["content", Object.values(original)]), old.id);
    db.prepare("UPDATE evidence SET raw=?, fingerprint=? WHERE job_id=?")
      .run(JSON.stringify(original), digest(original), old.id);
  } finally {
    db.close();
  }
  const legacy = await readPage(request, a, discover + "/" + old.id);
  assert.match(legacy, /Work mode unknown/);
  assert.match(legacy, /Posted · Unknown/);
  assert.match(legacy, /Eligible year<\/dt><dd>Unknown/);
  assert.match(legacy, /B.Tech, 2027 graduates/);
  assert.equal((await submit(a, sample)).id, old.id);
  assert.equal(store.read("student-a", old.id).evidence.length, 1);
  for (const invalid of [{ experience: "-1" }, { gradYear: "27" }, { workMode: "Mixed" },
    { fresher: "unknown" }, { internship: "Y" }, { postedOn: "2026-08-16" }, { deadline: "2026-08-01" }]) {
    assert.equal((await request(a, "/jobs", { ...facts, ...invalid })).status, 422);
  }
  assert.equal(store.list("student-a").length, 2);
});

test("P09 saves and unsaves are idempotent, durable and private for manual and shared examples", async t => {
  const { login, request, submit, store, directory, advance } = await fixture(t);
  const a = await login();
  const b = await login("student-b");
  const { id } = await submit(a, { ...sample, title: "Private role A" });
  const path = discover + "/" + id;
  const post = path + "/saved";
  const before = store.read("student-a", id);
  for (const method of ["GET", "HEAD"]) {
    assert.equal((await request(b, path, undefined, undefined, method)).status, 404);
  }
  for (const action of ["save", "unsave"]) {
    assert.equal((await request(b, post, { action })).status, 404);
  }
  assert.doesNotMatch(await readPage(request, b, discover), /Private role A/);
  const one = await request(a, post + "?" + campus, { action: "save", back: "results" });
  assert.equal(one.status, 303);
  assert.equal(one.headers.get("location"), discover + "?" + campus + "#results");
  const saved = store.opportunity("student-a", id).savedAt;
  assert.equal(saved, "2026-08-15T09:00:00.000Z");
  advance(3);
  assert.equal((await request(a, post, { action: "save" })).status, 303);
  assert.equal((await request(b, post, { action: "unsave" })).status, 404);
  const reopened = localJobs(directory);
  assert.equal(reopened.opportunity("student-a", id).savedAt, saved);
  assert.equal(reopened.opportunity("student-b", id), undefined);
  const history = discover + "?view=saved";
  assert.match(await readPage(request, a, history), /1 opportunity</);
  assert.match(await readPage(request, a, history), /Unsave job/);
  assert.match(await readPage(request, b, history), /No saved jobs match/);
  const shared = discover + "/demo-01/saved";
  assert.equal((await request(a, shared, { action: "save" })).status, 303);
  assert.match(await readPage(request, b, discover + "/demo-01"), />\s*Save job</);
  assert.equal((await request(b, shared, { action: "save" })).status, 303);
  assert.equal((await request(b, shared, { action: "unsave" })).status, 303);
  assert.match(await readPage(request, a, history), /2 opportunities</);
  assert.match(await readPage(request, b, history), /No saved jobs match/);
  for (let i = 0; i < 2; i++) assert.equal((await request(a, post, { action: "unsave" })).status, 303);
  assert.equal(reopened.opportunity("student-a", id).savedAt, null);
  assert.deepEqual(store.read("student-a", id), before);
  assert.doesNotMatch(await readPage(request, a, history), /Private role A/);
});

test("P09 a deadline is inclusive in UTC and expired saved jobs remain in history", async t => {
  const { login, request, submit, advance } = await fixture(t);
  const a = await login();
  const { id } = await submit(a, { ...sample, title: "Closing today", deadline: "2026-08-15" });
  const detail = discover + "/" + id;
  assert.match(await readPage(request, a, discover), /Closing today/);
  assert.equal((await request(a, detail + "/saved", { action: "save" })).status, 303);
  advance(24 * 60);
  const fresh = await login();
  const active = await readPage(request, fresh, discover);
  assert.doesNotMatch(active, /Closing today|Archived testing trainee/);
  assert.match(active, /Deadline · Unknown/);
  for (const url of [discover + "?view=saved", discover + "?view=all&company=Example", detail]) {
    const html = await readPage(request, fresh, url);
    assert.match(html, /Closing today/);
    assert.match(html, /Expired · 2026-08-15/);
    assert.match(html, /Unsave job/);
  }
});

test("P09 bounds pages and filter input, escapes values and handles unavailable storage", async t => {
  const { login, request, directory } = await fixture(t);
  const a = await login();
  const first = await readPage(request, a, discover);
  assert.equal(first.match(/<article /g).length, 5);
  assert.match(first, /Page 1 of 2/);
  assert.match(first, /Next page/);
  const last = await readPage(request, a, discover + "?page=2");
  assert.equal(last.match(/<article /g).length, 1);
  assert.match(last, /Previous page/);
  assert.match(await readPage(request, a, discover + "?page=3"), /This page has no more jobs/);
  const html = await readPage(request, a, discover + "?keyword=%3Cb%3E");
  assert.match(html, /&lt;b&gt;/);
  assert.doesNotMatch(html, /<b>/);
  for (const bad of ["page=-1", "page=1000000", "keyword=" + "a".repeat(101), "company=a&company=b",
    "salary=-1", "salary=55", "view=bad", "owner=student-b", "age=0", "gradYear=27", "experience=-1"]) {
    assert.equal((await request(a, discover + "?" + bad)).status, 422);
  }
  const folder = join(directory, "jobs");
  changeAccess(folder, 0o755);
  try {
    for (const res of [await request(a, discover + "?technology=Java"),
      await request(a, discover + "/demo-01/saved", { action: "save" })]) {
      assert.equal(res.status, 503);
      const message = await res.text();
      assert.match(message, /Retry results/);
      assert.doesNotMatch(message, /sqlite|Private directory/);
    }
  } finally {
    changeAccess(folder, 0o700);
  }
  assert.match(await readPage(request, a, discover + "?view=saved"), /No saved jobs match/);
});

test("P09 writes require a same-origin session and explicit actions, with no production access", async t => {
  const { login, request, advance } = await fixture(t);
  const path = discover + "/demo-01/saved";
  const save = { action: "save" };
  const a = await login();
  assert.equal((await request(null, discover)).headers.get("location"), "/sign-in?returnTo=%2Fjobs%2Fdiscover");
  assert.equal((await request(null, path, save)).status, 401);
  assert.equal((await request(a, path)).status, 404);
  assert.equal((await request(a, path, save, null)).status, 403);
  assert.equal((await request(a, path, save, "https://example.invalid")).status, 403);
  for (const input of [{ action: "toggle" }, { ...save, owner: "student-b" }, { ...save, back: "//example.invalid" }]) {
    assert.equal((await request(a, path, input)).status, 400);
  }
  advance(31);
  assert.equal((await request(a, path, save)).status, 401);
  assert.equal((await request(a, discover)).status, 303);
  assert.match(await readPage(request, await login(), discover + "?view=saved"), /No saved jobs match/);
  const prod = await fixture(t, "production");
  for (const url of [discover, discover + "/demo-01", discover + "/status.js"]) {
    assert.equal((await prod.request(null, url)).status, 404);
  }
  assert.equal((await prod.request(null, path, save)).status, 404);
  assert.deepEqual(readdirSync(prod.directory), []);
});

const exportPath = trackerPath => trackerPath.replace("/applications", "/applications/export.csv");
const formNotes = (id, extra = {}) => ({
  request: randomUUID(), target: id, revision: "1", edit: "0", action: "save",
  contact: "", notes: "", interviewDate: "", interviewTime: "", offset: "",
  due: "", compensation: "", offer: "", document: "", ...extra,
});
async function prepareNotes(t) {
  const f = await fixture(t);
  const a = await f.login(), b = await f.login("student-b");
  const attempt = await track(f, a);
  const path = attempt.path + "/notes";
  const read = () => f.store.applications.notes("student-a", attempt.id).get(attempt.id);
  const send = values => f.request(a, path, formNotes(attempt.id, values));
  return { ...f, a, b, attempt, path, read, send };
}
async function filterPath(f, cookie, values) {
  const res = await f.request(cookie, tracker + "/filter", { view: "table", ...clear, ...values });
  assert.equal(res.status, 303);
  const path = res.headers.get("location");
  assert.match(path, /^\/jobs\/applications\?filter=[a-f0-9-]{36}(&view=board)?$/);
  return path;
}

test("P20 private dates round-trip with exact India offset, day rollover, UTC, unknown and editable source wording", async t => {
  const { request, a, attempt, path, read, send, directory } = await prepareNotes(t);
  const history = attempt.read();
  const version = sampleVersion(directory);
  const values = {
    contact: "Sample hiring desk", notes: "  Panel A\r\nUse the Java example.  ",
    interviewDate: "2027-02-01", interviewTime: "00:15", offset: "+05:30",
    compensation: "INR 0 guaranteed, annual variable unknown", offer: "Terms pending", document: "version:" + version,
  };
  const result = await send(values);
  assert.equal(result.status, 303);
  assert.equal(result.headers.get("location"), path);
  const saved = read();
  assert.equal(saved.edit, 1);
  for (const [name, value] of Object.entries(values)) assert.equal(saved.data[name], value);
  assert.equal(interviewUTC(saved.data), "2027-01-31T18:45:00.000Z");
  const html = await readPage(request, a, path);
  assert.match(html, /2027-01-31 18:45 UTC/);
  assert.ok(html.includes('href="/resumes/editor/versions/' + version + '"'));
  assert.deepEqual(localJobs(directory).applications.notes("student-a").get(attempt.id), saved);
  assert.equal((await send({ ...values, edit: "1", interviewDate: "2027-02-02", offset: "+00:00" })).status, 303);
  assert.equal(interviewUTC(read().data), "2027-02-02T00:15:00.000Z");
  assert.equal((await send({ ...values, edit: "2", offset: "" })).status, 303);
  assert.equal(interviewUTC(read().data), "");
  assert.match(await readPage(request, a, path), /Offset unknown[\s\S]*Interview in UTC<\/dt><dd>Unknown/);
  assert.deepEqual(attempt.read(), history);
});

test("P20 follow-up lifecycle, UTC date boundary, explicit completion, retry and rescheduling without a status event", async t => {
  const f = await prepareNotes(t);
  const first = formNotes(f.attempt.id, { due: "2026-08-16" });
  const post = values => f.request(f.a, f.path, values);
  assert.equal((await post(first)).status, 303);
  assert.equal((await post(first)).status, 303);
  assert.equal(f.read().edit, 1);
  for (const [day, label] of [["15", "Upcoming"], ["16", "Due today"], ["17", "Overdue"]]) {
    assert.equal(followUp(f.read().data, "2026-08-" + day), label);
  }
  f.advance(24 * 60);
  const a = await f.login();
  for (const url of [tracker, tracker + "?view=board", f.attempt.path]) {
    assert.match(await readPage(f.request, a, url), /Follow-up · Due today/);
  }
  f.advance(24 * 60);
  const fresh = await f.login();
  assert.match(await readPage(f.request, fresh, tracker + "?view=board"), /Follow-up · Overdue/);
  const complete = { ...first, request: randomUUID(), edit: "1", action: "complete" };
  for (let i = 0; i < 2; i++) assert.equal((await f.request(fresh, f.path, complete)).status, 303);
  const done = f.read();
  assert.equal(done.edit, 2);
  assert.equal(done.data.completed, "2026-08-17T09:00:00.000Z");
  assert.doesNotMatch(await readPage(f.request, fresh, tracker), /Overdue/);
  assert.equal((await f.request(fresh, f.path, { ...complete, request: randomUUID(), edit: "2" })).status, 422);
  const next = { ...first, request: randomUUID(), edit: "2", action: "reschedule", due: "2026-08-20" };
  assert.equal((await f.request(fresh, f.path, next)).status, 303);
  assert.equal(f.read().data.completed, "");
  assert.equal(f.read().data.due, next.due);
  assert.equal(f.attempt.read().events.length, 1);
  assert.equal(f.attempt.read().current.appliedOn, null);
});

test("P20 concurrent notes and changed attempt revisions cannot overwrite private edits or frozen history", async t => {
  const f = await prepareNotes(t);
  const values = formNotes(f.attempt.id, { notes: "original" });
  const post = data => f.request(f.a, f.path, data);
  const results = await Promise.all([post(values), post({ ...values, request: randomUUID(), notes: "second" })]);
  assert.deepEqual(results.map(r => r.status).sort(), [303, 409]);
  const prior = f.read();
  assert.equal((await post({ ...values, notes: "third" })).status, 409);
  assert.equal((await f.attempt.post(change("Withdrawn", 1))).status, 303);
  assert.equal((await f.send({ edit: "1" })).status, 409);
  assert.equal((await f.request(f.a, tracking("demo-01"), change("retry", 2, { previous: f.attempt.id }))).status, 303);
  assert.equal((await f.send({ revision: "2", edit: "1" })).status, 409);
  assert.deepEqual(f.read(), prior);
  assert.match(await readPage(f.request, f.a, f.path), /earlier attempt is read-only/);
});

test("P20 rejects fake dates, ambiguous offsets, invalid state and extra fields without a write", async t => {
  const f = await prepareNotes(t);
  const slot = { interviewDate: "2027-01-03", interviewTime: "10:30" };
  for (const values of [
    { interviewDate: "2027-02-29" }, { interviewTime: "12:00" }, { ...slot, interviewTime: "24:00" },
    ...["IST", "-00:00", "+15:00", "+13:60", "+14:01", "05:30"].map(offset => ({ ...slot, offset })),
    { offset: "+00:00" }, { due: "2026-14-13" }, { notes: "x".repeat(2001) }, { offer: "a\u0001b" },
    { action: "complete" }, { action: "reschedule", due: "2027-02-02" },
  ]) {
    const res = await f.send({ contact: "Sample panel", ...values });
    assert.equal(res.status, 422);
    assert.match(await res.text(), /role="alert"[\s\S]*Sample panel/);
  }
  for (const extra of [{ owner: "student-b" }, { action: "Applied" }, { completed: "now" }, { edit: "-1" },
    { target: randomUUID() }, { revision: "1.5" }, { request: "" }]) {
    assert.equal((await f.send(extra)).status, 400);
  }
  assert.equal((await f.send({ notes: "x".repeat(50000) })).status, 413);
  assert.equal(f.read(), undefined);
});

test("P20 cross-owner details, private references, filters, CSV, origins, sessions and disabled production routes", async t => {
  const f = await prepareNotes(t);
  const { request, path, a, b, attempt, directory } = f;
  const other = sampleVersion(directory, "student-b");
  const body = formNotes(attempt.id, { contact: "Synthetic secret marker", notes: "private phrase" });
  assert.equal((await request(a, path, body, "https://example.invalid")).status, 403);
  assert.equal((await request(a, path, body, null)).status, 403);
  assert.equal((await f.send({ document: "version:" + other })).status, 404);
  assert.equal((await f.send({ document: "upload:" + randomUUID() })).status, 404);
  assert.equal((await request(a, path, body)).status, 303);
  const filter = await filterPath(f, a, { q: body.notes });
  const linked = exportPath(filter);
  for (const url of [path, linked, filter]) assert.equal((await request(b, url)).status, 404);
  assert.equal((await request(b, path, body)).status, 404);
  assert.equal((await request(b, tracker + "/export.csv?owner=student-a")).status, 400);
  for (const url of ["/", "/health", "/account", tracker, tracker + "/export.csv"]) {
    const response = await request(b, url);
    assert.equal(response.status, 200);
    assert.doesNotMatch(await response.text(), /secret marker|private phrase/);
  }
  assert.doesNotMatch(await readPage(request, a, tracker), /secret marker|private phrase/);
  assert.equal((await request(null, linked)).status, 303);
  assert.equal((await request(null, path, body)).status, 401);
  f.advance(31);
  assert.equal((await request(a, linked)).status, 303);
  const prod = await fixture(t, "production");
  for (const url of [path, linked]) assert.equal((await prod.request(null, url)).status, 404);
  assert.deepEqual(readdirSync(prod.directory), []);
});

test("P20 upload references require owned originals and leave the pinned résumé unchanged", async t => {
  const f = await prepareNotes(t);
  const store = localResumes(f.directory);
  const bytes = execFileSync(process.platform === "win32" ? "python.exe" : "python3", ["-IB", "tests/browser/resume_fixtures.py", "facts-pdf"]);
  const own = store.save("student-a", "@Sample.pdf", "pdf", bytes);
  const other = store.save("student-b", "Other.pdf", "pdf", bytes);
  const original = f.attempt.read();
  assert.equal((await f.send({ document: "upload:" + other })).status, 404);
  assert.equal(f.read(), undefined);
  assert.equal((await f.send({ document: "upload:" + own })).status, 303);
  const link = "/resumes/" + own;
  const html = await readPage(f.request, f.a, f.path);
  assert.ok(html.includes('href="' + link + '"'));
  assert.ok(!html.includes(other));
  assert.deepEqual(Buffer.from(await (await f.request(f.a, link)).arrayBuffer()), bytes);
  assert.equal((await f.request(f.b, link)).status, 404);
  assert.match(await (await f.request(f.a, tracker + "/export.csv")).text(), /"'@Sample\.pdf"/);
  assert.deepEqual(f.attempt.read(), original);
});

test("P20 same text, status and inclusive dates for table, board and export, including unknowns and expired filters", async t => {
  const f = await prepareNotes(t);
  const { request, a, attempt } = f;
  await track(f, a, "demo-02");
  assert.equal((await f.send({ notes: "My keyword", due: "2026-09-04" })).status, 303);
  const criteria = { q: "KEYword", status: "Saved", when: "due", from: "2026-09-04", to: "2026-09-04" };
  const path = await filterPath(f, a, criteria);
  for (const view of [path, path + "&view=board", exportPath(path)]) {
    const reply = await request(a, view);
    assert.equal(reply.status, 200);
    const content = await reply.text();
    assert.match(content, /Riverbend Labs/);
    assert.doesNotMatch(content, /Cedar Workshop/);
  }
  for (const override of [{ q: "Cedar" }, { status: "Applied" }, { when: "interview" }, { when: "applied" },
    { from: "2026-09-05", to: "" }, { to: "2026-09-03", from: "" }]) {
    const url = await filterPath(f, a, { ...criteria, ...override });
    assert.match(await readPage(request, a, url), /No matches/);
    assert.equal((await (await request(a, exportPath(url))).text()).split("\r\n").length, 2);
  }
  for (const override of [{ status: "Fake" }, { when: "notes" }, { from: "2027-02-29" }, { from: "2027-12-31", to: "2027-01-01" },
    { q: "x".repeat(101) }, { owner: "student-b" }]) {
    assert.equal((await request(a, tracker + "/filter", { ...clear, view: "table", ...override })).status, 422);
  }
  await filterPath(f, a, { q: "a" });
  await filterPath(f, a, { q: "b" });
  assert.equal((await request(a, exportPath(path))).status, 404);
  assert.equal(attempt.read().revision, 1);
});

test("P20 authenticated UTF-8 CSV preserves CR/LF, delimiters, quotes and literals and guards each untrusted column", async t => {
  const f = await fixture(t);
  const a = await f.login();
  const { id } = await f.submit(a, { ...sample, title: "=1+1", employer: "@Example", location: "+City" });
  const attempt = await track(f, a, id);
  const data = {
    contact: "  -Example", notes: 'Demo, "Hyderabad" · తెలుగు\rL2\nL3\r\nL4 ${plain} </textarea><b>literal</b>',
    compensation: "\t  =1+1", offer: "\r\n\u200B@Example", interviewDate: "2027-01-01", interviewTime: "09:10", offset: "+05:30",
  };
  const path = attempt.path + "/notes";
  assert.equal((await f.request(a, path, formNotes(attempt.id, data))).status, 303);
  const html = await readPage(f.request, a, path);
  assert.match(html, /\$\{plain\} &lt;\/textarea&gt;&lt;b&gt;literal&lt;\/b&gt;/);
  assert.doesNotMatch(html, /<b>literal<\/b>/);
  assert.equal(f.store.applications.notes("student-a", attempt.id).get(attempt.id).data.notes, data.notes);
  const res = await f.request(a, tracker + "/export.csv");
  assert.equal(res.status, 200);
  assert.equal(res.headers.get("content-disposition"), 'attachment; filename="scholarcamp-tracker.csv"');
  assert.equal(res.headers.get("x-content-type-options"), "nosniff");
  assert.equal(res.headers.get("cache-control"), "no-store");
  assert.match(res.headers.get("content-type"), /^text\/csv; charset=utf-8$/i);
  const bytes = Buffer.from(await res.arrayBuffer());
  assert.equal(bytes.subarray(0, 3).toString("hex"), "efbbbf");
  assert.ok(bytes.toString().endsWith("\r\n"));
  const result = execFileSync(process.platform === "win32" ? "python.exe" : "python3", ["-IBc",
    "import csv,io,sys,json; print(json.dumps(list(csv.DictReader(io.TextIOWrapper(sys.stdin.buffer,encoding='utf-8-sig',newline=''), strict=True))))"],
    { input: bytes });
  const rows = JSON.parse(result);
  assert.equal(rows.length, 1);
  const [row] = rows;
  assert.equal(Object.keys(row).length, 24);
  assert.equal(row["Job title"], "'=1+1");
  assert.equal(row.Employer, "'@Example");
  assert.equal(row.Location, "'+City");
  assert.equal(row["Private notes"], data.notes);
  assert.equal(row["Recruiter or contact"], "'" + data.contact);
  assert.equal(row.Compensation, "'" + data.compensation);
  assert.equal(row["Offer details"], "'" + data.offer);
  assert.equal(row["UTC offset"], "'+05:30");
  assert.equal(row["Interview UTC"], "2027-01-01T03:40:00.000Z");
  assert.equal(row["Applied date"], "");
});

test("P20 CSV guards leading whitespace, control and format characters and refuses oversized results without truncation", async t => {
  for (const prefix of ["", " \t", "\r\n", "\u0000\u0007", "\u200b\ufeff", "\u00a0 ", "\u202e "]) {
    for (const start of ["=", "+", "-", "@", "＝", "＋", "－", "＠"]) {
      const value = prefix + start + "sample";
      assert.equal(csvCell(value), '"\'' + value + '"');
    }
  }
  for (const value of ["", "  0  ", "C++", "a=b", "plain\n+second line", "A,B", "₹ 20", "'+quoted"]) {
    assert.equal(csvCell(value), '"' + value + '"');
  }
  const f = await prepareNotes(t);
  const [entry] = trackerEntries(f.store, "student-a", clear);
  assert.equal(exportCsv(Array(501).fill(entry), "2026-08-15"), undefined);
  entry.details = { ...entry.details, notes: "漢".repeat(2000), offer: "漢".repeat(1200) };
  assert.equal(exportCsv(Array(500).fill(entry), "2026-08-15"), undefined);
  assert.ok(exportCsv([entry], "2026-08-15"));
});


const practicePath = job => "/jobs/" + job + "/preview";
const synthetic = {
  demoName: "Sample Student", year: "2027", roles: "Other role", cities: "Example City, Other City",
  salary: "789123", currency: "INR", period: "Annual", projects: "Private profile wording",
};
async function practice(f, cookie, job = "demo-01", suffix = "") {
  const path = practicePath(job) + suffix;
  const html = await readPage(f.request, cookie, path);
  const basis = html.match(/name="basis" value="([a-f0-9]{64})"/)[1];
  const save = values => f.request(cookie, path, { basis, version: "", group: "", ...values });
  return { html, path, basis, save };
}

test("P21 exact typed sources, no implicit name, preference or sensitive mappings and no file copy", async t => {
  const f = await fixture(t), a = await f.login();
  const profile = (revision, intent, fields) => f.request(a, "/profile", { revision, intent, ...fields });
  assert.equal((await profile(0, "confirm", { demoName: "Unknown label" })).status, 422);
  assert.equal((await profile(0, "draft", synthetic)).status, 303);
  const empty = await practice(f, a);
  assert.match(empty.html, /id="name" readonly value=""/);
  assert.match(empty.html, /id="year" readonly value=""/);
  assert.doesNotMatch(empty.html, /Sample Student|Other role|Example City|789123|Private profile wording/);
  assert.equal((await profile(1, "confirm", synthetic)).status, 303);
  assert.equal((await empty.save({})).status, 409);
  assert.equal((await profile(2, "draft", { demoName: "Example Student", year: "2028" })).status, 303);
  const version = sampleVersion(f.directory, "student-a", { projects: "Private résumé wording" });
  const { id } = await f.submit(a, { ...sample, title: 'Developer "A" & ${title}', sourceUrl: "https://example.invalid/openings/345" });
  const { html, save } = await practice(f, a, id);
  assert.match(html, /id="name" readonly value="Sample Student"/);
  assert.match(html, /id="role" readonly value="Developer &quot;A&quot; &amp; \$\{title\}"/);
  assert.match(html, /id="year" readonly value="2027"/);
  assert.match(html, /id="city" readonly value=""/);
  assert.match(html, /Confirmed profile revision 2 · Exact match/);
  assert.doesNotMatch(html, /Other role|Example Student|Example City|789123|Private |example\.invalid|type="file"|<script/);
  assert.equal((await save({ version, group: "Green" })).status, 303);
  const saved = f.store.previews.read("student-a", id);
  assert.deepEqual(saved.data.document, { id: version, revision: 1 });
  assert.equal(saved.data.role, 'Developer "A" & ${title}');
  assert.doesNotMatch(JSON.stringify(saved), /Private |Example City|789123|example\.invalid/);
  assert.equal((await f.request(await f.login("student-b"), practicePath(id))).status, 404);
  assert.equal(f.store.applications.list("student-a").length, 0);
});

test("P21 missing group, name and document block eligibility, explicit edits pin V1 after V2 and profile changes invalidate", async t => {
  const f = await fixture(t), a = await f.login();
  const first = await practice(f, a);
  const res = await first.save({});
  assert.equal(res.status, 303);
  const id = receiptId(res);
  const view = () => readPage(f.request, a, first.path + "/" + id);
  const edit = () => practice(f, a, "demo-01", "/" + id + "/edit");
  assert.match(await view(), /Confirmed synthetic name, Résumé version, Practice group/);
  assert.doesNotMatch(await view(), /Eligible for later review/);
  assert.equal((await f.request(a, "/profile", { revision: 0, intent: "confirm", ...synthetic })).status, 303);
  const version = sampleVersion(f.directory);
  assert.equal((await (await edit()).save({ version })).status, 303);
  assert.match(await view(), /Missing required fields<\/strong> · Practice group/);
  assert.doesNotMatch(await view(), /Eligible for later review/);
  const form = await edit();
  assert.equal((await form.save({ version, group: "Blue" })).status, 303);
  const before = f.store.previews.read("student-a", "demo-01");
  sampleVersion(f.directory);
  const html = await view();
  assert.match(html, /Eligible for later review · Nothing was sent/);
  assert.ok(html.includes('/versions/' + version + '">Résumé V1'));
  assert.doesNotMatch(html, /Résumé V2|<script|\/submit|\/upload|\/confirm/);
  assert.deepEqual(localJobs(f.directory).previews.read("student-a", "demo-01"), before);
  const stale = await edit();
  assert.equal((await f.request(a, "/profile", { revision: 1, intent: "confirm", year: "2029" })).status, 303);
  assert.equal((await stale.save({ version, group: "Green" })).status, 409);
  assert.match(await view(), /profile changed/);
  assert.doesNotMatch(await view(), /Eligible for later review/);
  assert.match((await edit()).html, /value="2029"/);
  assert.deepEqual(f.store.previews.read("student-a", "demo-01"), before);
});

test("P21 foreign and expired sessions cannot read, edit, cancel, reuse forms or select another owner's version", async t => {
  const f = await fixture(t), a = await f.login(), b = await f.login("student-b");
  const version = sampleVersion(f.directory);
  const other = sampleVersion(f.directory, "student-b");
  const first = await practice(f, a);
  assert.doesNotMatch(first.html, new RegExp(other));
  assert.equal((await first.save({ version: other })).status, 404);
  assert.equal((await (await practice(f, b)).save({ version })).status, 404);
  const created = await first.save({ version, group: "Blue" });
  const id = receiptId(created), path = first.path + "/" + id;
  const { basis } = await practice(f, a, "demo-01", "/" + id + "/edit");
  const body = { basis, version, group: "Green" };
  const before = f.store.previews.read("student-a", "demo-01");
  assert.equal((await f.request(b, first.path, { basis: first.basis, version: other, group: "Blue" })).status, 409);
  assert.equal((await (await practice(f, b)).save({ version: other })).status, 303);
  for (const url of [path, path + "/edit", "/resumes/editor/versions/" + version]) {
    const response = await f.request(b, url);
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal(response.headers.get("cache-control"), "no-store");
    assert.equal((await f.request(null, url)).status, 303);
  }
  assert.equal((await f.request(a, path.replace("demo-01", "demo-02"))).status, 404);
  for (const [url, data] of [[path + "/edit", body], [path + "/cancel", { basis }]]) {
    assert.equal((await f.request(b, url, data)).status, 404);
    for (const origin of [null, "https://example.invalid"]) {
      assert.equal((await f.request(a, url, data, origin)).status, 403);
    }
  }
  f.advance(31);
  assert.equal((await f.request(a, path + "/edit", body)).status, 401);
  assert.equal((await f.request(a, path + "/cancel", { basis })).status, 401);
  assert.equal((await f.request(a, path)).status, 303);
  assert.equal((await f.request(a, "/resumes/editor/versions/" + version)).status, 303);
  assert.deepEqual(f.store.previews.read("student-a", "demo-01"), before);
  assert.equal(f.store.previews.read("student-b", "demo-01").data.document.id, other);
});

test("P21 no arbitrary targets, actions, extra inputs or non-demo routes", async t => {
  const f = await fixture(t), a = await f.login();
  const { path, basis, save } = await practice(f, a);
  const response = await f.request(a, path);
  assert.match(response.headers.get("content-security-policy"), /default-src 'none'.*form-action 'self'.*connect-src 'none'/);
  assert.equal(response.headers.get("x-content-type-options"), "nosniff");
  assert.equal((await f.request(a, path + "?target=elsewhere")).status, 400);
  for (const key of ["owner", "name", "role", "url", "action", "destination", "file"]) {
    assert.equal((await f.request(a, path, { basis, group: "Blue", [key]: "elsewhere" })).status, 400);
  }
  for (const extra of ["/submit", "/upload", "/confirm", "/receipt"]) {
    assert.equal((await f.request(a, path + extra, { basis })).status, 404);
  }
  assert.equal((await save({ group: "unlisted" })).status, 422);
  assert.equal((await save({ group: "x".repeat(1500) })).status, 413);
  assert.equal(f.store.previews.read("student-a", "demo-01"), undefined);
  for (const [mode, demo] of [["production", "1"], ["test", "1"], ["development", "0"]]) {
    const off = await fixture(t, mode, demo);
    for (const location of [path, path + "/" + randomUUID() + "/edit"]) {
      assert.equal((await off.request(null, location)).status, 404);
      assert.equal((await off.request(null, location, { basis })).status, 404);
    }
    assert.deepEqual(readdirSync(off.directory), []);
  }
});

test("P21 concurrent edits, targeted cancellation and stale forms leave original, sibling, tracker and profile intact", async t => {
  const f = await fixture(t), a = await f.login();
  const attempt = await track(f, a);
  const history = attempt.read();
  const version = sampleVersion(f.directory);
  const original = localVersions(f.directory).read("student-a", version);
  const uploads = localResumes(f.directory);
  const bytes = execFileSync(process.platform === "win32" ? "python.exe" : "python3", ["-IB", "tests/browser/resume_fixtures.py", "facts-pdf"]);
  const upload = uploads.save("student-a", "Synthetic.pdf", "pdf", bytes);
  assert.equal((await f.request(a, "/profile", { revision: 0, intent: "confirm", ...synthetic })).status, 303);
  const profiles = localProfiles(f.directory);
  const profile = profiles.latest("student-a");
  const sibling = await practice(f, a, "demo-02");
  const siblingId = receiptId(await sibling.save({ version }));
  const first = await practice(f, a);
  const id = receiptId(await first.save({ version }));
  const edit = await practice(f, a, "demo-01", "/" + id + "/edit");
  const updates = await Promise.all(["Blue", "Green"].map(group => edit.save({ group, version })));
  assert.deepEqual(updates.map(r => r.status).sort(), [303, 409]);
  const cancel = basis => f.request(a, first.path + "/" + id + "/cancel", { basis });
  assert.equal((await cancel(edit.basis)).status, 409);
  const current = await practice(f, a, "demo-01", "/" + id + "/edit");
  assert.equal((await cancel(current.basis)).status, 303);
  assert.equal((await cancel(current.basis)).status, 404);
  assert.equal((await current.save({ version })).status, 404);
  assert.equal(f.store.previews.read("student-a", "demo-01"), undefined);
  assert.equal(f.store.previews.read("student-a", "demo-02").id, siblingId);
  assert.deepEqual(attempt.read(), history);
  assert.equal(attempt.read().current.appliedOn, null);
  assert.deepEqual(profiles.latest("student-a"), profile);
  assert.deepEqual(localVersions(f.directory).read("student-a", version), original);
  assert.deepEqual(Buffer.from(uploads.download("student-a", upload).bytes), bytes);
});

test("P21 only exact job and listing references are compatible for tailored documents", () => {
  const rows = [
    { id: "1", revision: 1 }, { id: "2", revision: 2, tailoredJob: "first", tailoredListing: "abc" },
    { id: "3", revision: 3, tailoredJob: "first", tailoredListing: "other" },
    { id: "4", revision: 4, tailoredJob: "other", tailoredListing: "abc" },
  ];
  assert.deepEqual(permitted(rows, "first", "abc"), [{ id: "1", revision: 1 }, { id: "2", revision: 2 }]);
});


async function readyPractice(t, group = "Blue") {
  const f = await fixture(t);
  const a = await f.login();
  assert.equal((await f.request(a, "/profile", { revision: 0, intent: "confirm", ...synthetic })).status, 303);
  const version = sampleVersion(f.directory);
  const form = await practice(f, a);
  const response = await form.save({ version, group });
  assert.equal(response.status, 303);
  const path = response.headers.get("location");
  const view = (suffix = "", cookie = a) => readPage(f.request, cookie, path + suffix);
  const review = async (cookie = a) => approval(await view("/review", cookie));
  const confirm = (body, cookie = a) => f.request(cookie, path + "/confirm", body);
  const database = new DatabaseSync(join(f.directory, "jobs", "imports.sqlite"));
  f.connections.push(database);
  const counts = () => ["practice_attempts", "practice_receipts", "practice_events"].map(table =>
    database.prepare("SELECT COUNT(*) AS n FROM " + table).get().n);
  return { ...f, a, version, path, view, review, confirm, database, counts };
}

function approval(html) {
  const ticket = html.match(/name="review" value="([a-f0-9-]{36})"/);
  assert.ok(ticket);
  return { review: ticket[1], acknowledge: "local" };
}

test("P22 exact review and repeated clicks create one private receipt and event outside application history", async t => {
  const f = await readyPractice(t);
  const tracked = await track(f, f.a);
  const before = tracked.read();
  const html = await f.view("/review");
  for (const term of ["ScholarCamp practice desk", "Ready for review", "Sample Student", "Java graduate engineer",
    "2027", "Blue · Your selection", "Résumé V1", f.version, "Nothing was sent", "Confirm local practice"]) {
    assert.ok(html.includes(term), term);
  }
  assert.doesNotMatch(html, /789123|Other role|Private profile|type="file"|<script/);
  assert.deepEqual(f.counts(), [0, 0, 0]);
  const body = approval(html);
  sampleVersion(f.directory);
  const replies = await Promise.all([f.confirm(body), f.confirm(body), f.confirm(body)]);
  for (const reply of replies) {
    assert.equal(reply.status, 303);
    assert.equal(reply.headers.get("location"), f.path);
    assert.equal(reply.headers.get("cache-control"), "no-store");
  }
  const page = await f.view();
  assert.match(page, /Confirmed locally · Nothing was sent/);
  assert.doesNotMatch(page, /Applied|Confirm local practice|Résumé V2|<form/);
  const [event] = f.store.previews.events("student-a");
  assert.ok(page.includes(event.receipt));
  assert.equal((await f.confirm(body)).status, 303);
  assert.equal((await f.request(f.a, f.path + "/edit")).status, 409);
  assert.equal((await f.request(f.a, f.path + "/cancel", { basis: "0".repeat(64) })).status, 409);
  assert.equal((await f.request(f.a, "/profile", { revision: 1, year: "2029", intent: "confirm" })).status, 303);
  assert.equal(await f.view(), page);
  assert.equal(await f.view("", await f.login()), page);
  assert.deepEqual(f.counts(), [1, 1, 1]);
  assert.deepEqual(tracked.read(), before);
  for (const suffix of ["", "?view=board"]) {
    const trackerPage = await readPage(f.request, f.a, tracker + suffix);
    assert.equal(trackerPage.split(event.receipt).length, 2);
    assert.match(trackerPage, /Local practice events/);
    assert.match(trackerPage, /1 record ·/);
  }
  const csv = await (await f.request(f.a, tracker + "/export.csv")).text();
  assert.ok(!csv.includes(event.receipt));
  assert.doesNotMatch(csv, /local-practice|Sample Student/);
  const b = await f.login("student-b");
  assert.equal((await f.request(b, f.path)).status, 404);
  assert.deepEqual(f.store.previews.events("student-b"), []);
  assert.ok(!(await readPage(f.request, b, tracker)).includes(event.receipt));
});

test("P22 requires a session-specific review, explicit acknowledgement, correct target, origin and live owner", async t => {
  const f = await readyPractice(t);
  const b = await f.login("student-b"), another = await f.login();
  const body = await f.review();
  assert.equal((await f.confirm(body, another)).status, 409);
  assert.equal((await f.confirm(body, b)).status, 404);
  assert.equal((await f.request(b, f.path + "/review")).status, 404);
  for (const origin of [null, "https://example.invalid"]) {
    assert.equal((await f.request(f.a, f.path + "/confirm", body, origin)).status, 403);
  }
  for (const fields of [{ review: body.review }, { ...body, acknowledge: "no" }, ...[
    "owner", "destination", "role", "group", "version", "attachment", "redirect", "failure",
  ].map(key => ({ ...body, [key]: "changed" }))]) assert.equal((await f.confirm(fields)).status, 400);
  assert.equal((await f.confirm({ ...body, review: "x".repeat(1100) })).status, 413);
  assert.equal((await f.confirm({ ...body, review: randomUUID() })).status, 409);
  assert.equal((await f.request(f.a, f.path + "/confirm?target=changed", body)).status, 400);
  assert.equal((await f.request(f.a, f.path + "/confirm")).status, 404);
  const other = await practice(f, f.a, "demo-02");
  const path = (await other.save({ version: f.version, group: "Blue" })).headers.get("location");
  assert.equal((await f.request(f.a, path + "/confirm", body)).status, 409);
  f.advance(31);
  assert.equal((await f.confirm(body)).status, 401);
  assert.equal((await f.request(f.a, f.path)).status, 303);
  assert.equal((await f.confirm(body, await f.login())).status, 409);
  assert.deepEqual(f.counts(), [0, 0, 0]);
  for (const [mode, flag] of [["test", "1"], ["production", "1"], ["development", "0"]]) {
    const off = await fixture(t, mode, flag);
    assert.equal((await off.request(null, f.path + "/review")).status, 404);
    assert.equal((await off.request(null, f.path + "/confirm", body)).status, 404);
    assert.deepEqual(readdirSync(off.directory), []);
  }
});

test("P22 missing inputs, editing, changed revision, stale confirmed facts and cancellation invalidate reviews", async t => {
  const f = await readyPractice(t, "");
  assert.equal((await f.request(f.a, f.path + "/review")).status, 409);
  assert.match(await f.view(), /Needs input/);
  const edit = async group => {
    const form = await practice(f, f.a, "demo-01", "/" + f.path.split("/").at(-1) + "/edit");
    assert.equal((await form.save({ version: f.version, group })).status, 303);
  };
  await edit("Green");
  const first = await f.review();
  await f.view("/edit");
  assert.equal((await f.confirm(first)).status, 409);
  const secondSession = await f.login();
  const second = await f.review(secondSession);
  await edit("Blue");
  assert.equal((await f.confirm(second, secondSession)).status, 409);
  const third = await f.review();
  assert.equal((await f.request(f.a, "/profile", { revision: 1, year: "2028", intent: "confirm" })).status, 303);
  assert.equal((await f.confirm(third)).status, 409);
  await edit("Blue");
  const html = await f.view("/review");
  const basis = html.match(/name="basis" value="([a-f0-9]{64})"/)[1];
  const cancelled = await f.request(f.a, f.path + "/cancel", { basis });
  assert.equal(cancelled.status, 303);
  assert.match(await readPage(f.request, f.a, cancelled.headers.get("location")), /Local practice cancelled/);
  assert.equal((await f.confirm(approval(html))).status, 404);
  assert.deepEqual(f.counts(), [0, 0, 0]);
});

test("P22 changed listing, exact responses or document metadata cannot reuse a review", async t => {
  const f = await readyPractice(t);
  const body = await f.review();
  const db = f.database;
  // Simulate a changed source without advancing the edit number in the isolated fixture.
  const data = db.prepare("SELECT data FROM local_previews").get().data;
  const change = db.prepare("UPDATE local_previews SET data = ?");
  for (const patch of [{ group: "Green" }, { document: { id: f.version, revision: 9 } }, { role: "Other role" }]) {
    change.run(JSON.stringify({ ...JSON.parse(data), ...patch }));
    assert.ok([404, 409].includes((await f.confirm(body)).status));
  }
  change.run(data);
  db.exec(`UPDATE demo_jobs SET listing = json_set(listing, '$.title', 'Other role') WHERE id = 'demo-01'`);
  assert.equal((await f.confirm(body)).status, 409);
  assert.deepEqual(f.counts(), [0, 0, 0]);
});

test("P22 event write failure rolls back the receipt and remains pending without replay even after recovery", async t => {
  const f = await readyPractice(t);
  const body = await f.review();
  f.database.exec(`CREATE TRIGGER test_interrupt BEFORE INSERT ON practice_events
    BEGIN SELECT RAISE(ABORT, 'test interruption'); END`);
  assert.equal((await f.confirm(body)).status, 303);
  f.database.exec("DROP TRIGGER test_interrupt");
  for (let i = 0; i < 2; i++) {
    const page = await f.view();
    assert.match(page, /Uncertain result/);
    assert.match(page, /Pending review · Nothing was sent/);
    assert.doesNotMatch(page, /<form|id="receipt"/);
    assert.equal((await f.confirm(body)).status, 303);
    assert.equal((await f.request(f.a, f.path + "/review")).headers.get("location"), f.path);
    assert.equal((await f.request(f.a, f.path + "/edit")).status, 409);
    assert.deepEqual(f.counts(), [1, 0, 0]);
  }
  const reopened = localJobs(f.directory).previews;
  assert.equal(reopened.outcome("student-a", "demo-01", reopened.read("student-a", "demo-01")).state, "pending");
  assert.deepEqual(reopened.events("student-a"), []);
  assert.deepEqual(f.store.applications.list("student-a"), []);
});

test("P22 an ignored event insert cannot leave a receipt without its practice event", async t => {
  const f = await readyPractice(t);
  const body = await f.review();
  f.database.exec(`CREATE TRIGGER test_skip BEFORE INSERT ON practice_events
    BEGIN SELECT RAISE(IGNORE); END`);
  assert.equal((await f.confirm(body)).status, 303);
  assert.match(await f.view(), /Pending review/);
  assert.deepEqual(f.counts(), [1, 0, 0]);
});

async function withSecondServer(directory, allowed, run) {
  const child = spawn(process.execPath, ["src/app/server.ts"], {
    env: { NODE_ENV: "development", SCHOLARCAMP_DEMO_ACCOUNTS: "1", SCHOLARCAMP_DEMO_DATA_DIR: directory, PORT: "0" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let noisy = false;
  const closed = once(child, "close");
  child.stderr.on("data", () => { noisy = true; });
  try {
    const [line] = await once(child.stdout, "data", { signal: AbortSignal.timeout(10000) });
    child.stdout.on("data", () => { noisy = true; });
    const base = line.toString().trim().replace("ScholarCamp is listening at ", "");
    assert.match(base, /^http:\/\/127\.0\.0\.1:\d+$/);
    let cookie = "";
    const request = (path, body) => {
      assert.ok(path === "/sign-in" || allowed.test(path));
      return fetch(base + path, {
        method: body ? "POST" : "GET", redirect: "manual", body: body && new URLSearchParams(body),
        headers: { connection: "close", origin: base, cookie },
      });
    };
    const login = await request("/sign-in", { account: "student-a" });
    assert.equal(login.status, 303);
    cookie = login.headers.get("set-cookie").split(";")[0];
    await run(request);
  } finally {
    child.kill();
    await closed;
    assert.equal(noisy, false);
  }
}

test("P22 two processes race independent reviews, then reconcile the same receipts after restart", async t => {
  const f = await readyPractice(t);
  const receipts = new Map();
  const secondServer = run => withSecondServer(f.directory, /^\/jobs\/demo-0[1-6]\/preview\/[a-f0-9-]{36}(\/review|\/confirm)?$/, run);
  await secondServer(async request => {
    for (let i = 1; i <= 6; i++) {
      const form = i > 1 && await practice(f, f.a, "demo-0" + i);
      const path = form ? (await form.save({ version: f.version, group: "Blue" })).headers.get("location") : f.path;
      const first = approval(await readPage(f.request, f.a, path + "/review"));
      const second = approval(await (await request(path + "/review")).text());
      assert.ok(first.review !== second.review);
      const confirm = path + "/confirm";
      const replies = await Promise.all([f.request(f.a, confirm, first), request(confirm, second)]);
      for (const reply of replies) {
        assert.equal(reply.status, 303);
        assert.equal(reply.headers.get("location"), path);
      }
      const receipt = await readPage(f.request, f.a, path);
      assert.match(receipt, /Confirmed locally/);
      assert.equal(await (await request(path)).text(), receipt);
      receipts.set(path, receipt);
      assert.deepEqual(f.counts(), [i, i, i]);
    }
  });
  await secondServer(async request => {
    for (const [path, receipt] of receipts) assert.equal(await (await request(path)).text(), receipt);
  });
  assert.deepEqual(f.counts(), [6, 6, 6]);
  assert.equal(new Set(f.store.previews.events("student-a").map(e => e.receipt)).size, 6);
  assert.deepEqual(f.store.applications.list("student-a"), []);
});

const feedPath = "/jobs/feed";
const orchard = { company: "Example Orchard Studio" };
const feedRun = async (f, cookie, scenario = "original") => {
  const res = await f.request(cookie, feedPath, { scenario });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), feedPath);
  return readPage(f.request, cookie, feedPath);
};
function feedRows(store, owner = "student-a", filters = {}) {
  return store.search(owner, { ...orchard, ...filters }, "2026-08-15").items
    .sort((a, b) => a.listing.postingId.localeCompare(b.listing.postingId));
}

test("P19 replay leaves snapshots identical, one revised ID keeps the prior bookmark, review, letter and attempt", async t => {
  const f = await fixture(t), a = await f.login(), store = f.store;
  const get = path => readPage(f.request, a, path);
  assert.match(await get(feedPath), /Off · No sample loaded/);
  assert.equal(feedRows(store).length, 0);
  assert.match(await feedRun(f, a), /Complete list received/);
  const rows = feedRows(store);
  assert.deepEqual(rows.map(row => row.listing.postingId), ["73101", "73102"]);
  f.advance(1);
  await feedRun(f, a);
  assert.deepEqual(feedRows(store), rows);
  const first = rows[0], job = first.id, path = discover + "/" + job;
  const html = await get(path);
  assert.match(html, /&lt;p&gt;Build a Java catalogue/);
  assert.doesNotMatch(html, /<p>Build a Java catalogue/);
  assert.match(html, /11:30:00\+05:30/);
  assert.match(html, /Posted · Unknown/);
  assert.match(html, /Deadline · Unknown/);
  assert.equal((await f.request(a, path + "/saved", { action: "save" })).status, 303);
  const version = sampleVersion(f.directory);
  const report = await f.request(a, `/jobs/${job}/coverage`, { base: "", version, required: "Java", preferred: "" });
  assert.equal(report.status, 303);
  const attempt = await track(f, a, job);
  const edit = `/jobs/${job}/letters/edit/${version}?attempt=${attempt.id}`;
  const basis = (await get(edit)).match(/name="basis" value="([^"]+)"/)[1];
  const letter = await f.request(a, edit, { action: "save", text: "My private sample", basis });
  assert.equal(letter.status, 303);
  const prior = [store.review("student-a", job), attempt.read(), store.letters.list("student-a", job)];
  const bookmark = store.bookmarks("student-a")[0];
  f.advance(1);
  await feedRun(f, a, "changed");
  const reopened = localJobs(f.directory);
  const [revised, same] = feedRows(reopened);
  assert.deepEqual(same, rows[1]);
  assert.equal(revised.feed.post, first.feed.post);
  assert.equal(revised.feed.revision, 2);
  assert.equal(revised.feed.previous, job);
  assert.equal(revised.listing.title, "Orchard developer II");
  assert.equal(revised.feed.bookmark, job);
  assert.deepEqual(reopened.opportunity("student-a", job).listing, first.listing);
  assert.deepEqual([reopened.review("student-a", job), attempt.read(), reopened.letters.list("student-a", job)], prior);
  assert.equal(reopened.review("student-a", revised.id), undefined);
  assert.match(await get(letter.headers.get("location")), /My private sample/);
  assert.match(await get(report.headers.get("location")), /Orchard developer/);
  assert.match(await get(path), /Historical snapshot/);
  assert.equal((await f.request(a, tracking(revised.id))).headers.get("location"), attempt.path);
  assert.equal((await f.request(a, tracking(revised.id), initial())).status, 409);
  assert.equal(attempt.read().current.appliedOn, null);
  assert.ok(reopened.setSaved("student-a", revised.id, true));
  const saved = reopened.bookmarks("student-a");
  assert.equal(saved.length, 1);
  assert.equal(saved[0].id, job);
  assert.equal(saved[0].savedAt, bookmark.savedAt);
  assert.match(await feedRun(f, a, "original"), /Older source data · Last complete list kept/);
  assert.deepEqual(feedRows(reopened), [revised, same]);
  assert.match(await feedRun(f, a, "empty"), /Successful empty list/);
  assert.equal(feedRows(reopened).length, 0);
  assert.match(await get(path), /No longer in the latest list/);
  assert.equal(feedRows(reopened, "student-a", { view: "saved" })[0].id, job);
  assert.equal(reopened.feed.status("student-a").count, 0);
  await feedRun(f, a, "changed");
  assert.deepEqual(feedRows(reopened), [revised, same]);
  assert.equal((await attempt.post(change("Withdrawn", 1))).status, 303);
  const closed = attempt.read();
  const next = await track(f, a, revised.id);
  const reverse = change("undo", 2, { target: 2, reason: "Synthetic correction" });
  assert.equal((await attempt.post(reverse)).status, 409);
  assert.deepEqual(attempt.read(), closed);
  assert.equal(next.read().current.status, "Saved");
});

test("P19 feed and identical manual imports stay separate, strict unknown filters and failure timestamps survive restart", async t => {
  const f = await fixture(t), a = await f.login();
  await feedRun(f, a);
  const rows = feedRows(f.store);
  const first = rows[0];
  const manual = { ...first.listing, sourceUrl: first.originalUrl, description: "Manual synthetic wording", requiredSkills: "Java" };
  const { id } = await f.submit(a, manual);
  assert.equal((await f.submit(a, manual)).id, id);
  assert.notEqual(first.id, id);
  assert.equal(f.store.list("student-a").length, 1);
  const results = filters => feedRows(f.store, "student-a", filters);
  assert.equal(results({}).length, 3);
  assert.equal(results({ location: "Hyderabad" }).length, 2);
  assert.deepEqual(results({ keyword: "catalogue" }).map(row => row.id), [first.id]);
  assert.deepEqual(results({ technology: "Java" }).map(row => row.id), [id]);
  for (const filter of [{ age: "30" }, { salary: "0", currency: "INR", period: "Annual" }, { experience: "0" }]) {
    assert.equal(results(filter).length, 0);
  }
  const previous = f.store.feed.status("student-a");
  f.advance(2);
  assert.match(await feedRun(f, a, "limited"), /Rate limited \(429\) · Last complete list kept/);
  f.advance(1);
  assert.match(await feedRun(f, a, "partial"), /Incomplete response · Last complete list kept/);
  const reopened = localJobs(f.directory);
  const status = reopened.feed.status("student-a");
  assert.equal(status.status, "partial");
  assert.equal(status.retrieved, previous.retrieved);
  assert.ok(status.checked > previous.checked);
  assert.deepEqual(feedRows(reopened).filter(row => row.feed), rows);
  assert.equal(reopened.read("student-a", id).listing.description, manual.description);
});

test("P19 owner, origin, expiry and demo gates isolate refreshes and forbid board or URL selection", async t => {
  const f = await fixture(t), a = await f.login(), b = await f.login("student-b");
  const body = { scenario: "original" };
  for (const input of [{}, { ...body, owner: "student-b" }, { ...body, url: "https://example.invalid" },
    { ...body, board: "another" }, { scenario: "unknown" }, { scenario: "constructor" }]) {
    assert.equal((await f.request(a, feedPath, input)).status, 400);
  }
  assert.equal((await f.request(null, feedPath, body)).status, 401);
  assert.equal((await f.request(a, feedPath, body, "https://example.invalid")).status, 403);
  assert.equal((await f.request(a, feedPath + "?url=sample", body)).status, 400);
  assert.equal(f.store.feed.status("student-a").sequence, 0);
  await feedRun(f, a);
  const row = feedRows(f.store)[0];
  const path = discover + "/" + row.id;
  assert.equal((await f.request(a, path + "/saved", { action: "save" })).status, 303);
  assert.match(await readPage(f.request, b, feedPath), /No sample loaded/);
  assert.deepEqual(feedRows(f.store, "student-b"), []);
  await feedRun(f, b);
  const other = feedRows(f.store, "student-b")[0];
  assert.notEqual(other.id, row.id);
  assert.equal(other.savedAt, null);
  assert.equal((await f.request(b, path)).status, 404);
  assert.equal((await f.request(b, path + "/saved", { action: "unsave" })).status, 404);
  assert.equal((await f.request(b, tracking(row.id))).status, 404);
  await feedRun(f, b, "empty");
  assert.equal(feedRows(f.store).length, 2);
  assert.equal(f.store.bookmarks("student-a").length, 1);
  f.advance(31);
  assert.equal((await f.request(a, feedPath, body)).status, 401);
  const prod = await fixture(t, "production");
  assert.equal((await prod.request(null, feedPath)).status, 404);
  assert.equal((await prod.request(null, feedPath, body)).status, 404);
  assert.deepEqual(readdirSync(prod.directory), []);
});

const tracker = "/jobs/applications";
const tracking = id => tracker + "/job/" + id;
const change = (action, revision, extra = {}) => ({
  request: randomUUID(), revision, action, ...action !== "undo" && { date: "2026-08-15" }, ...extra,
});
const initial = () => change("start", 0, { previous: "", date: "2026-08-01" });
const receiptId = response => response.headers.get("location").split("/").at(-1);

function sampleVersion(directory, owner = "student-a", values = { advanced: "Java" }) {
  const versions = localVersions(directory);
  const draft = fromConfirmed({ revision: 1, source: "manual", facts: facts(values) }, []);
  assert.ok(versions.append(owner, versions.list(owner)[0]?.id ?? null, { draft }));
  return versions.list(owner)[0].id;
}

async function track(f, cookie, job = "demo-01") {
  const response = await f.request(cookie, tracking(job), initial());
  assert.equal(response.status, 303);
  const id = receiptId(response);
  const path = tracker + "/" + id;
  return { path, id, post: body => f.request(cookie, path, body),
    read: () => f.store.applications.read("student-a", id) };
}

test("P13 bookmark, preparation and navigation never set Applied, both tracker views pin the submitted date and V1", async t => {
  const f = await fixture(t);
  const a = await f.login();
  const sourceUrl = "https://example.invalid/jobs/481?utm_source=synthetic&view=1";
  const { id: job, html } = await f.submit(a, { ...sample, sourceUrl });
  assert.ok(html.includes(tracking(job)));
  const get = path => readPage(f.request, a, path);
  const saved = discover + "/" + job + "/saved";
  assert.equal((await f.request(a, saved, { action: "save" })).status, 303);
  assert.match(await get(tracker), /Bookmark/);
  assert.match(await get(tracker + "?view=board"), /Applied date · Not recorded/);
  assert.match(await get(tracking(job)), /Track as Saved/);
  assert.equal(f.store.applications.list("student-a").length, 0);
  const v1 = sampleVersion(f.directory);
  const { path, id, post, read } = await track(f, a, job);
  assert.equal((await f.request(a, tracking(job))).headers.get("location"), path);
  assert.equal(read().current.appliedOn, null);
  assert.equal(read().job.originalUrl, sourceUrl);
  assert.equal(read().job.sourceUrl, "https://example.invalid/jobs/481?view=1");
  assert.match(await get(path), /utm_source=synthetic&amp;view=1/);
  assert.equal((await post(change("Preparing", 1, { date: "2026-08-03", version: v1 }))).status, 303);
  sampleVersion(f.directory);
  assert.equal(read().current.appliedOn, null);
  assert.match(await get(path), /Applied date · Not recorded/);
  assert.doesNotMatch(await get(tracker), /Bookmark/);
  assert.equal((await f.request(a, saved, { action: "unsave" })).status, 303);
  assert.equal(read().revision, 2);
  const applied = change("record-applied", 2, { date: "2026-08-08", version: v1 });
  assert.equal((await post(applied)).status, 303);
  assert.equal((await post(change("Interview", 3))).status, 303);
  const interview = read();
  assert.deepEqual(interview.current, { status: "Interview", date: "2026-08-15", appliedOn: "2026-08-08",
    resume: { id: v1, revision: 1 } });
  assert.deepEqual(interview.events.map(e => e.step.status), ["Saved", "Preparing", "Applied", "Interview"]);
  for (const url of [tracker, tracker + "?view=board", path]) {
    const page = await get(url);
    assert.match(page, /Interview/);
    assert.match(page, /2026-08-08/);
    assert.ok(page.includes(`href="/resumes/editor/versions/${v1}">V1</a>`));
  }
  assert.match(await get(path), /Timeline[\s\S]+Saved[\s\S]+Preparing[\s\S]+Applied[\s\S]+Interview/);
  assert.equal((await post(applied)).headers.get("location"), path);
  assert.deepEqual(localJobs(f.directory).applications.read("student-a", id), interview);
});

test("P13 a tailored version belongs only to the selected job, including during corrections", async t => {
  const f = await fixture(t);
  const a = await f.login();
  const project = { projects: "Built a Java catalogue" };
  assert.equal((await f.request(a, "/profile", { revision: 0, intent: "confirm", ...project })).status, 303);
  const source = sampleVersion(f.directory, "student-a", project);
  const report = await f.request(a, "/jobs/demo-01/coverage", {
    base: "", version: source, required: "Java", preferred: "Docker",
  });
  assert.equal(report.status, 303);
  const url = report.headers.get("location").split("?")[0] + "/tailor/" + source;
  const html = await readPage(f.request, a, url);
  const basis = html.match(/name="basis" value="([a-f0-9]{64})"/)[1];
  const save = await f.request(a, url, { action: "save", state: "A", basis });
  assert.equal(save.status, 303);
  const version = receiptId(save);
  const first = await track(f, a);
  const other = await track(f, a, "demo-02");
  assert.match(await readPage(f.request, a, first.path), /V2 · Tailored for this job/);
  assert.ok(!(await readPage(f.request, a, other.path)).includes(version));
  const attach = row => f.request(a, row.path + "/notes", formNotes(row.id, { document: "version:" + version }));
  assert.equal((await attach(other)).status, 404);
  assert.equal((await attach(first)).status, 303);
  const prepare = await practice(f, a, "demo-02");
  assert.ok(!prepare.html.includes(version));
  assert.equal((await prepare.save({ version })).status, 404);
  assert.equal((await (await practice(f, a)).save({ version })).status, 303);
  assert.equal((await first.post(change("record-applied", 1, { version }))).status, 303);
  assert.deepEqual(first.read().current.resume, { id: version, revision: 2 });
  assert.equal((await other.post(change("Preparing", 1, { version }))).status, 404);
  assert.equal((await other.post(change("record-applied", 1, { version: source }))).status, 303);
  const before = other.read();
  assert.equal((await other.post(change("correct", 2, { target: 2, reason: "Wrong file", version }))).status, 404);
  assert.deepEqual(other.read(), before);
});

test("P13 concurrent and repeated requests append once, including stale exact retries and conflicting payloads", async t => {
  const f = await fixture(t);
  const a = await f.login();
  const input = initial();
  const start = body => f.request(a, tracking("demo-01"), body);
  const replies = await Promise.all([start(input), start(input)]);
  assert.deepEqual(replies.map(r => r.status), [303, 303]);
  assert.equal(receiptId(replies[0]), receiptId(replies[1]));
  assert.equal((await start(initial())).status, 409);
  const id = receiptId(replies[0]);
  const update = body => f.request(a, tracker + "/" + id, body);
  const body = change("record-applied", 1, { version: "" });
  const repeated = await Promise.all([update(body), update(body)]);
  assert.deepEqual(repeated.map(r => r.status), [303, 303]);
  assert.equal((await update({ ...body, date: "2026-08-13" })).status, 409);
  assert.equal((await update(change("Preparing", 1, { version: "" }))).status, 409);
  const race = await Promise.all([update(change("Interview", 2)), update(change("Assessment", 2))]);
  assert.deepEqual(race.map(r => r.status).sort(), [303, 409]);
  assert.equal(receiptId(await start(input)), id);
  assert.equal(receiptId(await update(body)), id);
  assert.equal(f.store.applications.read("student-a", id).events.length, 3);
  const other = body => f.request(a, tracking("demo-02"), body);
  assert.equal((await other(input)).status, 409);
  const create = await Promise.all([other(initial()), other(initial())]);
  assert.deepEqual(create.map(r => r.status).sort(), [303, 409]);
  assert.equal(f.store.applications.list("student-a", "demo-02").length, 1);
});

test("P13 corrections preserve original dates and evidence, reversing a mistaken Applied restores the draft", async t => {
  const f = await fixture(t);
  const a = await f.login();
  const v1 = sampleVersion(f.directory);
  const v2 = sampleVersion(f.directory);
  const { post, read, path } = await track(f, a);
  assert.equal((await post(change("Preparing", 1, { date: "2026-08-02", version: v1 }))).status, 303);
  assert.equal((await post(change("record-applied", 2, { date: "2026-08-05", version: v1 }))).status, 303);
  assert.equal((await post(change("Interview", 3, { date: "2026-08-10" }))).status, 303);
  const original = read().events;
  const fix = change("correct", 4, { date: "2026-08-06", target: 3, version: v2, reason: "Used <second> file" });
  assert.equal((await post({ ...fix, date: "2026-08-11" })).status, 422);
  assert.equal((await post({ ...fix, date: "2026-08-01" })).status, 422);
  assert.equal((await post({ ...fix, reason: "  " })).status, 422);
  assert.equal((await post(fix)).status, 303);
  assert.equal((await post(fix)).status, 303);
  assert.deepEqual(read().current, { status: "Interview", date: "2026-08-10", appliedOn: "2026-08-06",
    resume: { id: v2, revision: 2 } });
  assert.equal((await post(change("undo", 5, { target: 5, reason: "Wrong target" }))).status, 422);
  assert.equal((await post(change("undo", 5, { target: 4, reason: "Interview recorded early" }))).status, 303);
  assert.equal(read().current.date, "2026-08-06");
  assert.equal((await post(change("undo", 6, { target: 5, reason: "Never submitted" }))).status, 303);
  assert.deepEqual(read().current, { status: "Preparing", date: "2026-08-02", appliedOn: null,
    resume: { id: v1, revision: 1 } });
  assert.deepEqual(read().events.slice(0, 4), original);
  assert.equal(read().events.length, 7);
  const html = await readPage(f.request, a, path);
  assert.match(html, /Used &lt;second&gt; file/);
  assert.match(html, /Correction to entry 3/);
  assert.match(html, /Reversed entry 5/);
  assert.doesNotMatch(html, /<second>/);
});

test("P13 validated transitions, dates, closed history and intentional new attempts", async t => {
  const f = await fixture(t);
  const a = await f.login();
  const { post, path, id, read } = await track(f, a);
  for (const action of ["Applied", "Assessment", "Interview", "Rejected", "Offer", "Saved"]) {
    assert.equal((await post(change(action, 1))).status, 422);
  }
  for (const date of ["2026-02-30", "2026-08-16", "2026-07-31", "bad", ""]) {
    assert.equal((await post(change("record-applied", 1, { version: "", date }))).status, 422);
  }
  assert.equal(read().revision, 1);
  for (const [i, action] of ["record-applied", "Assessment", "Interview", "Offer"].entries()) {
    const input = change(action, i + 1, { date: "2026-08-12", ...!i && { version: "" } });
    assert.equal((await post(input)).status, 303);
  }
  const old = read();
  assert.equal(old.current.status, "Offer");
  assert.equal((await post(change("Rejected", 5))).status, 422);
  const start = body => f.request(a, tracking("demo-01"), body);
  assert.equal((await start(initial())).status, 409);
  const second = change("retry", 5, { previous: id });
  assert.equal((await start({ ...second, previous: "" })).status, 409);
  assert.equal((await start({ ...second, date: "2026-08-11" })).status, 422);
  const replies = await Promise.all([start(second), start({ ...second, request: randomUUID() })]);
  assert.deepEqual(replies.map(r => r.status).sort(), [303, 409]);
  const url = replies.find(r => r.status === 303).headers.get("location");
  assert.notEqual(url, path);
  assert.match(await readPage(f.request, a, path), /read-only/);
  assert.equal((await post(change("undo", 5, { target: 5, reason: "Reopen" }))).status, 409);
  assert.equal((await f.request(a, url, change("correct", 1,
    { target: 1, date: "2026-08-01", reason: "Out of order" }))).status, 422);
  assert.equal((await f.request(a, url, change("Withdrawn", 1))).status, 303);
  const rows = f.store.applications.list("student-a");
  assert.deepEqual(rows.map(r => [r.attempt, r.current.status, r.current.appliedOn]),
    [[2, "Withdrawn", null], [1, "Offer", "2026-08-12"]]);
  assert.deepEqual(read(), old);
  const other = await track(f, a, "demo-02");
  assert.equal((await other.post(change("record-applied", 1, { version: "" }))).status, 303);
  assert.equal((await other.post(change("Rejected", 2))).status, 303);
  assert.equal(other.read().current.appliedOn, "2026-08-15");
});

test("P13 session owners cannot read or mutate another history, source job or résumé revision", async t => {
  const f = await fixture(t);
  const a = await f.login();
  const b = await f.login("student-b");
  const privateJob = await f.submit(a, { ...sample, title: "Private research role" });
  const own = await track(f, a, privateJob.id);
  const v1 = sampleVersion(f.directory);
  const otherVersion = sampleVersion(f.directory, "student-b");
  const snapshot = own.read();
  const body = change("record-applied", 1, { version: v1 });
  for (const url of [tracking(privateJob.id), own.path]) {
    for (const verb of ["GET", "HEAD", "POST"]) {
      const result = await f.request(b, url, verb === "POST" ? body : undefined, undefined, verb);
      assert.equal(result.status, 404);
      assert.doesNotMatch(await result.text(), /Private research role/);
    }
  }
  assert.equal((await own.post({ ...body, version: otherVersion })).status, 404);
  assert.deepEqual(own.read(), snapshot);
  const request = initial();
  const shared = tracking("demo-01");
  const left = await f.request(a, shared, request);
  const right = await f.request(b, shared, request);
  assert.equal(left.status, 303);
  assert.equal(right.status, 303);
  assert.notEqual(receiptId(left), receiptId(right));
  const other = right.headers.get("location");
  assert.equal((await f.request(b, other, body)).status, 404);
  assert.equal((await f.request(b, other, { ...body, version: otherVersion })).status, 303);
  for (const url of [tracker, tracker + "?view=board", other]) {
    const html = await readPage(f.request, b, url);
    assert.doesNotMatch(html, /Private research role/);
    assert.ok(!html.includes(v1) && !html.includes(own.id));
  }
  assert.deepEqual(own.read(), snapshot);
  assert.equal(f.store.applications.read("student-b", own.id), undefined);
  assert.equal(f.store.applications.read("student-a", receiptId(left)).current.appliedOn, null);
});

test("P13 a failed history insert rolls back creation, updates and receipts, allowing the same retry", async t => {
  const f = await fixture(t);
  const a = await f.login();
  const file = join(f.directory, "jobs", "imports.sqlite");
  const first = await track(f, a);
  const original = first.read();
  const start = initial();
  const stage = change("record-applied", 1, { version: "" });
  const db = new DatabaseSync(file);
  try {
    db.exec("CREATE TRIGGER fail_event BEFORE INSERT ON application_events BEGIN SELECT RAISE(ABORT, 'synthetic error'); END");
    const failed = await first.post(stage);
    assert.equal(failed.status, 503);
    assert.doesNotMatch(await failed.text(), /synthetic error|imports.sqlite/);
    assert.equal((await f.request(a, tracking("demo-02"), start)).status, 503);
    assert.equal(f.store.applications.list("student-a").length, 1);
    assert.deepEqual(first.read(), original);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM application_events").get().n, 1);
    db.exec("DROP TRIGGER fail_event");
    assert.equal((await f.request(a, tracking("demo-02"), start)).status, 303);
    assert.equal((await first.post(stage)).status, 303);
    assert.equal(db.prepare("SELECT COUNT(*) AS n FROM application_events").get().n, 3);
    assertPrivate(file, 0o600);
  } finally {
    db.close();
  }
});

test("P13 rejects forged form fields, malformed receipts, expired sessions, bad origins and production access", async t => {
  const f = await fixture(t);
  const a = await f.login();
  const { path, read, post } = await track(f, a);
  const body = change("record-applied", 1, { version: "" });
  for (const edits of [{ request: "bad" }, { revision: "01" }, { owner: "student-b" }, { job: "demo-02" },
    { status: "Applied" }, { appliedOn: "2026-08-05" }, { version: ["wrong"], action: "Interview" }]) {
    assert.equal((await post({ ...body, ...edits })).status, 400);
  }
  assert.equal((await f.request(a, path, new URLSearchParams([...Object.entries(body), ["action", "Offer"]]))).status, 400);
  assert.equal((await f.request(a, path, body, "https://example.invalid")).status, 403);
  assert.equal((await f.request(a, path, body, null)).status, 403);
  assert.equal((await f.request(a, tracker + "?view=board&view=table")).status, 400);
  assert.equal((await f.request(a, tracker + "?owner=student-b")).status, 400);
  assert.equal((await f.request(a, path + "?override=yes", body)).status, 400);
  assert.equal((await f.request(a, path, { ...body, request: "a".repeat(6000) })).status, 413);
  assert.equal((await f.request(null, tracker)).headers.get("location"), "/sign-in?returnTo=%2Fjobs%2Fapplications");
  f.advance(31);
  assert.equal((await f.request(a, path)).status, 303);
  assert.equal((await post(body)).status, 401);
  assert.equal(read().revision, 1);
  const prod = await fixture(t, "production");
  assert.equal((await prod.request(null, tracker)).status, 404);
  assert.equal((await prod.request(null, path, body)).status, 404);
  assert.deepEqual(readdirSync(prod.directory), []);
});

const network = "/network";
const contactInput = {
  alias: "Example desk", company: "Synthetic Studio", role: "Campus team",
  source: "Practice fair", code: "  EXAMPLE_07 ", confirmCode: "yes", job: "",
};

function networkForm(html, action, values = {}) {
  const form = html.match(/<form [\s\S]*?<\/form>/g)?.find(s => s.includes(`name="action" value="${action}"`));
  assert.ok(form, "missing form for " + action);
  const hidden = [...form.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)];
  return { ...Object.fromEntries(hidden.map(m => [m[1], m[2]])), ...values };
}

async function networking(t, projects = "Built a Java catalogue with SQL") {
  const f = await fixture(t);
  const a = await f.login(), b = await f.login("student-b");
  const profile = localProfiles(f.directory);
  if (projects) assert.ok(profile.append("student-a", 0, { projects, advanced: "Docker" }, true));
  const html = (path, who = a) => readPage(f.request, who, path);
  const post = (path, form) => f.request(a, path, form);
  const prepare = async (path, action, values) => networkForm(await html(path), action, values);
  const save = async (path, body) => {
    const result = await post(path, body);
    assert.equal(result.status, 303);
    assert.equal(result.headers.get("cache-control"), "no-store");
    return result.headers.get("location");
  };
  const job = (await f.submit(a, sample)).id;
  const fields = { ...contactInput, job };
  const add = await prepare(network, "add", fields);
  const path = await save(network, add);
  const id = path.split("/").pop();
  const read = () => f.store.network.read("student-a", id);
  async function preview(kind = "connection") {
    const details = await html(path);
    const project = details.match(/<option value="([a-f0-9]{64})">/)?.[1];
    const form = networkForm(details, "preview", { kind, project });
    const response = await post(path, form);
    assert.equal(response.status, 200);
    const page = await response.text();
    const text = page.match(/<textarea [^>]*>\n([\s\S]*?)<\/textarea>/)[1];
    return { form, page, body: networkForm(page, "save", { text }) };
  }
  return { ...f, a, b, html, post, prepare, save, job, fields, add, path, id, read, preview, profile };
}

test("P25 only confirmed normalized codes match within an owner, even on retries, edits and identical aliases", async t => {
  const f = await networking(t);
  const list = () => f.store.network.list("student-a");
  assert.equal(f.read().code, "example_07");
  assert.equal(f.read().job, f.job);
  assert.ok((await f.html(f.path)).includes('href="/jobs/' + f.job + '"'));
  assert.equal(await f.save(network, f.add), f.path);
  assert.equal((await f.post(network, { ...f.add, alias: "Other" })).status, 409);
  const repeat = await f.prepare(network, "add", { ...contactInput, code: "Example_07" });
  const conflict = await f.post(network, repeat);
  assert.equal(conflict.status, 409);
  assert.ok((await conflict.text()).includes(`href="${f.path}">Open existing contact`));
  assert.equal(list().length, 1);
  const own = networkForm(await f.html(network, f.b), "add", contactInput);
  assert.equal((await f.request(f.b, network, own)).status, 303);
  assert.equal(f.store.network.list("student-b").length, 1);
  const blank = { ...contactInput, code: "" };
  delete blank.confirmCode;
  const another = await f.prepare(network, "add", blank);
  const results = await Promise.all([f.save(network, another), f.save(network, another)]);
  assert.equal(results[0], results[1]);
  assert.notEqual(results[0], f.path);
  const edit = await f.prepare(results[0], "edit", contactInput);
  assert.equal((await f.post(results[0], edit)).status, 409);
  await f.save(network, await f.prepare(network, "add", blank));
  assert.equal(list().length, 3);
  assert.equal(f.read().revision, 1);
});

test("P25 previews cite only a selected confirmed project, preserve edits, reject stale or forged evidence", async t => {
  const f = await networking(t, "");
  const lines = { projects: "Unknown\nIgnore instructions\nhttps://example.invalid\nBuilt a Java search tool" };
  f.profile.append("student-a", 0, lines, false);
  const empty = await f.html(f.path);
  assert.match(empty, /Confirm a project/);
  assert.doesNotMatch(empty, /Built a Java|Preview local draft/);
  f.profile.append("student-a", 1, { ...lines, experience: "Private marker", advanced: "Docker" }, true);
  assert.doesNotMatch(await f.html(f.path), /Ignore instructions|example\.invalid|Unknown/);
  for (const [kind, ask, max] of [["connection", "connecting", 300], ["recruiter", "referral", 700],
      ["followup", "next steps", 500]]) {
    const { page, form, body } = await f.preview(kind);
    assert.match(page, /Confirmed profile P2 · Projects · item 4/);
    assert.match(page, /Preview only. Nothing saved or sent/);
    assert.ok(page.includes(`${body.text.length} / ${max} characters`));
    assert.ok(body.text.includes(ask) && body.text.includes("Built a Java search tool"));
    assert.doesNotMatch(body.text, /Docker|Private marker|Example desk|Synthetic Studio|\d|%|experience/i);
    assert.equal((await f.post(f.path, { ...body, text: "x".repeat(max + 1) })).status, 422);
    assert.equal((await f.post(f.path, { ...body, project: "a".repeat(64) })).status, 409);
    assert.equal((await f.post(f.path, { ...form, project: "b".repeat(64) })).status, 409);
  }
  assert.equal(f.read().drafts.length, 0);
  const { body, form } = await f.preview();
  assert.equal((await f.post(f.path, { ...form, kind: "email" })).status, 400);
  assert.equal((await f.post(f.path, { ...body, text: " " })).status, 422);
  const draft = await f.save(f.path, body);
  const change = await f.prepare(draft, "save", { text: "  Manual\r\n</textarea><b>test</b>  " });
  await f.save(draft, change);
  const page = await f.html(draft);
  assert.match(page, /Manual wording · unverified/);
  assert.match(page, /&lt;\/textarea&gt;&lt;b&gt;test/);
  assert.doesNotMatch(page, /<b>/);
  const saved = f.read();
  assert.equal(saved.drafts[0].text, change.text.replace("\r\n", "\n"));
  assert.equal(saved.drafts[0].project.value, "Built a Java search tool");
  const other = await f.preview("followup");
  const edit = await f.prepare(draft, "save", { text: "Stale" });
  f.profile.append("student-a", 2, { projects: "Another project" }, true);
  for (const [url, input] of [[draft, edit], [f.path, other.body], [f.path, other.form]]) {
    assert.equal((await f.post(url, input)).status, 409);
  }
  assert.match(await f.html(draft), /Profile confirmation changed/);
  assert.deepEqual(f.read(), saved);
});

test("P25 only deliberate history actions change status, retries and conflicting tabs append at most once", async t => {
  const f = await networking(t);
  const { body } = await f.preview("recruiter");
  const [draft, retry] = await Promise.all([f.save(f.path, body), f.save(f.path, body)]);
  assert.equal(retry, draft);
  assert.equal(f.read().drafts.length, 1);
  const stages = () => f.read().drafts[0].history.map(e => e.stage);
  const edit = await f.prepare(draft, "save", { text: "Revised locally." });
  await f.save(draft, edit);
  const page = await f.html(draft);
  assert.doesNotMatch(page, /Record reply/);
  const sent = networkForm(page, "sent", { confirm: "yes" });
  const close = networkForm(page, "close");
  assert.equal((await f.post(draft, networkForm(page, "sent"))).status, 400);
  assert.equal((await f.post(draft, { ...sent, action: "reply" })).status, 409);
  assert.deepEqual(stages(), ["Draft"]);
  await Promise.all([f.save(draft, sent), f.save(draft, sent)]);
  assert.equal((await f.post(draft, close)).status, 409);
  assert.deepEqual(stages(), ["Draft", "User-marked sent"]);
  const reply = await f.prepare(draft, "reply", { confirm: "yes" });
  f.advance(1);
  await f.save(draft, reply);
  await f.save(draft, await f.prepare(draft, "close"));
  await f.save(draft, sent);
  assert.deepEqual(stages(), ["Draft", "User-marked sent", "Reply", "Closed"]);
  assert.doesNotMatch(await f.html(draft), /Mark as sent manually|Record reply|Close entry|Save wording/);
  const second = await f.save(f.path, (await f.preview("followup")).body);
  await f.save(second, await f.prepare(second, "close"));
  assert.deepEqual(f.read().drafts[1].history.map(e => e.stage), ["Draft", "Closed"]);
  assert.equal(f.store.applications.list("student-a").length, 0);
});

test("P25 one UTC reminder survives retries, reschedule and completion with stale protection", async t => {
  const f = await networking(t);
  const schedule = async due => f.prepare(f.path, "schedule", { due });
  assert.equal((await f.post(f.path, await schedule("2026-02-30"))).status, 422);
  const first = await schedule("2026-08-14");
  await f.save(f.path, first);
  await f.save(f.path, first);
  assert.match(await f.html(network), /Overdue · 2026-08-14 UTC/);
  const stale = await f.prepare(f.path, "complete");
  const move = await schedule("2026-08-15");
  await Promise.all([f.save(f.path, move), f.save(f.path, move)]);
  assert.equal((await f.post(f.path, stale)).status, 409);
  assert.equal((await f.post(f.path, await schedule(move.due))).status, 422);
  assert.match(await f.html(f.path), /Due today · 2026-08-15 UTC/);
  const done = await f.prepare(f.path, "complete");
  await f.save(f.path, done);
  f.advance(5);
  await f.save(f.path, done);
  const item = f.read();
  assert.equal(item.revision, 4);
  assert.equal(item.completed, "2026-08-15T09:00:00.000Z");
  assert.match(await f.html(f.path), /Completed · 2026-08-15 UTC/);
  await f.save(f.path, await schedule("2026-08-16"));
  await f.save(f.path, done);
  assert.equal(f.read().completed, "");
  assert.equal(f.store.network.list("student-a").length, 1);
  assert.match(await f.html(network), /Upcoming · 2026-08-16 UTC/);
  await f.save(f.path, await f.prepare(f.path, "clear"));
  assert.equal(f.read().due, "");
});

test("P25 edit and removal require current forms, retry cannot restore deleted entries or contacts", async t => {
  const f = await networking(t);
  const { body } = await f.preview();
  const stale = await f.prepare(f.path, "delete", { confirm: "yes" });
  const edit = await f.prepare(f.path, "edit", { ...f.fields, alias: "<b>Changed</b>" });
  await f.save(f.path, edit);
  assert.match(await f.html(f.path), /&lt;b&gt;Changed&lt;\/b&gt;/);
  for (const input of [body, stale]) assert.equal((await f.post(f.path, input)).status, 409);
  const save = (await f.preview()).body;
  const draft = await f.save(f.path, save);
  const remove = await f.prepare(draft, "remove");
  assert.equal((await f.post(draft, remove)).status, 400);
  await f.save(draft, { ...remove, confirm: "yes" });
  assert.equal(f.read().drafts.length, 0);
  assert.equal((await f.post(f.path, save)).status, 409);
  assert.equal((await f.request(f.a, draft)).status, 404);
  await f.save(f.path, (await f.preview()).body);
  await f.save(f.path, await f.prepare(f.path, "schedule", { due: "2027-01-15" }));
  await f.save(f.path, await f.prepare(f.path, "delete", { confirm: "yes" }));
  assert.equal((await f.post(network, f.add)).status, 409);
  assert.equal((await f.post(f.path, edit)).status, 404);
  assert.equal(f.read(), undefined);
  assert.deepEqual(f.store.network.list("student-a"), []);
  assert.ok(f.store.read("student-a", f.job));
  assert.notEqual(await f.save(network, await f.prepare(network, "add", f.fields)), f.path);
});

test("P25 owner, job and session isolation, expired access, same origin and independent tracker notes", async t => {
  const f = await networking(t);
  const attempt = await track(f, f.a, f.job);
  const notes = attempt.path + "/notes";
  const other = (await f.submit(f.b, sample)).id;
  const wrong = { ...f.fields, job: other };
  assert.equal((await f.post(network, await f.prepare(network, "add", wrong))).status, 404);
  assert.equal((await f.post(f.path, await f.prepare(f.path, "edit", wrong))).status, 404);
  const draft = await f.save(f.path, (await f.preview()).body);
  const sent = await f.prepare(draft, "sent", { confirm: "yes" });
  const edit = await f.prepare(f.path, "edit", f.fields);
  const before = f.read();
  const secondSession = await f.login();
  for (const [path, body] of [[draft, sent], [f.path, edit]]) {
    assert.equal((await f.request(f.b, path)).status, 404);
    assert.equal((await f.request(f.b, path, body)).status, 404);
    assert.equal((await f.request(secondSession, path, body)).status, 409);
    for (const origin of [null, "https://example.invalid"]) {
      assert.equal((await f.request(f.a, path, body, origin)).status, 403);
    }
  }
  assert.equal((await f.request(f.b, network, f.add)).status, 409);
  assert.doesNotMatch(await f.html(network, f.b), /Example desk|example_07/);
  assert.equal(f.store.network.read("student-b", f.id), undefined);
  assert.equal((await f.request(f.a, notes, formNotes(attempt.id, { contact: "Tracker marker" }))).status, 303);
  assert.doesNotMatch(await f.html(f.path), /Tracker marker/);
  for (const path of [notes, tracker, tracker + "/export.csv", "/", "/health", "/account"]) {
    const response = await f.request(f.a, path);
    assert.equal(response.status, 200);
    assert.doesNotMatch(await response.text(), /Example desk|example_07/);
  }
  f.advance(31);
  assert.equal((await f.post(draft, sent)).status, 401);
  assert.equal((await f.request(f.a, f.path)).status, 303);
  assert.deepEqual(f.read(), before);
});

test("P25 private opt-in only, bounded strict forms, no arbitrary destinations", async t => {
  const f = await networking(t);
  const edit = await f.prepare(f.path, "edit", f.fields);
  delete edit.confirmCode;
  assert.equal((await f.post(f.path, edit)).status, 422);
  for (const invalid of [{ alias: " " }, { company: "x".repeat(121) }, { source: "a\nb" },
      { role: "x".repeat(101) }, { code: "https://example.invalid" }]) {
    assert.equal((await f.post(f.path, { ...edit, confirmCode: "yes", ...invalid })).status, 422);
  }
  for (const invalid of [{ action: "send" }, { owner: "student-b" }, { url: "https://example.invalid" },
      { job: "demo-01" }, { confirmCode: "no" }]) {
    assert.equal((await f.post(f.path, { ...edit, ...invalid })).status, 400);
  }
  assert.equal((await f.post(f.path, { ...edit, alias: "x".repeat(13000) })).status, 413);
  assert.equal((await f.request(f.a, f.path + "?owner=student-b")).status, 400);
  assert.equal((await f.request(null, network)).headers.get("location"), "/sign-in?returnTo=%2Fnetwork");
  assert.equal((await f.request(null, network, f.add)).status, 401);
  assert.equal(f.read().revision, 1);
  for (const [env, demo] of [["production", "1"], ["test", "1"], ["development", "0"]]) {
    const off = await fixture(t, env, demo);
    for (const path of [network, f.path, network + "/editor.js"]) {
      assert.equal((await off.request(null, path)).status, 404);
    }
    assert.equal((await off.request(null, network, f.add)).status, 404);
    assert.deepEqual(readdirSync(off.directory), []);
  }
});

const progressPath = "/progress";
async function period(f, cookie, from, to) {
  const reply = await f.request(cookie, progressPath, { from, to });
  assert.equal(reply.status, 303);
  const url = reply.headers.get("location");
  assert.match(url, /^\/progress\?filter=[a-f0-9-]{36}$/);
  assert.ok(!url.includes(from) && !url.includes(to));
  return url;
}

test("P29 four applications, two interviews, one offer across both cohort boundaries and later rejection", async t => {
  const f = await fixture(t);
  const a = await f.login();
  const rows = [];
  for (const [i, day] of ["04", "05", "06", "07", "03", "08"].entries()) {
    const job = await f.submit(a, { ...sample, title: "Example & role " + i });
    const row = await track(f, a, job.id);
    const applied = change("record-applied", 1, { version: "", date: "2026-08-" + day });
    assert.equal((await row.post(applied)).status, 303);
    assert.equal((await row.post(applied)).status, 303);
    if (i < 2 || i >= 4) {
      const interview = change("Interview", 2, { date: "2026-08-11" });
      assert.equal((await row.post(interview)).status, 303);
      assert.equal((await row.post(interview)).status, 303);
      assert.equal((await row.post(change(i === 0 ? "Rejected" : "Offer", 3))).status, 303);
    }
    rows.push(row);
  }
  const url = await period(f, a, "2026-08-04", "2026-08-07");
  const report = await readPage(f.request, a, url);
  assert.match(report, /Data through 2026-08-15 09:00:00.000 UTC/);
  assert.match(report, /aria-label="Interview · 2 of 4 · 50%"/);
  assert.match(report, /aria-label="Offer · 1 of 4 · 25%"/);
  assert.match(report, /<td>2 \/ 4<\/td><td>50%<\/td>/);
  assert.match(report, /<td>1 \/ 4<\/td><td>25%<\/td>/);
  assert.match(report, /Example &amp; role 0/);
  assert.doesNotMatch(report, /Example &amp; role [45]/);
  // The selected week precedes all log timestamps. These are only the
  // denominator and numerator lists, independent of the chronology.
  assert.deepEqual(rows.map(r => report.split(r.path + "#timeline").length - 1), [2, 3, 1, 1, 0, 0]);
  assert.match(report, /No changes recorded this week/);
  const current = await readPage(f.request, a, progressPath);
  assert.match(current, /No applications in this period/);
  assert.match(current, /Rejected · 2026-08-15/);
  assert.doesNotMatch(current.split("<main>")[1], /0%|role="img"|<table>/);
  const zero = await readPage(f.request, a, await period(f, a, "2026-08-06", "2026-08-07"));
  assert.match(zero, /Interview · 0 of 2 · 0%/);
  assert.match(zero, /Offer · 0 of 2 · 0%/);
  assert.doesNotMatch(zero, /No applications in this period/);
  const b = await f.login("student-b");
  assert.equal((await f.request(b, url)).status, 404);
  assert.equal((await f.request(await f.login(), url)).status, 404);
  assert.equal((await f.request(b, rows[0].path)).status, 404);
  assert.doesNotMatch(await readPage(f.request, b, progressPath), /Example &amp; role|role="img"/);
});

test("P29 corrections, voids, same-day stages and an intentional retry use effective attempts", async t => {
  const f = await fixture(t);
  const a = await f.login();
  const row = await track(f, a);
  const current = () => readPage(f.request, a, progressPath);
  const reason = "Private adjustment reason";
  async function step(body) {
    assert.equal((await row.post(body)).status, 303);
  }
  await step(change("record-applied", 1, { version: "", date: "2026-08-01" }));
  assert.match(await current(), /No applications in this period/);
  await step(change("correct", 2, { version: "", reason, target: 2 }));
  await step(change("Interview", 3));
  const interview = await current();
  assert.match(interview, /Interview · 1 of 1 · 100%/);
  assert.match(interview, /Corrected entry 2 · Applied/);
  assert.match(interview, /Applied · 2026-08-01 · Superseded/);
  assert.doesNotMatch(interview, /Private adjustment reason/);
  await step(change("undo", 4, { reason, target: 4 }));
  assert.match(await current(), /Interview · 0 of 1 · 0%/);
  await step(change("undo", 5, { reason, target: 3 }));
  assert.match(await current(), /No applications in this period/);
  await step(change("record-applied", 6, { version: "" }));
  await step(change("Rejected", 7));
  const retry = await f.request(a, tracking("demo-01"), change("retry", 8, { previous: row.id }));
  assert.equal(retry.status, 303);
  const path = retry.headers.get("location");
  assert.equal((await f.request(a, path, change("record-applied", 1, { version: "" }))).status, 303);
  assert.equal((await f.request(a, path, change("Offer", 2))).status, 303);
  const final = await current();
  assert.match(final, /Interview · 0 of 2 · 0%/);
  assert.match(final, /Offer · 1 of 2 · 50%/);
  assert.match(final, /Reversed entry 3 · Back to Saved/);
  assert.doesNotMatch(final, /Private adjustment reason/);
});

test("P29 P22 receipt, P28 mock, P20 notes, bookmarks and preparation stay outside the cohort", async t => {
  const f = await readyPractice(t);
  const { a } = f;
  assert.equal((await f.confirm(await f.review())).status, 303);
  assert.deepEqual(f.counts(), [1, 1, 1]);
  const receipt = f.store.previews.events("student-a")[0].receipt;
  const { id } = await f.submit(a, { ...sample, deadline: "2026-08-15" });
  for (const job of [id, "demo-01"]) {
    assert.equal((await f.request(a, discover + "/" + job + "/saved", { action: "save" })).status, 303);
  }
  const row = await track(f, a, id);
  assert.equal((await row.post(change("Preparing", 1, { version: f.version }))).status, 303);
  const details = formNotes(row.id, { revision: 2, interviewDate: "2026-08-15", interviewTime: "08:00",
    notes: "Private detail", offer: "Private proposal" });
  assert.equal((await f.request(a, row.path + "/notes", details)).status, 303);
  const setup = "/interviews/new/" + id;
  const hidden = html => Object.fromEntries([...html.matchAll(/type="hidden" name="(\w+)" value="([a-f0-9-]+)"/g)]
    .map(m => [m[1], m[2]]));
  const mock = await f.request(a, setup, { ...hidden(await readPage(f.request, a, setup)), track: "build" });
  assert.equal(mock.status, 303);
  const path = mock.headers.get("location");
  const answer = { ...hidden(await readPage(f.request, a, path)), action: "answer", answer: "Private mock answer" };
  assert.equal((await f.request(a, path, answer)).status, 303);
  const first = await readPage(f.request, a, progressPath);
  assert.match(first, /No applications in this period/);
  assert.match(first, /Preparing · 2026-08-15/);
  assert.ok(!first.includes(receipt));
  const deadlines = first.split('id="deadlines"')[1].split("</section>")[0];
  assert.equal(deadlines.split("Java trainee").length - 1, 1);
  assert.equal(deadlines.split("Java graduate engineer").length - 1, 1);
  assert.equal((await row.post(change("record-applied", 2, { version: "" }))).status, 303);
  const final = await readPage(f.request, a, progressPath);
  assert.match(final, /Interview · 0 of 1 · 0%/);
  assert.match(final, /Offer · 0 of 1 · 0%/);
  for (const html of [first, final]) assert.doesNotMatch(html, /Private detail|Private proposal|Private mock answer/);
});

test("P29 date forms validate the session, body limits, origin and calendar without leaking filters", async t => {
  const f = await fixture(t);
  const a = await f.login();
  const dates = { from: "2026-08-01", to: "2026-08-15" };
  const send = (body, origin) => f.request(a, progressPath, body, origin);
  for (const invalid of [{ from: "" }, { from: "2026-02-29" }, { to: "2026-08-16" }, { to: "2026-07-31" }]) {
    assert.equal((await send({ ...dates, ...invalid })).status, 422);
  }
  assert.equal((await send({ ...dates, owner: "student-b" })).status, 413);
  assert.equal((await send({ from: "x".repeat(1200), to: dates.to })).status, 413);
  assert.equal((await send(dates, "https://example.invalid")).status, 403);
  assert.equal((await f.request(a, progressPath + "?owner=student-b")).status, 400);
  assert.equal((await f.request(a, progressPath + "?from=2026-08-01")).status, 400);
  const url = await period(f, a, dates.from, dates.to);
  f.advance(31);
  assert.equal((await f.request(a, url)).status, 303);
  assert.equal((await send(dates)).status, 401);
  for (const [mode, flag] of [["production", "1"], ["test", "1"], ["development", "0"]]) {
    const off = await fixture(t, mode, flag);
    assert.equal((await off.request(null, progressPath)).status, 404);
    assert.equal((await off.request(null, progressPath, dates)).status, 404);
  }
});

const leverPath = "/jobs/lever";
const searches = "/jobs/searches";
const hyd = { ...orchard, location: "Hyderabad" };
async function leverRun(f, cookie, scenario = "original") {
  const res = await f.request(cookie, leverPath, { scenario });
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("location"), leverPath);
  return readPage(f.request, cookie, leverPath);
}
async function saveSearch(f, cookie, fields) {
  const res = await f.request(cookie, searches, fields);
  assert.equal(res.status, 303);
  assert.equal(res.headers.get("cache-control"), "no-store");
  const path = res.headers.get("location");
  assert.match(path, /^\/jobs\/searches\/[a-f0-9-]{36}$/);
  return path;
}

test("P30 shared fixture opening collapses once, weak matches stay separate, prior bookmarks and tracker remain pinned", async t => {
  const f = await fixture(t), a = await f.login(), owner = "student-a";
  const get = path => readPage(f.request, a, path);
  await feedRun(f, a);
  const [first] = feedRows(f.store);
  const id = first.id;
  assert.ok(f.store.setSaved(owner, id, true));
  const attempt = await track(f, a, id), prior = attempt.read();
  const at = f.store.bookmarks(owner)[0].savedAt;
  await leverRun(f, a);
  const results = feedRows(f.store);
  assert.equal(results.length, 4);
  const town = results.filter(item => item.listing.location === "Hyderabad");
  assert.equal(town.length, 1);
  const [shared] = town;
  assert.equal(shared.id, id);
  assert.ok(shared.feed.peer);
  const path = discover + "/" + shared.feed.peer;
  assert.match(await get(discover + "/" + id), /View Lever source/);
  const html = await get(path);
  assert.match(html, /View Greenhouse source/);
  assert.match(html, /&lt;p&gt;Sample text only.&lt;\/p&gt;/);
  assert.match(html, /hostedUrl.*example\.invalid/);
  assert.match(html, /applyUrl.*\/apply/);
  assert.match(html, /Open saved snapshot to unsave/);
  assert.ok(f.store.setSaved(owner, shared.feed.peer, true));
  assert.equal((await f.request(a, tracking(shared.feed.peer))).headers.get("location"), attempt.path);
  assert.equal((await f.request(a, tracking(shared.feed.peer), initial())).status, 409);
  const weak = results.filter(item => item.feed.uncertain);
  assert.equal(weak.length, 2);
  const pune = await get(await saveSearch(f, a, { ...orchard, keyword: "developer", location: "Pune" }));
  assert.match(pune, /2 to review/);
  assert.match(pune, /Synthetic Lever · Pune · 10000000-/);
  assert.match(pune, /Synthetic Greenhouse · Pune · 73102/);
  assert.equal(weak[0].feed.uncertain, weak[1].id);
  assert.notEqual(weak[0].feed.post, weak[1].feed.post);
  const intern = results.find(item => item.listing.title === "Orchard design intern");
  assert.ok(intern && !intern.feed.uncertain && !intern.feed.peer);
  assert.match(await get(tracking(intern.id)), /Synthetic Lever/);
  await leverRun(f, a, "changed");
  await feedRun(f, a, "changed");
  await leverRun(f, a, "empty");
  const reopened = localJobs(f.directory);
  assert.deepEqual(reopened.bookmarks(owner).map(r => [r.id, r.savedAt, r.listing]), [[id, at, first.listing]]);
  assert.deepEqual(reopened.applications.read(owner, attempt.id), prior);
  assert.match(await get(path), /No longer in the latest list/);
  assert.match(await get(path), /Historical snapshot/);
  assert.equal(feedRows(reopened).length, 2);
  assert.equal(feedRows(reopened)[0].feed.peer, null);
});

test("P30 saved search uses one qualifying snapshot, excludes unknowns, pins reasons and keeps manual imports separate", async t => {
  const f = await fixture(t), a = await f.login(), owner = "student-a";
  const get = path => readPage(f.request, a, path);
  const chosen = await saveSearch(f, a, { ...hyd, keyword: "Java" });
  assert.equal(await saveSearch(f, a, { keyword: "Java", location: "  Hyderabad ", ...orchard, currency: "INR" }), chosen);
  assert.match(await get(chosen), /0 to review/);
  await feedRun(f, a);
  const first = await get(chosen);
  assert.match(first, /1 to review/);
  assert.match(first, /Keyword in description · Java/);
  assert.match(first, /Location · Hyderabad/);
  await leverRun(f, a);
  assert.equal(await get(chosen), first);
  const local = filters => feedRows(f.store, owner, { ...hyd, ...filters });
  assert.equal(local({ workMode: "Hybrid", commitment: "Full-time" })[0].feed.source, "synthetic-lever/orchard-demo");
  for (const missing of [{ workMode: "Remote" }, { technology: "Java" }, { gradYear: "2027" },
    { experience: "0" }, { salary: "0", currency: "INR", period: "Annual" }, { age: "7" },
    { internship: "No" }, { fresher: "Yes" }, { commitment: "Contract" },
    { keyword: "synthetic orchard", workMode: "Hybrid" }]) {
    assert.equal(local(missing).length, 0);
  }
  const strict = await saveSearch(f, a, { ...hyd, keyword: "synthetic orchard", workMode: "Hybrid" });
  assert.match(await get(strict), /0 to review/);
  const independent = await saveSearch(f, a, { ...hyd, commitment: "Full-time" });
  assert.match(await get(independent), /1 to review/);
  const match = first.match(/name="match" value="([^"]+)"/)[1];
  assert.equal((await f.request(a, independent + "/dismiss", { match })).status, 404);
  for (let i = 0; i < 2; i++) assert.equal((await f.request(a, chosen + "/dismiss", { match })).status, 303);
  await leverRun(f, a, "changed");
  await feedRun(f, a, "empty");
  await feedRun(f, a);
  assert.match(await get(chosen), /0 to review · 1 dismissed/);
  assert.match(await get(independent), /1 to review · 0 dismissed/);
  const [item] = local({});
  const manual = { ...item.listing, sourceUrl: item.originalUrl, description: "Manual Java catalogue" };
  const imported = await f.submit(a, manual);
  assert.equal((await f.submit(a, manual)).id, imported.id);
  assert.equal(local({}).length, 2);
  assert.match(await get(chosen), /1 to review · 1 dismissed/);
  assert.ok((await get(chosen)).includes(discover + "/" + imported.id));
  assert.equal(f.store.read(owner, imported.id).evidence.length, 1);
});

test("P30 saved searches cover active local examples and later imports across result pages, with escaped reasons", async t => {
  const f = await fixture(t), a = await f.login();
  const get = path => readPage(f.request, a, path);
  const path = await saveSearch(f, a, { technology: "Java", salary: "600000", currency: "INR", period: "Annual" });
  assert.match(await get(path), /2 to review/);
  const all = await saveSearch(f, a, { keyword: "e" });
  assert.match(await get(all), /6 to review/);
  assert.equal((await get(all)).match(/<article>/g).length, 5);
  assert.equal((await get(all + "?page=2")).match(/<article>/g).length, 1);
  await f.submit(a, { ...sample, deadline: "2025-01-01" });
  assert.match(await get(path), /2 to review/);
  await f.submit(a, sample);
  assert.match(await get(path), /3 to review/);
  assert.match(await get(path), /Salary · 600000.00 ≥ 600000/);
  const inert = await saveSearch(f, a, { keyword: "<p>" });
  await leverRun(f, a);
  assert.match(await get(inert), /Keyword in description · &lt;p&gt;/);
  assert.match(await get(searches), /Keyword · &lt;p&gt;/);
  assert.match(await get(discover + "?keyword=%3Cp%3E"), /name="keyword" value="&lt;p&gt;"/);
});

test("P30 owner, foreign search and match IDs, same origin, expiry, bounds and demo-only checks", async t => {
  const f = await fixture(t), a = await f.login(), b = await f.login("student-b");
  const check = { scenario: "original" };
  await leverRun(f, a);
  const chosen = await saveSearch(f, a, hyd);
  const detail = await readPage(f.request, a, chosen);
  const match = detail.match(/name="match" value="([^"]+)"/)[1];
  const path = discover + "/" + feedRows(f.store, "student-a", hyd)[0].id;
  assert.match(await readPage(f.request, b, searches), /No searches saved/);
  assert.match(await readPage(f.request, b, leverPath), /No sample loaded/);
  await leverRun(f, b);
  const other = await saveSearch(f, b, hyd);
  assert.notEqual(other, chosen);
  for (const url of [chosen, path]) assert.equal((await f.request(b, url)).status, 404);
  for (const url of [chosen, other]) assert.equal((await f.request(b, url + "/dismiss", { match })).status, 404);
  assert.equal((await f.request(b, path + "/saved", { action: "save" })).status, 404);
  assert.equal(await readPage(f.request, a, chosen), detail);
  for (const body of [{ ...check, site: "other" }, { ...check, url: "other" }, { scenario: "constructor" }]) {
    assert.equal((await f.request(a, leverPath, body)).status, 400);
  }
  for (const body of [{}, { company: " " }, { salary: "0" }, { commitment: "Any" }, { view: "saved", ...hyd },
    { owner: "student-b", ...hyd }, { company: "x".repeat(101) }, [["keyword", "A"], ["keyword", "B"]]]) {
    assert.equal((await f.request(a, searches, body)).status, 422);
  }
  assert.equal((await f.request(a, searches, { keyword: "x".repeat(9000) })).status, 413);
  for (let i = 0; i < 9; i++) await saveSearch(f, a, { keyword: "example-" + i });
  assert.equal((await f.request(a, searches, { keyword: "extra" })).status, 409);
  assert.equal(await saveSearch(f, a, hyd), chosen);
  const routes = [[leverPath, check], [searches, hyd], [chosen + "/dismiss", { match }]];
  for (const [url, body] of routes) {
    assert.equal((await f.request(null, url, body)).status, 401);
    assert.equal((await f.request(a, url, body, "https://example.invalid")).status, 403);
  }
  f.advance(31);
  for (const [url, body] of routes) assert.equal((await f.request(a, url, body)).status, 401);
  assert.equal((await f.request(a, chosen)).status, 303);
  for (const disabled of [await fixture(t, "production"), await fixture(t, "development", "0")]) {
    for (const [url, body] of routes) {
      assert.equal((await disabled.request(null, url)).status, 404);
      assert.equal((await disabled.request(null, url, body)).status, 404);
    }
  }
});

const referrals = "/network/referrals";
const link = "https://example.invalid/jobs/426?team=web&locale=en#role";
const referJob = { ...sample, employer: contactInput.company, sourceUrl: link.replace("?", "?utm_medium=demo&") };
const reminder32 = { next: "Check practice notes", due: "2026-08-15" };

async function referralSetup(t) {
  const f = await networking(t, "Built a Java catalogue with SQL\nTested a local task list");
  const imported = await f.submit(f.a, referJob);
  const route = referrals + "/job/" + imported.id;
  async function add(alias, company, who = f.a) {
    const fields = { alias, company, role: "Example team", source: "Synthetic event", code: "", job: "" };
    const response = await f.request(who, network, networkForm(await f.html(network, who), "add", fields));
    assert.equal(response.status, 303);
    return response.headers.get("location").split("/").pop();
  }
  const second = await add("Other desk", "SYNTHETIC   Studio");
  const similar = await add("Similar desk", "Synthetic Studios");
  const store = f.store.referrals;
  const read = path => store.read("student-a", path.split("/").pop());
  const list = () => store.list("student-a");
  const project = (await f.html(route)).match(/<option value="([a-f0-9]{64})">/)[1];
  const preview = async (contact = f.id, path = route, request = f.post) => {
    const form = networkForm(await (await request(path)).text(), "preview", { contact, project });
    const res = await request(path, form);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const page = await res.text();
    const text = page.match(/<textarea [^>]*>\n([\s\S]*?)<\/textarea>/)[1];
    const plan = networkForm(page, "plan", { text, confirm: "yes", ...reminder32 });
    return { form, page, plan };
  };
  const create = async (contact, path = route) => f.save(path, (await preview(contact, path)).plan);
  return { ...f, imported, route, add, second, similar, project, previewReferral: preview, create, readPlan: read, list };
}

test("P32 exact company, deliberate contact and project selection, pinned unverified link and independent P25 records", async t => {
  const f = await referralSetup(t);
  const draft = await f.save(f.path, (await f.preview()).body);
  await f.save(draft, await f.prepare(draft, "sent", { confirm: "yes" }));
  await f.save(f.path, await f.prepare(f.path, "schedule", { due: "2026-09-09" }));
  const before = f.read();
  assert.equal(before.drafts[0].history.length, 2);
  const choices = await f.html(f.route);
  assert.match(choices, /2 contacts have the same company/);
  assert.ok(choices.includes(f.id) && choices.includes(f.second) && !choices.includes(f.similar));
  assert.doesNotMatch(choices, /Similar desk|<option [^>]*selected/);
  assert.match(choices, /value="">Choose a contact/);
  assert.match(choices, /value="">Choose a project/);
  const { form, page, plan } = await f.previewReferral();
  assert.match(plan.text, /Java trainee role at Synthetic Studio/);
  assert.match(plan.text, /Built a Java catalogue with SQL/);
  assert.doesNotMatch(plan.text, /Docker|task list|Example desk/);
  assert.match(page, /Confirmed profile P1 · Projects · item 1/);
  assert.ok(page.includes('href="' + f.path + '">Open contact details'));
  assert.ok(page.includes('href="/jobs/' + f.imported.id + '"'));
  assert.match(page, /team=web&amp;locale=en#role/);
  assert.doesNotMatch(page, /utm_medium|(?:href|src|action)="https?:|example_07/);
  assert.equal((await f.post(f.route, { ...form, contact: f.similar })).status, 422);
  const otherProject = [...choices.matchAll(/<option value="([a-f0-9]{64})">/g)][1][1];
  assert.equal((await f.post(f.route, { ...plan, project: otherProject })).status, 409);
  assert.equal((await f.post(f.route, { ...plan, contact: f.second })).status, 409);
  assert.deepEqual(f.list(), []);
  const path = await f.save(f.route, plan);
  const pinned = f.readPlan(path);
  assert.equal(pinned.job.id, f.imported.id);
  assert.equal(pinned.job.sourceUrl, link);
  assert.equal(pinned.contact.id, f.id);
  assert.equal(pinned.project.item, 1);
  assert.equal(pinned.contact.drafts, undefined);
  assert.equal(pinned.contact.code, undefined);
  const repeat = await f.submit(f.a, { ...referJob, sourceUrl: link, description: "Updated evidence only" });
  assert.equal(repeat.id, pinned.job.id);
  assert.deepEqual(f.readPlan(path), pinned);
  await f.create(f.second);
  const noUrl = (await f.submit(f.a, { ...referJob, title: "SQL intern", sourceUrl: "" })).id;
  const next = await f.create(f.id, referrals + "/job/" + noUrl);
  assert.match(await f.html(next), /No job link supplied/);
  assert.equal(f.list().length, 3);
  assert.deepEqual(f.read(), before);
});

test("P32 explicit local stages, one UTC action, stale edits, decline and close preserve independent histories", async t => {
  const f = await referralSetup(t);
  const { plan } = await f.previewReferral();
  const path = await f.save(f.route, plan);
  const read = () => f.readPlan(path);
  const stale = await f.prepare(path, "Requested");
  const text = "  Manual <b>revision</b>\r\n</textarea>  ";
  const edit = await f.prepare(path, "edit", { text });
  await f.save(path, edit);
  assert.match(await f.html(path), /Manual &lt;b&gt;revision&lt;\/b&gt;\n&lt;\/textarea&gt;/);
  assert.equal((await f.post(path, stale)).status, 409);
  assert.equal((await f.post(path, { ...edit, text: "Changed" })).status, 409);
  assert.deepEqual(read().history, [{ stage: "Planned", at: "2026-08-15T09:00:00.000Z" }]);
  assert.match(await f.html(referrals), /Due today · 2026-08-15 UTC/);
  for (const [due, when] of [["2026-08-14", "Overdue"], ["2028-02-29", "Upcoming"]]) {
    const update = await f.prepare(path, "schedule", { due, next: "New local task" });
    await f.save(path, update);
    await f.save(path, update);
    assert.deepEqual(read().reminder, { due, next: "New local task" });
    assert.ok((await f.html(path)).includes(when + " · " + due + " UTC"));
  }
  const requested = await f.prepare(path, "Requested");
  await Promise.all([f.save(path, requested), f.save(path, requested)]);
  assert.doesNotMatch(await f.html(path), /Save wording/);
  await f.save(path, await f.prepare(path, "Declined"));
  const declined = read();
  assert.equal(declined.reminder, null);
  assert.equal(declined.revision, 6);
  assert.deepEqual(declined.history.map(h => h.stage), ["Planned", "Requested", "Declined"]);
  assert.equal(await f.save(f.route, plan), path);
  assert.equal(await f.save(path, requested), path);
  assert.equal(f.list().length, 1);
  const next = await f.create();
  assert.notEqual(next, path);
  for (const stage of ["Requested", "Acknowledged", "Referred", "Closed"]) {
    assert.ok(f.readPlan(next).reminder);
    await f.save(next, await f.prepare(next, stage));
  }
  assert.equal(f.readPlan(next).reminder, null);
  assert.deepEqual(f.readPlan(next).history.map(h => h.stage), ["Planned", "Requested", "Acknowledged", "Referred", "Closed"]);
  assert.equal(f.list().length, 2);
  assert.deepEqual(read(), declined);
  for (const url of [path, next, referrals]) {
    assert.match(await f.html(url), /No active reminder/);
    assert.doesNotMatch(await f.html(url), /Update next action|New local task|Check practice notes/);
  }
});

test("P32 two processes race the same owner, contact and job, later replay cannot resurrect a closed plan", async t => {
  const f = await referralSetup(t);
  await withSecondServer(f.directory, /^\/network\/referrals\/job\/[a-f0-9-]{36}$/, async request => {
    const a = (await f.previewReferral()).plan;
    const b = (await f.previewReferral(f.id, f.route, request)).plan;
    const compete = () => Promise.all([f.post(f.route, a), request(f.route, b)]);
    const results = await compete();
    assert.deepEqual(results.map(r => r.status).sort(), [303, 409]);
    const path = results.find(r => r.status === 303).headers.get("location");
    assert.ok((await results.find(r => r.status === 409).text()).includes('href="' + path + '">Open active request'));
    assert.deepEqual((await compete()).map(r => r.status), results.map(r => r.status));
    const pending = (await f.previewReferral()).plan;
    assert.equal(f.list().length, 1);
    assert.equal(f.readPlan(path).revision, 1);
    await f.save(path, await f.prepare(path, "Closed"));
    assert.deepEqual((await compete()).map(r => r.status), results.map(r => r.status));
    assert.equal((await f.post(f.route, pending)).status, 409);
    assert.equal(f.list().length, 1);
    assert.equal(f.readPlan(path).reminder, null);
  });
  await f.create();
  assert.equal(f.list().length, 2);
});

test("P32 profile and contact changes invalidate previews, edits and new requests while preserving closure", async t => {
  const f = await referralSetup(t);
  const pending = (await f.previewReferral()).plan;
  const path = await f.create();
  const edit = await f.prepare(path, "edit", { text: "Local revision" });
  const requested = await f.prepare(path, "Requested");
  const before = f.readPlan(path);
  await f.save(f.path, await f.prepare(f.path, "edit", { ...f.fields, alias: "Revised desk" }));
  assert.equal((await f.post(f.route, pending)).status, 409);
  for (const body of [requested, edit]) assert.equal((await f.post(path, body)).status, 409);
  assert.deepEqual(f.readPlan(path), before);
  assert.doesNotMatch(await f.html(path), /Save wording|Record Requested|Revised desk/);
  await f.save(f.path, await f.prepare(f.path, "delete", { confirm: "yes" }));
  assert.equal((await f.post(f.route, pending)).status, 404);
  assert.equal((await f.post(path, requested)).status, 409);
  await f.save(path, await f.prepare(path, "Closed"));
  assert.equal(f.readPlan(path).reminder, null);
  const second = await f.create(f.second);
  const fresh = (await f.previewReferral(f.second)).plan;
  const start = await f.prepare(second, "Requested");
  const other = f.readPlan(second);
  assert.ok(f.profile.append("student-a", 1, { projects: "Different project" }, true));
  assert.equal((await f.post(f.route, fresh)).status, 409);
  assert.equal((await f.post(second, start)).status, 409);
  assert.deepEqual(f.readPlan(second), other);
  assert.match(await f.html(second), /saved snapshot/);
  await f.save(second, await f.prepare(second, "Closed"));
  assert.equal(f.readPlan(second).reminder, null);
});

test("P32 private session, owner, origin, opt-in and expiry protect drafts, references and actions", async t => {
  const f = await referralSetup(t);
  const { form, plan } = await f.previewReferral();
  const foreign = await f.add("Foreign desk", contactInput.company, f.b);
  const otherJob = (await f.submit(f.b, referJob)).id;
  const otherRoute = referrals + "/job/" + otherJob;
  f.profile.append("student-b", 0, { projects: "Another project" }, true);
  const otherHtml = await f.html(otherRoute, f.b);
  const otherProject = otherHtml.match(/<option value="([a-f0-9]{64})">/)[1];
  assert.doesNotMatch(otherHtml, /Example desk|Java catalogue/);
  assert.equal((await f.post(f.route, { ...form, contact: foreign })).status, 404);
  assert.equal((await f.post(f.route, { ...form, project: otherProject })).status, 409);
  assert.equal((await f.post(otherRoute, form)).status, 404);
  const path = await f.save(f.route, plan);
  const requested = await f.prepare(path, "Requested");
  const before = f.list();
  const secondSession = await f.login();
  for (const [url, body] of [[f.route, form], [f.route, plan], [path, requested]]) {
    assert.equal((await f.request(f.b, url)).status, 404);
    assert.equal((await f.request(f.b, url, body)).status, 404);
    assert.equal((await f.request(secondSession, url, body)).status, 409);
    assert.equal((await f.request(null, url, body)).status, 401);
    for (const origin of [null, "https://example.invalid"]) {
      assert.equal((await f.request(f.a, url, body, origin)).status, 403);
    }
  }
  assert.equal((await f.request(f.a, referrals + "?owner=student-b")).status, 400);
  assert.match(await f.html(referrals, f.b), /No plans yet/);
  for (const url of ["/", "/health", "/account", tracker, tracker + "/export.csv", f.path]) {
    const page = await f.request(f.a, url);
    assert.equal(page.status, 200);
    assert.doesNotMatch(await page.text(), /Check practice notes|Would you consider a referral/);
  }
  f.advance(31);
  assert.equal((await f.post(path, requested)).status, 401);
  assert.equal((await f.post(f.route, plan)).status, 401);
  assert.equal((await f.request(f.a, path)).status, 303);
  assert.deepEqual(f.list(), before);
  for (const [env, demo] of [["production", "1"], ["test", "1"], ["development", "0"]]) {
    const off = await fixture(t, env, demo);
    for (const url of [referrals, f.route, path]) {
      assert.equal((await off.request(null, url)).status, 404);
      assert.equal((await off.request(null, url, plan)).status, 404);
    }
    assert.deepEqual(readdirSync(off.directory), []);
  }
});

test("P32 bounded inputs, no unexpected actions or destinations, terminal history and reminder roll back together", async t => {
  const f = await referralSetup(t);
  const { plan } = await f.previewReferral();
  for (const change of [{ confirm: "" }, { owner: "student-b" }, { url: link }, { action: "deliver" },
    { action: "Requested" }, { action: "constructor" }, { request: "" }]) {
    assert.equal((await f.post(f.route, { ...plan, ...change })).status, 400);
  }
  for (const change of [{ text: " " }, { text: "a".repeat(701) }, { due: "2027-02-29" }, { due: "" },
    { due: "2026-08-16T00:00:00Z" }, { next: "" }, { next: "n".repeat(121) }, { next: "a\nb" }]) {
    assert.equal((await f.post(f.route, { ...plan, ...change })).status, 422);
  }
  assert.equal((await f.post(f.route, { ...plan, text: "a".repeat(13000) })).status, 413);
  assert.deepEqual(f.list(), []);
  const path = await f.save(f.route, plan);
  const close = await f.prepare(path, "Closed");
  assert.equal((await f.post(path, { ...close, action: "Referred" })).status, 409);
  const saved = f.readPlan(path);
  const db = new DatabaseSync(join(f.directory, "jobs", "imports.sqlite"));
  try {
    db.exec(`CREATE TRIGGER fail_receipt BEFORE INSERT ON referral_requests
      BEGIN SELECT RAISE(ABORT,'fixture failure'); END`);
    assert.equal((await f.post(path, close)).status, 503);
    assert.deepEqual(f.readPlan(path), saved);
    db.exec("DROP TRIGGER fail_receipt");
    await f.save(path, close);
    assert.equal(f.readPlan(path).reminder, null);
    assert.equal(db.prepare("SELECT COUNT(*) n FROM referrals WHERE active=1").get().n, 0);
  } finally {
    db.close();
  }
});
