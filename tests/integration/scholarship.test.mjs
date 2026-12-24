import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../../src/app/server.ts";
import { localJobs } from "../../src/modules/jobs/job-store.ts";
import { facts } from "../../src/modules/profile/profile.ts";
import { assess, closing, examples, initial, path, sourceLink, validate } from "../../src/modules/scholarships/scholarship.ts";

const [lantern, orchard, river] = examples;
const close = Date.parse("2027-07-31T18:30:00.000Z");
const owner = "student-a";
const create = path + "/new", detail = path + "/" + lantern.id;
const manual = { ...initial, title: "Synthetic field <grant>", kind: "fellowship", award: "₹8,000 · study allowance",
  level: "undergraduate", year: "2027", coverage: "complete", sourceAt: "2027-04-30T09:32:18+05:30",
  source: "https://awards.example.invalid/student?track=7&year=2027", deadline: "2027-08-01T00:00", zone: "+05:30" };
const profile = (degree, year) => ({ revision: 1, facts: facts({ degree, year }), source: "manual" });

test("P36 exact close with equivalent wall times, unknown components and invalid dates", () => {
  for (const [deadline, zone] of [
    [lantern.deadline, "Asia/Kolkata"], [manual.deadline, "+05:30"], ["2027-07-31T18:30", "UTC"],
    ["2027-07-31T14:30:00", "-04:00"], ["2027-08-01T08:30", "+14:00"],
  ]) {
    const l = { ...manual, deadline, zone };
    assert.deepEqual(validate(l, close), {});
    assert.deepEqual(closing(l, close - 1), { state: "active", at: close });
    assert.deepEqual(closing(l, close), { state: "expired", at: close });
    assert.equal(closing(l, close + 1).state, "expired");
  }
  for (const change of [{ deadline: "" }, { zone: "" }, { deadline: "", zone: "" }]) {
    assert.deepEqual(closing({ ...manual, ...change }, close), { state: "unknown", at: null });
  }
  for (const zone of ["IST", "5:30", "Asia/Tokyo", "+14:01", "-00:00", "+05:60"]) {
    assert.ok(validate({ ...manual, zone }, close).zone);
  }
  for (const deadline of ["2027-02-29T10:10", "2027-08-01", "2027-01-01T24:00", "2027-08-01T00:00Z"]) {
    assert.ok(validate({ ...manual, deadline }, close).deadline);
  }
  for (const sourceAt of ["2026-01-01T15:00", "2027-04-31T12:00Z", "2028-01-01T00:00Z", "2027-01-01T15:00-00:00"]) {
    assert.ok(validate({ ...manual, sourceAt }, close).sourceAt);
  }
  for (const example of examples) assert.deepEqual(validate(example, close), {});
});

test("P36 only complete listed requirements and recognized confirmed evidence can meet all rules", () => {
  const student = profile("B.Tech", "2027");
  assert.equal(assess(lantern, student).result, "Met");
  assert.equal(assess(lantern, undefined).result, "Needs review");
  assert.equal(assess(lantern, profile("B.Tech or M.Tech", "2027")).result, "Needs review");
  assert.equal(assess(lantern, profile("B.Tech")).result, "Needs review");
  assert.equal(assess(lantern, profile("B.Tech", "2028")).result, "Unmet");
  assert.equal(assess(orchard, student).result, "Unmet");
  assert.equal(assess(orchard, profile("M.Tech")).result, "Met");
  assert.equal(assess(river, student).result, "Needs review");
  for (const change of [{ level: "unknown" }, { year: "" }, { coverage: "unknown" }, { extra: "Additional financial criteria" }]) {
    assert.equal(assess({ ...lantern, ...change }, student).result, "Needs review");
  }
});

test("P36 source display allows only validated HTTPS domains", () => {
  assert.equal(sourceLink(manual.source), manual.source);
  for (const url of ["http://study.example.invalid", "/account", "mailto:student", "data:text/plain,sample",
    "https://user@example.invalid", "https://localhost", "https://study.local", "https://[::1]",
    "https://127.0.0.1", "https://example.invalid:8080", "https://example.invalid/a b", "https://example.invalid\\path"]) {
    assert.equal(sourceLink(url), undefined);
  }
});

