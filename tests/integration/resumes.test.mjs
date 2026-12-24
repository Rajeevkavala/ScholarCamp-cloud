import { assertPrivate, changeAccess } from "../helpers/access.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createApp } from "../../src/app/server.ts";
import { localResumes } from "../../src/modules/resumes/resume-store.ts";

const generate = kind => execFileSync(process.platform === "win32" ? "python.exe" : "python3", ["-IB", "tests/browser/resume_fixtures.py", kind]);
const pdf = generate("pdf");
const docx = generate("docx");
const pdfType = "application/pdf";
const docxType = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

function upload(bytes = pdf, name = "sample.pdf", type = pdfType) {
  const body = new FormData();
  body.append("resume", new Blob([bytes], { type }), name);
  return body;
}

async function fixture(t, mode = "development") {
  const directory = mkdtempSync(join(tmpdir(), "scholarcamp-intake-"));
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
  const origin = "http://127.0.0.1:" + server.address().port;
  const request = (cookie, path = "/resumes", body, source = origin, method = body ? "POST" : "GET") =>
    fetch(origin + path, {
      method, body, redirect: "manual",
      headers: { connection: "close", ...cookie && { cookie }, ...body && { origin: source } },
    });
  async function login(account) {
    const res = await request(null, "/sign-in", new URLSearchParams({ account, returnTo: "/resumes" }));
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), "/resumes");
    return res.headers.get("set-cookie").split(";")[0];
  }
  async function save(cookie, form) {
    const res = await request(cookie, "/resumes", form);
    assert.equal(res.status, 303);
    const url = res.headers.get("location");
    assert.match(url, /^\/resumes\?saved=[a-f0-9-]{36}$/);
    const page = await request(cookie, url);
    assert.equal(page.status, 200);
    assert.equal(page.headers.get("cache-control"), "no-store");
    assert.match(await page.text(), /Original saved. Parsing is pending/);
    return url.split("=")[1];
  }
  const folder = join(directory, "intake");
  return { request, login, save, directory, folder, file: join(folder, "resumes.sqlite"),
    store: localResumes(directory), expire: () => { now += 31 * 60 * 1000; } };
}

test("private originals round-trip byte-for-byte with safe headers and durable metadata", async t => {
  const { login, save, request, directory, folder, file } = await fixture(t);
  const a = await login("student-a");
  const samples = [
    ["pdf", "Sample & <one>.PDF", pdfType, pdf],
    ["docx", "Sample two.docx", docxType, docx],
  ];
  for (const [format, name, type, bytes] of samples) {
    const id = await save(a, upload(bytes, name, type));
    const original = await request(a, "/resumes/" + id);
    assert.equal(original.status, 200);
    assert.equal(original.headers.get("content-type"), type);
    assert.equal(original.headers.get("content-disposition"), 'attachment; filename="resume-' + id + "." + format + '"');
    assert.equal(original.headers.get("x-content-type-options"), "nosniff");
    assert.equal(original.headers.get("cache-control"), "no-store");
    assert.deepEqual(Buffer.from(await original.arrayBuffer()), bytes);
    const row = localResumes(directory).list("student-a").find(item => item.id === id);
    assert.equal(new Date(row.created).toISOString(), row.created);
    assert.deepEqual({ ...row }, { id, format, name, size: bytes.length, status: "pending", created: row.created });
  }
  assert.equal(localResumes(directory).list("student-a").length, 2);
  assertPrivate(folder, 0o700);
  assertPrivate(file, 0o600);
  const html = await (await request(a)).text();
  assert.match(html, /Sample &amp; &lt;one&gt;.PDF/);
  assert.doesNotMatch(html, /<one>/);
  assert.match(html, /Sample two.docx/);
  assert.equal((await request(a, "/intake/resumes.sqlite")).status, 404);
});

