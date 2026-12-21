import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readdirSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../src/server.ts";
import { localVersions } from "../src/version-store.ts";
import { localProfiles } from "../src/profile-store.ts";
import { localResumes } from "../src/resume-store.ts";

const editor = "/resumes/editor";
const version = id => editor + "/versions/" + id;
const restore = id => version(id) + "/restore";
const compare = (from, to) => editor + "/compare?" + new URLSearchParams({ from, to });
const fields = ["Education", "Skills", "Projects", "Experience", "Certificates", "Links"];

async function fixture(t, mode = "development") {
  const directory = mkdtempSync(join(tmpdir(), "scholarcamp-versions-"));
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
  const request = (cookie, path = editor, body, source = origin) => fetch(origin + path, {
    method: body ? "POST" : "GET", redirect: "manual",
    headers: { connection: "close", ...cookie && { cookie }, ...body && { origin: source } },
    body: body instanceof FormData ? body : body && new URLSearchParams(body),
  });
  async function login(account = "student-a") {
    const res = await request(null, "/sign-in", { account, returnTo: editor });
    assert.equal(res.status, 303);
    assert.equal(res.headers.get("location"), editor);
    return res.headers.get("set-cookie").split(";")[0];
  }
  async function open(cookie, path = editor) {
    const res = await request(cookie, path);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    const html = await res.text();
    const hidden = name => html.match(new RegExp(`name="${name}" value="([^"]*)"`))[1];
    const data = { base: hidden("base"), source: hidden("source"), order: hidden("order") };
    for (const field of fields) {
      data[field] = html.match(new RegExp(`<textarea name="${field}"[^>]*>\\n([\\s\\S]*?)</textarea>`))[1]
        .replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&quot;", '"')
        .replaceAll("&#39;", "'").replaceAll("&amp;", "&");
      if (html.includes(`name="hide${field}" value="yes" checked`)) data["hide" + field] = "yes";
    }
    return { html, data };
  }
  return { directory, request, open, login, store: localVersions(directory), expire: () => { now += 31 * 60 * 1000; } };
}

test("only confirmed sources seed V1 and edits preserve evidence, manual facts and original bytes", async t => {
  const { login, request, open, store, directory } = await fixture(t);
  const a = await login();
  const manual = { revision: 0, intent: "confirm", degree: "B.Tech", year: "2027", gradeType: "CGPA",
    grade: "8.40", scale: "10", advanced: "TypeScript", certificates: "Example certificate", noExperience: "yes" };
  assert.equal((await request(a, "/profile", manual)).status, 303);
  assert.equal((await request(a, "/profile", { revision: 1, intent: "draft", degree: "Unconfirmed" })).status, 303);
  const bytes = execFileSync("python3", ["-IB", "test/resume_fixtures.py", "facts-docx"]);
  const upload = new FormData();
  upload.append("resume", new Blob([bytes], { type: "application/octet-stream" }), "Example.docx");
  const saved = await request(a, "/resumes", upload);
  assert.equal(saved.status, 303);
  const id = saved.headers.get("location").split("=")[1];
  const review = "/resumes/" + id + "/review";
  assert.equal((await request(a, review, { action: "extract", version: 0 })).status, 303);
  const before = await open(a);
  assert.equal(before.data.Projects, "");
  assert.doesNotMatch(before.html, /Unconfirmed|Library inventory/);
  const decisions = { action: "confirm", version: 1, profile: 1, choice0: "keep",
    choice1: "accept", value1: "Library inventory app", choice2: "include", value2: "Java",
    choice3: "reject", choice4: "keep" };
  assert.equal((await request(a, review, decisions)).status, 303);
  assert.equal((await request(a, editor, before.data)).status, 409);
  assert.equal(store.list("student-a").length, 0);
  const { data, html } = await open(a);
  assert.match(data.Education, /B.Tech\nGraduation · 2027\nCGPA 8.40 \/ 10/);
  assert.equal(data.Skills, "TypeScript (advanced)\nJava");
  assert.equal(data.Projects, "Library inventory app");
  assert.equal(data.Experience, "");
  assert.equal(data.Certificates, "Example certificate");
  assert.match(html, /Profile revision 1/);
  assert.match(html, /DOCX · Line 2/);
  assert.doesNotMatch(html, /SQL|Unconfirmed|Summer intern/);
  const profiles = localProfiles(directory);
  const resumes = localResumes(directory);
  const source = () => [profiles.confirmed("student-a"), profiles.latest("student-a"), resumes.review("student-a", id)];
  const snapshot = source();
  assert.equal((await request(a, editor, { ...data, Projects: "Library catalogue" })).status, 303);
  const current = await open(a);
  const v1 = store.read("student-a", current.data.base);
  assert.deepEqual(v1.draft.find(p => p.name === "Projects").evidence,
    [{ document: id, line: 2, value: "Library inventory app", source: "docx" }]);
  assert.equal((await request(a, editor, { ...current.data, Projects: "Second wording" })).status, 303);
  const v2 = (await open(a)).data;
  assert.equal((await request(a, restore(v1.id), { base: v2.base })).status, 303);
  assert.deepEqual(store.read("student-a", (await open(a)).data.base).draft, v1.draft);
  assert.deepEqual(source(), snapshot);
  assert.deepEqual(Buffer.from(await (await request(a, "/resumes/" + id)).arrayBuffer()), bytes);
});