async function fixture(t, mode = "development", flag = "1") {
  const dir = mkdtempSync(join(tmpdir(), "scholarcamp-awards-"));
  let clock = close - 1;
  const app = createApp({ NODE_ENV: mode, SCHOLARCAMP_DEMO_ACCOUNTS: flag, SCHOLARCAMP_DEMO_DATA_DIR: dir }, () => clock);
  const server = createServer(app).listen(0, "127.0.0.1");
  t.after(async () => {
    await server[Symbol.asyncDispose]();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  async function request(cookie, url, body, source = origin) {
    const response = await fetch(origin + url, { redirect: "manual", method: body ? "POST" : "GET",
      headers: { connection: "close", ...cookie && { cookie }, ...body && { origin: source } },
      body: body && new URLSearchParams(body) });
    if (mode === "development" && flag === "1") assert.equal(response.headers.get("cache-control"), "no-store");
    return response;
  }
  const login = async (account = owner) => {
    const r = await request(null, "/sign-in", { account, returnTo: path });
    assert.equal(r.headers.get("location"), path);
    return r.headers.get("set-cookie").split(";")[0];
  };
  async function read(cookie, url) {
    const r = await request(cookie, url);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-security-policy"), /default-src 'none'/);
    assert.equal(r.headers.get("x-dns-prefetch-control"), "off");
    return r.text();
  }
  async function form(cookie, url, action, values = {}) {
    const html = await read(cookie, url);
    const section = html.match(/<form [\s\S]*?<\/form>/g)?.find(f => f.includes(`name="action" value="${action}"`));
    assert.ok(section, action);
    return { ...Object.fromEntries([...section.matchAll(/type="hidden" name="(\w+)" value="([a-z0-9-]+)"/g)]
      .map(m => [m[1], m[2]])), ...values };
  }
  async function post(cookie, url, body) {
    const r = await request(cookie, url, body);
    assert.equal(r.status, 303);
    return r.headers.get("location");
  }
  return { request, read, login, form, post, dir, set: t => { clock = t; } };
}

test("P36 active by default, combined filters, saved through exact close and unknown review", async t => {
  const f = await fixture(t), a = await f.login();
  const before = await f.read(a, path);
  assert.match(before, /Active · 2 listings/);
  assert.match(before, /Original synthetic fixture · Unverified/);
  assert.doesNotMatch(before, /Paper Bridge|River Atlas/);
  const search = path + "?q=ProToType&kind=scholarship&level=undergraduate";
  assert.match(await f.read(a, search), /Lantern Lab/);
  assert.doesNotMatch(await f.read(a, search.replace("undergraduate", "postgraduate")), /Lantern Lab/);
  assert.match(await f.read(a, path + "?view=unknown"), /River Atlas/);
  assert.match(await f.read(a, path + "/sample-river"), /Zone unknown/);
  assert.match(await f.read(a, path + "?view=expired"), /Paper Bridge/);
  const save = await f.form(a, detail, "save");
  assert.equal(await f.post(a, detail, save), detail);
  f.set(close);
  assert.doesNotMatch(await f.read(a, path), /Lantern Lab/);
  assert.match(await f.read(a, path + "?view=saved"), /Lantern Lab[\s\S]*Expired deadline/);
  assert.match(await f.read(a, detail), /2027-07-31T18:30:00.000Z/);
  assert.equal(await f.post(a, detail, save), detail);
  const entry = localJobs(f.dir).scholarships.read(owner, lantern.id);
  assert.equal(entry.revision, 1);
  assert.equal(entry.progress.status, "");
  assert.deepEqual(entry.listing, lantern);
});

test("P36 compare recomputes only from confirmed profile revisions and never claims expired matches", async t => {
  const f = await fixture(t), a = await f.login();
  const pair = path + "/compare?left=sample-lantern&right=sample-orchard";
  await f.post(a, "/profile", { intent: "draft", revision: "0", degree: "B.Tech", year: "2027" });
  assert.doesNotMatch(await f.read(a, pair), /Profile matches|B.Tech/);
  await f.post(a, "/profile", { intent: "confirm", revision: "1", degree: "B.Tech", year: "2027" });
  const report = await f.read(a, pair);
  assert.match(report, /confirmed profile revision 2/);
  assert.equal(report.match(/Profile matches/g).length, 1);
  assert.match(report, /Degree level · Unmet/);
  assert.match(report, /Rule · 2027<br>Evidence · 2027/);
  f.set(close);
  assert.doesNotMatch(await f.read(a, pair), /Profile matches/);
  await f.post(a, "/profile", { intent: "confirm", revision: "2", degree: "M.Tech", year: "2026" });
  assert.match(await f.read(a, detail), /Graduation year · Unmet/);
  assert.match(await f.read(a, pair), /confirmed profile revision 3/);
});

test("P36 manual source preserves its offset, inert text and unknowns with no verification upgrade or duplicate on retry", async t => {
  const f = await fixture(t), a = await f.login();
  const input = await f.form(a, create, "create", manual);
  const [url, retry] = await Promise.all([f.post(a, create, input), f.post(a, create, input)]);
  assert.equal(retry, url);
  assert.equal((await f.request(a, create, { ...input, award: "Changed" })).status, 409);
  const html = await f.read(a, url);
  assert.match(html, /Manual entry · Unverified/);
  assert.match(html, /Synthetic field &lt;grant&gt;/);
  assert.match(html, /rel="external noopener noreferrer"[\s\S]*referrerpolicy="no-referrer"/);
  assert.doesNotMatch(html, /<script|<grant>|type="file"/);
  assert.ok(html.includes(manual.sourceAt));
  assert.equal((await f.request(a, create, { ...input, verified: "true" })).status, 400);
  const records = localJobs(f.dir).scholarships.list(owner);
  assert.equal(records.length, examples.length + 1);
  assert.deepEqual(records.at(-1).listing, { ...manual, id: url.split("/").at(-1), origin: "manual",
    addedAt: "2027-07-31T18:29:59.999Z" });
  const sparse = await f.form(a, create, "create", { ...initial, title: "Sparse", source: manual.source });
  const missing = await f.read(a, await f.post(a, create, sparse));
  assert.match(missing, /Source timestamp · Unknown/);
  assert.match(missing, /Unknown deadline/);
  assert.match(missing, /Needs review/);
  assert.doesNotMatch(missing, /Profile matches/);
});

test("P36 progress, independent bookmarks, stale writes and private copied-ID denials", async t => {
  const f = await fixture(t), a = await f.login(), b = await f.login("student-b");
  const url = await f.post(a, create, await f.form(a, create, "create", manual));
  const save = await f.form(a, url, "save");
  await f.post(a, url, save);
  const update = { status: "", notes: "Private <b>plan</b>", rules: "yes" };
  const body = await f.form(a, url, "update", update);
  const stale = await f.form(a, url, "remove");
  await f.post(a, url, body);
  assert.match(await f.read(a, url), /Saved · No status entered · 1\/3 checks/);
  assert.equal((await f.request(a, url, stale)).status, 409);
  const edits = await Promise.all(["preparing", "paused"].map(status => f.form(a, url, "update", { ...update, status })));
  assert.deepEqual((await Promise.all(edits.map(e => f.request(a, url, e)))).map(r => r.status).sort(), [303, 409]);
  const stored = localJobs(f.dir).scholarships;
  const id = url.split("/").at(-1);
  const before = stored.read(owner, id);
  assert.equal(before.revision, 4);
  await f.post(a, url, body);
  assert.deepEqual(stored.read(owner, id), before);
  await f.post(a, url, await f.form(a, url, "remove"));
  assert.doesNotMatch(await f.read(a, path + "?view=saved"), /Synthetic field/);
  await f.post(a, url, await f.form(a, url, "save"));
  assert.deepEqual(stored.read(owner, id).progress, before.progress);
  assert.match(await f.read(a, url), /Private &lt;b&gt;plan&lt;\/b&gt;/);
  for (const target of [url, path + "/compare?left=sample-lantern&right=" + id]) {
    assert.equal((await f.request(b, target)).status, 404);
  }
  assert.equal((await f.request(b, url, body)).status, 404);
  assert.doesNotMatch(await f.read(b, path + "?view=all"), /Synthetic field|&lt;b&gt;plan/);
  const shared = await f.form(a, detail, "save");
  assert.equal((await f.request(b, detail, shared)).status, 409);
  await f.post(a, detail, shared);
  assert.equal(stored.read("student-b", lantern.id).saved, false);
  assert.equal((await f.request(await f.login(), detail, shared)).status, 409);
  assert.equal(stored.read("student-b", id), undefined);
});

test("P36 rejects invalid times, unsafe links, oversized input, forged statuses and wrong origin", async t => {
  const f = await fixture(t), a = await f.login();
  const input = await f.form(a, create, "create", manual);
  for (const bad of [{ zone: "IST" }, { deadline: "2027-02-29T12:00" }, { sourceAt: "today" },
    { source: "http://example.invalid/" }, { kind: "grant" }, { level: "inferred" }, { extra: "x".repeat(401) }]) {
    const response = await f.request(a, create, { ...input, ...bad });
    assert.equal(response.status, 422);
    assert.match(await response.text(), /aria-invalid="true" aria-describedby="\w+-error" autofocus/);
  }
  assert.equal((await f.request(a, create, { ...input, award: "x".repeat(17000) })).status, 413);
  assert.equal((await f.request(a, create, input, "null")).status, 403);
  assert.equal((await f.request(a, create, { ...input, owner })).status, 400);
  assert.equal((await f.request(a, path + "?q=one&q=two")).status, 400);
  assert.equal((await f.request(a, path + "/compare?left=sample-river&right=sample-river")).status, 400);
  await f.post(a, detail, await f.form(a, detail, "save"));
  const progress = await f.form(a, detail, "update", { notes: "", status: "submitted" });
  assert.equal((await f.request(a, detail, progress)).status, 400);
  assert.equal((await f.request(a, detail, { ...progress, status: "", rules: "maybe" })).status, 400);
  f.set(close + 1800000);
  assert.equal((await f.request(a, path)).status, 303);
  assert.equal((await f.request(a, detail, progress)).status, 401);
});

test("P36 a brief profile writer lock does not hide confirmed evidence or fail the listing", async t => {
  const f = await fixture(t), a = await f.login();
  await f.post(a, "/profile", { intent: "confirm", revision: "0", degree: "B.Tech", year: "2027" });
  // Hold the same profile database briefly from an independent local process.
  const writer = spawn(process.execPath, ["--input-type=module", "-e", `
    import { DatabaseSync } from "node:sqlite";
    const db = new DatabaseSync(process.argv[1]);
    db.exec("BEGIN EXCLUSIVE");
    console.log("locked");
    setTimeout(() => { db.exec("ROLLBACK"); db.close(); }, 200);
  `, join(f.dir, "profiles.sqlite")], { stdio: ["ignore", "pipe", "ignore"] });
  const closed = once(writer, "close");
  try {
    await once(writer.stdout, "data", { signal: AbortSignal.timeout(5000) });
    assert.match(await f.read(a, detail), /Profile matches the listed criteria/);
  } finally {
    await closed;
  }
});

test("P36 private routes disabled outside the opted-in demo, expiry rollback consumes no request", async t => {
  for (const [mode, flag] of [["development", "0"], ["production", "1"]]) {
    const f = await fixture(t, mode, flag);
    assert.equal((await f.request(null, path)).status, 404);
    assert.equal((await f.request(null, create, manual)).status, 404);
  }
  const f = await fixture(t);
  assert.equal((await f.request(null, path)).headers.get("location"), "/sign-in?returnTo=%2Fscholarships");
  assert.equal((await f.request(null, create, manual)).status, 401);
  let time = 0;
  const store = localJobs(f.dir, () => ++time).scholarships;
  const add = { action: "create", fields: manual };
  assert.equal(store.change(owner, "one", add, 2), 401);
  assert.equal(store.list(owner).length, examples.length);
  assert.equal(typeof store.change(owner, "one", add, 50), "string");
  assert.equal(store.list(owner).length, examples.length + 1);
});