test("another student cannot list or download either original even with copied IDs", async t => {
  const { login, save, request, store } = await fixture(t);
  const a = await login("student-a");
  const b = await login("student-b");
  const first = await save(a, upload());
  const second = await save(a, upload(docx, "sample.docx", docxType));
  const before = store.list("student-a");
  const empty = await (await request(b)).text();
  assert.match(empty, /No résumés saved yet/);
  for (const id of [first, second]) {
    assert.equal(await (await request(b, "/resumes?owner=student-a&saved=" + id)).text(), empty);
    for (const method of ["GET", "HEAD"]) {
      const res = await request(b, "/resumes/" + id + "?owner=student-a", undefined, undefined, method);
      assert.equal(res.status, 404);
      assert.equal(res.headers.get("content-disposition"), null);
      assert.equal(res.headers.get("cache-control"), "no-store");
    }
    assert.equal(store.download("student-b", id), undefined);
  }
  const own = await save(b, upload(pdf, "other.pdf", "application/octet-stream"));
  assert.equal((await request(a, "/resumes/" + own)).status, 404);
  assert.deepEqual(store.list("student-a"), before);
});

test("wrong formats, corrupt containers, oversized parts and uploads leave no originals", async t => {
  const { login, request, store, folder } = await fixture(t);
  const a = await login("student-a");
  const max = 4 * 1024 * 1024;
  for (const [form, status] of [
    [upload(""), 400],
    [upload("plain text", "sample.txt", "text/plain"), 415],
    [upload(pdf, "sample.pdf", docxType), 415],
    [upload("renamed plain text"), 422],
    [upload("renamed plain text", "sample.docx", docxType), 422],
    [upload(pdf.subarray(0, -32)), 422],
    [upload(docx.subarray(0, -32), "sample.docx", docxType), 422],
    [upload(docx), 422],
    [upload(generate("other-type"), "sample.docx", docxType), 422],
    [upload(generate("other-target"), "sample.docx", docxType), 422],
    [upload(generate("long-descriptor"), "sample.docx", docxType), 422],
    [upload(Buffer.alloc(max + 1)), 413],
    [upload(Buffer.alloc(max + 20000)), 413],
  ]) {
    const res = await request(a, "/resumes", form);
    assert.equal(res.status, status);
    const html = await res.text();
    assert.match(html, /role="alert"/);
    assert.match(html, /Retry upload/);
    assert.deepEqual(store.list("student-a"), []);
    assert.deepEqual(readdirSync(folder), ["resumes.sqlite"]);
  }
});

test("uploads require a live owner, same origin and exactly one file without extra fields", async t => {
  const { login, request, store, expire } = await fixture(t);
  const a = await login("student-a");
  assert.equal((await request(null)).headers.get("location"), "/sign-in?returnTo=%2Fresumes");
  assert.equal((await request(null, "/resumes", upload())).status, 401);
  assert.equal((await request(a, "/resumes", upload(), "http://example.invalid")).status, 403);
  assert.equal((await request(a, "/resumes", new URLSearchParams({ resume: "text" }))).status, 415);
  for (const [key, value] of [["owner", "student-b"], ["path", "demo"], ["resume", new Blob([docx])]]) {
    const form = upload();
    form.append(key, value);
    assert.equal((await request(a, "/resumes", form)).status, 400);
  }
  expire();
  assert.equal((await request(a, "/resumes", upload())).status, 401);
  assert.deepEqual(store.list("student-a"), []);
  assert.deepEqual(store.list("student-b"), []);
});

test("a failed insert preserves prior originals and allows a clean retry", async t => {
  const { login, save, request, store, file, folder } = await fixture(t);
  const a = await login("student-a");
  const id = await save(a, upload());
  const before = store.list("student-a");
  const db = new DatabaseSync(file);
  try {
    db.exec("CREATE TRIGGER fail AFTER INSERT ON resumes BEGIN SELECT RAISE(ABORT, 'synthetic failure'); END");
    const res = await request(a, "/resumes", upload(docx, "retry.docx", docxType));
    assert.equal(res.status, 503);
    const html = await res.text();
    assert.match(html, /Retry upload/);
    assert.match(html, /sample.pdf/);
    assert.doesNotMatch(html, /synthetic failure|retry.docx/);
    assert.deepEqual(store.list("student-a"), before);
    assert.deepEqual(Buffer.from(store.download("student-a", id).bytes), pdf);
    assert.equal(db.prepare("SELECT count(*) AS n FROM resumes").get().n, 1);
    assert.deepEqual(readdirSync(folder), ["resumes.sqlite"]);
    db.exec("DROP TRIGGER fail");
  } finally {
    db.close();
  }
  await save(a, upload(docx, "retry.docx", docxType));
  assert.equal(store.list("student-a").length, 2);
});