test("V1 to V2 compares only Projects, restore creates V3 and preserves immutable history", async t => {
  const { login, request, open, directory, store } = await fixture(t);
  const a = await login();
  const data = { ...(await open(a)).data, Education: "Example College", Projects: "First wording",
    Experience: "Optional", hideExperience: "yes", order: "Projects,Education,Skills,Experience,Certificates,Links" };
  assert.equal((await request(a, editor, data)).status, 303);
  const first = (await open(a)).data;
  const v1 = store.read("student-a", first.base);
  assert.equal(v1.revision, 1);
  assert.equal(v1.base, null);
  assert.equal(first.hideExperience, "yes");
  assert.equal(first.order, data.order);
  assert.equal((await request(a, editor, { ...first, Projects: "Second wording" })).status, 303);
  const second = await open(a);
  const v2 = store.read("student-a", second.data.base);
  assert.equal(v2.base, v1.id);
  assert.equal(v2.revision, 2);
  assert.match(second.html, /Open V2[\s\S]+Open V1/);
  const diff = await request(a, compare(v1.id, v2.id));
  assert.equal(diff.status, 200);
  const html = await diff.text();
  assert.match(html, /Changed sections · Projects<\/p>/);
  assert.match(html, /First wording[\s\S]+Second wording/);
  assert.equal((await request(a, restore(v1.id), { base: v2.id })).status, 303);
  const third = await open(a);
  const reopened = localVersions(directory);
  const v3 = reopened.read("student-a", third.data.base);
  assert.deepEqual([v3.revision, v3.base, v3.restored], [3, v2.id, v1.id]);
  assert.deepEqual(v3.draft, v1.draft);
  assert.deepEqual(reopened.read("student-a", v2.id), v2);
  assert.deepEqual(reopened.read("student-a", v1.id), v1);
  assert.match(await (await request(a, compare(v1.id, v3.id))).text(), /No section changes/);
  assert.equal((await request(a, restore(v1.id), { base: v2.id })).status, 409);
  assert.equal((await request(a, restore(v3.id), { base: v3.id })).status, 409);
  assert.equal(reopened.list("student-a").length, 3);
  assert.equal(statSync(join(directory, "versions")).mode & 0o777, 0o700);
  assert.equal(statSync(join(directory, "versions", "history.sqlite")).mode & 0o777, 0o600);
});

test("concurrent and stale edits cannot replace a newer version and submitted wording is recoverable", async t => {
  const { login, request, open, store } = await fixture(t);
  const a = await login();
  const draft = (await open(a)).data;
  const saves = await Promise.all(["Tab one", "Tab two"].map(Projects => request(a, editor, { ...draft, Projects })));
  assert.deepEqual(saves.map(r => r.status).sort(), [303, 409]);
  const loser = saves[0].status === 409 ? "Tab one" : "Tab two";
  const conflict = await saves.find(r => r.status === 409).text();
  assert.match(conflict, /This draft wasn’t saved/);
  assert.ok(conflict.includes(loser));
  const current = (await open(a)).data;
  assert.notEqual(current.Projects, loser);
  assert.equal((await request(a, editor, { ...current, Projects: "Latest" })).status, 303);
  assert.equal((await request(a, editor, { ...current, Projects: "Lost tab" })).status, 409);
  assert.equal(store.append("student-a", current.base, { restore: current.base }), false);
  assert.equal(store.list("student-a").length, 2);
  assert.equal((await open(a)).data.Projects, "Latest");
});

