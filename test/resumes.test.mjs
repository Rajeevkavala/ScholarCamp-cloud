import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { chmodSync, mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createApp } from "../src/server.ts";
import { localResumes } from "../src/resume-store.ts";

const generate = kind => execFileSync("python3", ["-IB", "test/resume_fixtures.py", kind]);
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
  assert.equal(statSync(folder).mode & 0o777, 0o700);
  assert.equal(statSync(file).mode & 0o777, 0o600);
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
    chmodSync(path, mode | 0o040);
    const denied = await request(a, "/resumes/" + id);
    assert.equal(denied.status, 503);
    assert.equal(denied.headers.get("content-disposition"), null);
    assert.match(await denied.text(), /List unavailable/);
    assert.equal((await request(a, "/resumes", upload())).status, 503);
    chmodSync(path, mode);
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