test("storage with unsafe permissions fails closed and a retry restores access", async t => {
  const { request, login, save, folder, file } = await fixture(t);
  const a = await login("student-a");
  const id = await save(a, upload());
  for (const [path, mode] of [[folder, 0o700], [file, 0o600]]) {
    changeAccess(path, mode | 0o040);
    const denied = await request(a, "/resumes/" + id);
    assert.equal(denied.status, 503);
    assert.equal(denied.headers.get("content-disposition"), null);
    assert.match(await denied.text(), /List unavailable/);
    assert.equal((await request(a, "/resumes", upload())).status, 503);
    changeAccess(path, mode);
  }
  const res = await request(a, "/resumes/" + id);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), pdf);
  assert.equal((await (await request(a)).text()).match(/<li>/g).length, 1);
});

test("production has no intake, private downloads or storage side effects", async t => {
  const { request, directory } = await fixture(t, "production");
  assert.equal((await request(null)).status, 404);
  assert.equal((await request(null, "/resumes", upload())).status, 404);
  assert.equal((await request(null, "/resumes/unknown")).status, 404);
  assert.deepEqual(readdirSync(directory), []);
});

const form = fields => new URLSearchParams(fields);
const reviewPath = id => "/resumes/" + id + "/review";
const extract = (version = 0) => form({ action: "extract", version });
const paste = (text, version = 0) => form({ action: "manual", version, text });
const decisions = {
  action: "confirm", version: 1, profile: 0,
  choice0: "accept", value0: "B.Tech 2027",
  choice1: "accept", value1: "Library inventory app",
  choice2: "accept", value2: "Java",
  choice3: "reject", value3: "SQL",
  choice4: "accept", value4: "Summer intern, date uncertain",
};

test("P05 equivalent originals yield literal evidence, atomic corrections and unique confirmed facts", async t => {
  const { request, save, login, store, directory } = await fixture(t);
  const a = await login("student-a");
  const results = [];
  for (const [fmt, type] of [["pdf", pdfType], ["docx", docxType]]) {
    const bytes = generate("facts-" + fmt);
    const id = await save(a, upload(bytes, "Student." + fmt, type));
    const path = reviewPath(id);
    assert.equal((await request(a, path, extract())).status, 303);
    const current = () => localResumes(directory).review("student-a", id);
    const draft = current();
    assert.equal(draft.review.source, fmt);
    assert.equal(draft.review.state, "ready");
    assert.deepEqual(draft.review.entries.map(e => [e.section, e.line, e.value]), [
      ["Education", 1, "B.Tech 2027"], ["Projects", 2, "Library inventory"],
      ["Skills", 3, "Java"], ["Skills", 3, "SQL"], ["Experience", 4, "Summer intern, date uncertain"],
    ]);
    assert.equal((await request(a, path, extract(1))).status, 303);
    assert.deepEqual(current(), draft);
    assert.equal((await request(a, path, form({ ...decisions, choice2: "" }))).status, 422);
    assert.deepEqual(current(), draft);
    const page = await request(a, path);
    assert.equal(page.headers.get("cache-control"), "no-store");
    const html = await page.text();
    assert.match(html, /Line 3/);
    assert.match(html, /Dates are uncertain/);
    assert.equal((await request(a, path, form(decisions))).status, 303);
    const saved = current();
    assert.equal(saved.version, 2);
    assert.equal(saved.review.state, "confirmed");
    assert.deepEqual(saved.review.entries.map(e => e.value),
      ["B.Tech 2027", "Library inventory app", "Java", "Summer intern, date uncertain"]);
    assert.equal(saved.review.entries[1].corrected, true);
    assert.equal(saved.review.entries[1].excerpt, "Projects: Library inventory");
    assert.doesNotMatch(JSON.stringify(saved), /SQL/);
    results.push(saved.review.entries);
    for (const body of [form(decisions), paste("Skills: Other", 2), extract(2)]) {
      assert.equal((await request(a, path, body)).status, 303);
      assert.deepEqual(current(), saved);
    }
    assert.equal(store.writeReview("student-a", id, 2, draft.review), false);
    assert.deepEqual(Buffer.from(await (await request(a, "/resumes/" + id)).arrayBuffer()), bytes);
  }
  assert.deepEqual(results[0], results[1]);
  assert.equal(store.confirmedReviews("student-a").length, 2);
  const facts = await (await request(a, "/resumes/facts")).text();
  assert.equal(facts.match(/<li>/g).length, 4);
  assert.match(facts, /Library inventory app/);
  assert.match(facts, /PDF · Line 2/);
  assert.match(facts, /DOCX · Line 2/);
  assert.doesNotMatch(facts, /SQL/);
});