test("foreign version and base IDs cannot read, compare, append or restore across owners", async t => {
  const { login, request, open, store, expire } = await fixture(t);
  const a = await login();
  const b = await login("student-b");
  for (const cookie of [a, b]) {
    const data = (await open(cookie)).data;
    await request(cookie, editor, { ...data, Projects: cookie === a ? "Private sample" : "Other sample" });
  }
  const left = (await open(a)).data;
  const right = (await open(b)).data;
  const snapshot = () => ["student-a", "student-b"].map(owner => store.list(owner));
  const before = snapshot();
  for (const [path, body] of [
    [version(left.base)], [compare(left.base, right.base)], [compare(right.base, left.base)],
    [restore(left.base), { base: right.base }], [restore(right.base), { base: left.base }], [editor, left],
  ]) {
    const res = await request(b, path, body);
    assert.equal(res.status, 404);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.doesNotMatch(await res.text(), /Private sample/);
  }
  assert.equal(store.read("student-b", left.base), undefined);
  assert.equal(store.append("student-b", right.base, { restore: left.base }), false);
  assert.equal((await request(a, editor, left, "https://example.invalid")).status, 403);
  assert.equal((await request(b, editor, { ...right, owner: "student-a" })).status, 400);
  assert.equal((await request(null, version(left.base))).status, 303);
  expire();
  assert.equal((await request(a, editor, left)).status, 401);
  assert.equal((await request(b, restore(left.base), { base: right.base })).status, 401);
  assert.deepEqual(snapshot(), before);
});

test("optional sections, order, visibility and escaped validation round-trip without writing invalid edits", async t => {
  const { login, request, open, store } = await fixture(t);
  const a = await login();
  const draft = (await open(a)).data;
  const edited = { ...draft, Projects: 'App <example> & "notes"', Certificates: "Sample", hideCertificates: "yes" };
  const invalid = await request(a, editor, { ...edited, Links: "bad link" });
  assert.equal(invalid.status, 422);
  const html = await invalid.text();
  assert.match(html, /one HTTP or HTTPS link/);
  assert.match(html, /App &lt;example&gt; &amp; &quot;notes&quot;/);
  assert.doesNotMatch(html, /<example>/);
  assert.match(html, /name="hideCertificates" value="yes" checked/);
  assert.equal((await request(a, editor, draft)).status, 422);
  assert.equal((await request(a, editor, { ...edited, hideProjects: "yes" })).status, 422);
  assert.equal((await request(a, editor, { ...edited, Skills: "s".repeat(4001) })).status, 422);
  assert.equal((await request(a, editor, { ...edited, order: "Skills,Skills" })).status, 400);
  assert.equal((await request(a, editor, { ...edited, evidence: "other" })).status, 400);
  assert.equal(store.list("student-a").length, 0);
  assert.equal((await request(a, editor, edited)).status, 303);
  const first = (await open(a)).data;
  assert.equal(first.Projects, edited.Projects);
  delete first.hideCertificates;
  first.order = "Skills,Education,Projects,Experience,Certificates,Links";
  assert.equal((await request(a, editor, first)).status, 303);
  const second = (await open(a)).data;
  const diff = await (await request(a, compare(first.base, second.base))).text();
  assert.match(diff, /Visibility/);
  assert.match(diff, /Position 1 → 2/);
  assert.doesNotMatch(diff, /Wording/);
  assert.equal((await open(a, editor + "?start=confirmed")).data.Projects, "");
  assert.equal((await open(a)).data.Projects, edited.Projects);
});