test("P05 conflicting manual data requires a fresh explicit choice and is never overwritten", async t => {
  const { login, request, save, store } = await fixture(t);
  const a = await login("student-a");
  const id = await save(a, upload(generate("facts-pdf")));
  const path = reviewPath(id);
  await request(a, path, extract());
  const manual = form({ revision: 0, intent: "confirm", degree: "B.Sc", noExperience: "yes" });
  assert.equal((await request(a, "/profile", manual)).status, 303);
  const before = await (await request(a, "/profile")).text();
  assert.equal((await request(a, path, form(decisions))).status, 409);
  const review = await (await request(a, path)).text();
  assert.match(review, /B.Sc/);
  assert.match(review, /No work experience yet/);
  assert.match(review, /Accept separately/);
  assert.equal((await request(a, path, form({ ...decisions, profile: 1 }))).status, 422);
  assert.equal(store.confirmedReviews("student-a").length, 0);
  const resolution = { ...decisions, profile: 1, choice0: "include", choice4: "keep" };
  assert.equal((await request(a, path, form(resolution))).status, 303);
  const saved = store.review("student-a", id).review;
  assert.equal(saved.profileRevision, 1);
  assert.deepEqual(saved.entries.map(e => e.section), ["Education", "Projects", "Skills"]);
  assert.equal(await (await request(a, "/profile")).text(), before);
});

test("P05 blank, image-only, malformed, over-budget and unrecognized inputs offer private fallback", async t => {
  const { login, request, save, store } = await fixture(t);
  const a = await login("student-a");
  for (const [kind, type, state] of [
    ["pdf", pdfType, "empty"], ["image", pdfType, "empty"], ["malformed", docxType, "invalid"],
    ["long-pdf", pdfType, "limit"], ["long-docx", docxType, "limit"], ["docx", docxType, "unrecognized"],
  ]) {
    const bytes = generate(kind);
    const id = await save(a, upload(bytes, type === pdfType ? "a.pdf" : "a.docx", type));
    const path = reviewPath(id);
    assert.equal((await request(a, path, extract())).status, 303);
    assert.equal(store.review("student-a", id).review.state, state);
    const html = await (await request(a, path)).text();
    assert.match(html, /Retry extraction/);
    assert.match(html, /Review pasted text/);
    assert.equal((await request(a, path, paste("Skills: Java", 1))).status, 303);
    assert.equal((await request(a, path, extract(1))).status, 409);
    assert.equal((await request(a, path, form({
      action: "confirm", profile: 0, version: 2, choice0: "accept", value0: "Java",
    }))).status, 303);
    const reviewed = store.review("student-a", id).review;
    assert.equal(reviewed.source, "manual");
    assert.equal(reviewed.entries[0].excerpt, "Skills: Java");
    assert.deepEqual(Buffer.from(store.download("student-a", id).bytes), bytes);
  }
});

test("P05 encrypted PDF fails intake and cannot reach extraction via the manual form", async t => {
  const { request, login, store } = await fixture(t);
  const a = await login("student-a");
  const bytes = generate("encrypted");
  const response = await request(a, "/resumes", upload(bytes));
  assert.equal(response.status, 422);
  const html = await response.text();
  assert.match(html, /Encrypted documents cannot be uploaded/);
  assert.match(html, /Enter text manually/);
  assert.deepEqual(store.list("student-a"), []);
  const path = reviewPath("manual");
  assert.equal((await request(a, path, extract())).status, 404);
  assert.equal((await request(a, path, upload(bytes))).status, 415);
  const { inspectResume } = await import("../../src/workers/resume-worker.ts");
  assert.deepEqual(await inspectResume("pdf", bytes, "extract"), { result: "encrypted" });
  assert.deepEqual(store.confirmedReviews("student-a"), []);
});

test("P05 pasted evidence stays inert and bounded, with no guessed missing sections", async t => {
  const { request, login, store } = await fixture(t);
  const a = await login("student-a");
  const start = reviewPath("manual");
  assert.equal((await request(a, start, paste("a".repeat(230000)))).status, 413);
  const first = await request(a, start, paste("a".repeat(65537)));
  assert.equal(first.status, 303);
  const path = first.headers.get("location");
  assert.match(path, /^\/resumes\/paste-[a-f0-9-]{36}\/review$/);
  const id = path.split("/")[2];
  assert.equal(store.review("student-a", id).review.state, "limit");
  const text = 'Projects: <sample> & "practice"\n\nSkills: Java, java';
  assert.equal((await request(a, path, paste(text, 1))).status, 303);
  const html = await (await request(a, path)).text();
  assert.match(html, /&lt;sample&gt; &amp; &quot;practice&quot;/);
  assert.doesNotMatch(html, /<sample>/);
  assert.match(html, /Unknown sections — Education, Experience/);
  assert.equal(store.review("student-a", id).review.entries.length, 2);
  const decision = { action: "confirm", profile: 0, version: 2, choice0: "accept",
    value0: "Library & <demo>", choice1: "reject" };
  assert.equal((await request(a, path, form({ ...decision, excerpt: "Other" }))).status, 400);
  assert.equal((await request(a, path, form(decision))).status, 303);
  const result = await (await request(a, path)).text();
  assert.match(result, /Library &amp; &lt;demo&gt;/);
  assert.doesNotMatch(result, /<demo>|Java/);
  const b = await login("student-b");
  assert.equal((await request(b, path)).status, 404);
  assert.equal((await request(b, path, paste("Skills: Other"))).status, 404);
  const second = await request(a, start, paste("Skills: Java"));
  assert.equal(second.status, 303);
  assert.notEqual(second.headers.get("location"), path);
  assert.equal(await (await request(a, path)).text(), result);
});

test("P05 copied IDs, foreign origins, expired sessions and forged evidence cannot read or decide", async t => {
  const { request, login, save, expire, store } = await fixture(t);
  const a = await login("student-a");
  const b = await login("student-b");
  const id = await save(a, upload(generate("facts-pdf")));
  const path = reviewPath(id);
  await request(a, path, extract());
  const before = store.review("student-a", id);
  for (const body of [undefined, extract(1), paste("Skills: Java", 1), form(decisions)]) {
    const denied = await request(b, path, body);
    assert.equal(denied.status, 404);
    assert.doesNotMatch(await denied.text(), /B.Tech|Java/);
  }
  assert.equal(store.review("student-b", id), undefined);
  assert.equal(store.writeReview("student-b", id, 0, before.review), false);
  assert.equal((await request(null, path, extract())).status, 401);
  assert.equal((await request(a, path, form(decisions), "http://example.invalid")).status, 403);
  assert.equal((await request(a, path, form({ ...decisions, owner: "student-b" }))).status, 400);
  assert.deepEqual(store.review("student-a", id), before);
  await request(a, path, form(decisions));
  assert.doesNotMatch(await (await request(b, "/resumes/facts")).text(), /B.Tech|Java/);
  assert.equal((await request(b, path)).status, 404);
  expire();
  assert.equal((await request(a, path)).status, 303);
  assert.equal((await request(a, path, form(decisions))).status, 401);
});