test("production never mounts the editor or creates history", async t => {
  const { request, directory } = await fixture(t, "production");
  assert.equal((await request(null, editor)).status, 404);
  assert.equal((await request(null, editor, { base: "" })).status, 404);
  assert.deepEqual(readdirSync(directory), []);
});

const exportPath = id => version(id) + "/export";

test("P07 both appearances export the selected snapshot without newer edits, hidden text or source notes", async t => {
  const { login, request, open, store } = await fixture(t);
  const a = await login();
  await request(a, "/profile", { revision: 0, intent: "confirm", projects: "Private source detail" });
  const input = {
    ...(await open(a)).data, Education: "Example College · 2023 - 2027",
    Projects: "V1 reading room\n• Checked loan dates", Skills: "Java", hideSkills: "yes",
    Links: "https://example.invalid/a?one=1&two=2", order: "Projects,Education,Links,Experience,Certificates,Skills",
  };
  assert.equal((await request(a, editor, input)).status, 303);
  const first = (await open(a)).data;
  assert.equal((await request(a, editor, { ...first, Projects: "Different V2 project" })).status, 303);
  const before = store.list("student-a");
  const snapshot = store.read("student-a", first.base);
  const page = await (await request(a, version(first.base))).text();
  assert.ok(page.includes(exportPath(first.base)));
  for (const style of ["simple", "compact"]) {
    const res = await request(a, exportPath(first.base) + "?style=" + style);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    assert.equal(res.headers.get("x-dns-prefetch-control"), "off");
    const html = await res.text();
    assert.match(html, /Print \/ Save as PDF/);
    assert.ok(html.includes(`<article class="${style}"`));
    assert.match(html, /Projects<\/h2>[\s\S]*V1 reading room[\s\S]*• Checked loan dates[\s\S]*Education<\/h2>[\s\S]*2023 - 2027[\s\S]*Links<\/h2>/);
    assert.match(html, /href="https:\/\/example.invalid\/a\?one=1&amp;two=2"/);
    assert.doesNotMatch(html, /Different V2 project|Private source detail|Java|Skills|Experience|Certificates/);
  }
  assert.deepEqual(store.list("student-a"), before);
  assert.deepEqual(store.read("student-a", first.base), snapshot);
});

test("P07 copied export URLs, including compact and HEAD, require the owning session", async t => {
  const { login, request, open, store, expire } = await fixture(t);
  const a = await login();
  const b = await login("student-b");
  for (const cookie of [a, b]) {
    await request(cookie, editor, { ...(await open(cookie)).data, Education: "Synthetic private detail" });
  }
  const path = exportPath((await open(a)).data.base);
  const snapshot = store.list("student-a");
  for (const url of [path, path + "?style=compact", path + "?owner=student-a"]) {
    for (const method of ["GET", "HEAD"]) {
      const res = await request(b, url, undefined, undefined, method);
      assert.equal(res.status, 404);
      assert.equal(res.headers.get("cache-control"), "no-store");
      assert.doesNotMatch(await res.text(), /Synthetic private detail/);
    }
  }
  assert.equal((await request(null, path)).status, 303);
  assert.equal((await request(a, exportPath("unknown"))).status, 404);
  expire();
  assert.equal((await request(a, path)).status, 303);
  assert.deepEqual(store.list("student-a"), snapshot);
});

test("P07 export escapes saved text and rejects style or version overrides", async t => {
  const { login, request, open } = await fixture(t);
  const a = await login();
  await request(a, editor, { ...(await open(a)).data, Projects: '<example> & "notes"\nExample: plain text' });
  const path = exportPath((await open(a)).data.base);
  const html = await (await request(a, path)).text();
  assert.match(html, /&lt;example&gt; &amp; &quot;notes&quot;/);
  assert.doesNotMatch(html, /<example>|href="example:/i);
  for (const query of ["style=other", "style=compact&style=simple", "version=2", "owner=student-b"]) {
    assert.equal((await request(a, path + "?" + query)).status, 400);
  }
  assert.equal((await request(a, path, { style: "compact" })).status, 404);
});

test("P07 production does not serve version exports", async t => {
  const { request, directory } = await fixture(t, "production");
  assert.equal((await request(null, exportPath("unknown"))).status, 404);
  assert.deepEqual(readdirSync(directory), []);
});
