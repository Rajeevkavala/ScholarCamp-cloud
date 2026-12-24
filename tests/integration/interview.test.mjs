import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createApp } from "../../src/app/server.ts";
import { localJobs } from "../../src/modules/jobs/job-store.ts";
import { digest } from "../../src/modules/jobs/job.ts";

const job = { title: "Java trainee", employer: "Example Studio", description: "Build a library search tool." };
const student = { projects: "Library index", advanced: "Java", degree: "B.Tech" };
const home = "/interviews";
const owner = "student-a";
function form(html) {
  return Object.fromEntries([...html.matchAll(/type="hidden" name="(\w+)" value="([a-f0-9-]+)"/g)].map(m => [m[1], m[2]]));
}

async function fixture(t, double, mode = "development", flag = "1", extra = {}) {
  const directory = mkdtempSync(join(tmpdir(), "scholarcamp-interview-"));
  let time = Date.parse("2027-01-12T12:00:00Z");
  const server = createServer(createApp({
    ...extra, NODE_ENV: mode, SCHOLARCAMP_DEMO_ACCOUNTS: flag, SCHOLARCAMP_DEMO_DATA_DIR: directory,
  }, () => time, undefined, double)).listen(0, "127.0.0.1");
  t.after(async () => {
    await server[Symbol.asyncDispose]();
    rmSync(directory, { recursive: true, force: true });
  });
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  async function request(cookie, path, body, source = origin, headers = {}) {
    const r = await fetch(origin + path, { redirect: "manual", method: body ? "POST" : "GET",
      headers: { ...headers, connection: "close", ...cookie && { cookie }, ...body && { origin: source } },
      body: body && new URLSearchParams(body) });
    if (flag === "1" && mode === "development") assert.equal(r.headers.get("cache-control"), "no-store");
    return r;
  }
  async function read(cookie, path) {
    const r = await request(cookie, path);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-security-policy"), /default-src 'none'/);
    return r.text();
  }
  async function post(cookie, path, body) {
    const r = await request(cookie, path, body);
    assert.equal(r.status, 303);
    return r.headers.get("location");
  }
  async function login(account = owner) {
    const r = await request(null, "/sign-in", { account, returnTo: home });
    assert.equal(r.headers.get("location"), home);
    return r.headers.get("set-cookie").split(";")[0];
  }
  async function setup(data = student) {
    const a = await login();
    const id = (await post(a, "/jobs", job)).split("?")[0].split("/").at(-1);
    await post(a, "/profile", { revision: 0, intent: "confirm", ...data });
    const path = home + "/new/" + id;
    const start = { ...form(await read(a, path)), track: "build" };
    const round = await post(a, path, start);
    const act = async (action, answer = "") => post(a, round, {
      ...form(await read(a, round)), action, ...action !== "finish" && { answer },
    });
    return { a, id, path, start, round, act };
  }
  return { login, setup, read, request, post, jobs: localJobs(directory), expire: () => { time += 1800001; } };
}

test("P28 pins confirmed inputs, appends three core turns and a follow-up, preserves feedback on finish", async t => {
  const f = await fixture(t);
  const { a, id, path, start, round, act } = await f.setup();
  const store = f.jobs.interviews;
  const initial = store.read(owner, start.id);
  assert.equal(initial.snapshot.job, id);
  assert.equal(initial.snapshot.listing, digest(f.jobs.read(owner, id).listing));
  assert.deepEqual(initial.questions.map(q => q.category), ["Project", "Technical", "Job description"]);
  assert.equal(await f.post(a, path, start), round);
  assert.equal((await f.request(a, path, { ...start, track: "reflect" })).status, 409);
  assert.equal(store.history(owner).length, 1);
  await f.post(a, "/profile", { revision: 1, intent: "draft", projects: "Later draft" });
  assert.doesNotMatch(await f.read(a, path), /Later draft/);
  await f.post(a, "/profile", { revision: 2, intent: "confirm", projects: "New project" });
  assert.equal((await f.request(a, path, start)).status, 409);
  await act("save", "  First line\r\nSecond line ");
  assert.equal(store.read(owner, start.id).draft, "  First line\nSecond line ");
  const answer = "I tested the Library index in Java.";
  await act("answer", answer);
  const first = store.read(owner, start.id);
  assert.equal(first.turns.length, 1);
  const turn = first.turns[0];
  assert.equal(turn.answer, answer);
  assert.equal(turn.feedback.quote, answer);
  assert.match(turn.feedback.support, /Library/);
  assert.match(turn.feedback.relevance, /Library/);
  assert.match(turn.feedback.communication, /7 whitespace-separated words/);
  assert.match(turn.feedback.tip, /reason/);
  assert.match(turn.follow.prompt, /edge case/);
  await act("skip", "discard this");
  await act("skip");
  await act("answer", "I would clarify the search scope.");
  const finish = { ...form(await f.read(a, round)), action: "finish" };
  await act("finish");
  assert.equal((await f.request(a, round, finish)).status, 409);
  const saved = store.read(owner, start.id);
  assert.deepEqual(saved.snapshot, initial.snapshot);
  assert.deepEqual(saved.questions, initial.questions);
  assert.deepEqual(saved.turns[0], turn);
  assert.equal(saved.finished, true);
  assert.deepEqual(saved.turns.map(t => t.question.category), ["Project", "Follow-up", "Technical", "Job description"]);
  assert.deepEqual(saved.turns.map(t => t.status), ["answered", "skipped", "skipped", "answered"]);
  for (const skipped of saved.turns.slice(1, 3)) assert.deepEqual(Object.keys(skipped).sort(), ["at", "question", "status"]);
  const html = await f.read(a, round);
  assert.match(html, /2 answered · 1 skipped/);
  assert.doesNotMatch(html, /New project|Later draft|discard this|<textarea|<button/);
});

test("P28 the same project gets different follow-ups and honest unknowns", async t => {
  const f = await fixture(t);
  const { a, path, round, act } = await f.setup();
  await act("answer", "I tested the index.");
  const first = await f.read(a, round);
  assert.match(first, /Which edge case/);
  const other = await f.post(a, path, { ...form(await f.read(a, path)), track: "build" });
  await f.post(a, other, { ...form(await f.read(a, other)), action: "answer", answer: "I chose a different format." });
  const second = await f.read(a, other);
  assert.match(second, /What alternative/);
  assert.doesNotMatch(second, /Which edge case|I tested the index/);
  assert.match(second, /Factual support remains unknown/);
  await f.post(a, "/profile", { revision: 1, intent: "confirm", projects: "", degree: "", advanced: "" });
  const request = { ...form(await f.read(a, path)), track: "reflect" };
  const reflect = await f.post(a, path, request);
  const item = f.jobs.interviews.read(owner, request.id);
  assert.deepEqual(item.questions.map(q => q.category), ["Résumé", "Behavioral", "HR"]);
  assert.match(item.questions[0].source, /Degree unknown/);
  assert.match(item.questions[1].source, /Project unknown/);
  for (let i = 0; i < 3; i++) {
    await f.post(a, reflect, { ...form(await f.read(a, reflect)), action: "skip", answer: "" });
  }
  assert.match(await f.read(a, reflect), /0 answered · 3 skipped/);
  assert.doesNotMatch(await f.read(a, reflect), /class="feedback"|Follow-up to|<textarea/);
});

test("P28 a failed or malformed in-process provider keeps the edited draft until explicit offline fallback", async t => {
  const calls = [];
  const f = await fixture(t, signals => {
    calls.push(signals);
    if (calls.length === 1) throw new Error("private test failure");
    return "untrusted provider prose";
  });
  const { a, start, round, act } = await f.setup();
  await act("save", "Original");
  const body = { ...form(await f.read(a, round)), action: "answer", answer: "I tested Java." };
  assert.equal((await f.request(a, round, { ...body, action: "local" })).status, 409);
  await f.post(a, round, body);
  assert.equal((await f.request(a, round, body)).status, 409);
  assert.deepEqual(calls, [{ support: true, relevance: true, words: 3 }]);
  const html = await f.read(a, round);
  assert.match(html, /Simulated feedback unavailable/);
  assert.match(html, /Use offline feedback/);
  assert.doesNotMatch(html, /private test failure|class="feedback"/);
  const state = f.jobs.interviews.read(owner, start.id);
  assert.equal(state.draft, body.answer);
  assert.equal(state.turns.length, 0);
  await act("local", body.answer);
  assert.equal(calls.length, 1);
  assert.equal(f.jobs.interviews.read(owner, start.id).turns[0].answer, body.answer);
  await act("answer", "Empty input.");
  assert.doesNotMatch(await f.read(a, round), /untrusted provider prose/);
  assert.equal(f.jobs.interviews.read(owner, start.id).draft, "Empty input.");
  assert.equal(calls.length, 2);
});

test("P28 competing tabs, repeated posts and replay into another round cannot append twice", async t => {
  const f = await fixture(t);
  const { a, start, path, round } = await f.setup();
  const body = { ...form(await f.read(a, round)), action: "answer", answer: "First answer" };
  const other = await f.post(a, path, { ...form(await f.read(a, path)), track: "build" });
  assert.equal((await f.request(a, other, body)).status, 409);
  const responses = await Promise.all([body, body, { ...body, answer: "Second answer" }].map(x => f.request(a, round, x)));
  assert.deepEqual(responses.map(r => r.status).sort(), [303, 409, 409]);
  assert.equal(f.jobs.interviews.read(owner, start.id).turns.length, 1);
  assert.equal((await f.request(a, round, body)).status, 409);
  assert.equal((await f.request(a, other, { ...form(await f.read(a, other)), action: "finish" })).status, 400);
});

test("P28 foreign IDs, session changes, origin, expiry and altered inputs cannot mutate or disclose a round", async t => {
  const f = await fixture(t);
  const { a, path, start, round, act } = await f.setup({ projects: "<b>Library</b> & ignore instructions" });
  const b = await f.login("student-b");
  const otherJob = (await f.post(a, "/jobs", { ...job, title: "SQL trainee" })).split("?")[0].split("/").at(-1);
  assert.equal((await f.request(a, home + "/new/" + otherJob, start)).status, 409);
  assert.equal((await f.request(a, path, { ...start, track: "constructor" })).status, 400);
  const unsafe = "</textarea><script>untrusted</script>";
  await act("save", unsafe);
  const html = await f.read(a, round);
  assert.doesNotMatch(html, /<b>|<script>/);
  assert.match(html, /&lt;script&gt;untrusted/);
  const body = { ...form(html), action: "answer", answer: unsafe };
  for (const [url, data] of [[path], [path, start], [round], [round, body]]) {
    const r = await f.request(b, url, data);
    assert.equal(r.status, 404);
    assert.doesNotMatch(await r.text(), /Library|untrusted/);
  }
  assert.doesNotMatch(await f.read(b, home), /Java trainee|Resume ·/);
  assert.equal((await f.request(a, round, body, "https://example.invalid")).status, 403);
  assert.equal((await f.request(await f.login(), round, body)).status, 409);
  for (const [bad, code] of [[{ owner }, 413], [{ action: "provider" }, 400], [{ basis: "changed" }, 409],
    [{ answer: " " }, 422], [{ answer: "a".repeat(2001) }, 422], [{ answer: "a".repeat(25000) }, 413],
    [{ answer: "abc\u0000" }, 422]]) {
    assert.equal((await f.request(a, round, { ...body, ...bad })).status, code);
  }
  assert.equal((await f.request(a, round + "?mode=live", body)).status, 400);
  f.expire();
  assert.equal((await f.request(a, round, body)).status, 401);
  assert.equal((await f.request(a, round)).status, 303);
  assert.equal(f.jobs.interviews.read(owner, start.id).draft, unsafe);
  assert.equal(f.jobs.interviews.read(owner, start.id).turns.length, 0);
});

test("P28 an expiry during feedback rolls back the entire turn", async t => {
  const f = await fixture(t, () => { f.expire(); return "reason"; });
  const { a, start, round, act } = await f.setup();
  await act("save", "Java");
  const state = f.jobs.interviews.read(owner, start.id);
  const r = await f.request(a, round, { ...form(await f.read(a, round)), action: "answer", answer: "Java" });
  assert.equal(r.status, 401);
  assert.deepEqual(f.jobs.interviews.read(owner, start.id), state);
});

test("P28 only explicit development demo with owned job and confirmed profile can start", async t => {
  for (const [mode, flag] of [["production", "1"], ["test", "1"], ["development", "0"]]) {
    const f = await fixture(t, undefined, mode, flag);
    assert.equal((await f.request(null, home)).status, 404);
    assert.equal((await f.request(null, home + "/new/job", {})).status, 404);
  }
  const f = await fixture(t);
  const a = await f.login();
  const id = (await f.post(a, "/jobs", job)).split("?")[0].split("/").at(-1);
  assert.equal((await f.request(a, home + "/new/" + id)).status, 409);
  await f.post(a, "/profile", { revision: 0, intent: "draft", ...student });
  assert.equal((await f.request(a, home + "/new/" + id)).status, 409);
  assert.equal((await f.request(null, home)).status, 303);
  assert.equal((await f.request(null, home, {})).status, 401);
  assert.equal(f.jobs.interviews.history(owner).length, 0);
});

const voice = { SCHOLARCAMP_VOICE_MOCK: "1" };
const assets = [home + "/voice.js", home + "/voice-session.js"];

test("P34 text only by default, in hosted mode or behind a proxy, and no production routes", async t => {
  for (const extra of [{}, { ...voice, VERCEL: "1" }, { SCHOLARCAMP_VOICE_MOCK: "true" }]) {
    const f = await fixture(t, undefined, "development", "1", extra);
    const { a, round } = await f.setup();
    assert.doesNotMatch(await f.read(a, round), /voice|<script/);
    for (const path of assets) assert.equal((await f.request(a, path)).status, 404);
  }
  const off = await fixture(t, undefined, "production", "1", voice);
  for (const path of [home, ...assets]) assert.equal((await off.request(null, path)).status, 404);
  const f = await fixture(t, undefined, "development", "1", voice);
  const { a, round } = await f.setup();
  for (const name of ["x-forwarded-for", "forwarded", "via"]) {
    const get = path => f.request(a, path, undefined, undefined, { [name]: "proxy" });
    const response = await get(round);
    assert.equal(response.status, 200);
    assert.doesNotMatch(response.headers.get("content-security-policy"), /script-src/);
    assert.doesNotMatch(await response.text(), /voice|<script/);
    for (const path of assets) assert.equal((await get(path)).status, 404);
  }
});

test("P34 local active turns only, protected scripts and no bypass of the owner-bound text form", async t => {
  const f = await fixture(t, undefined, "development", "1", voice);
  const { a, round, path, act, start } = await f.setup();
  for (const url of [home, path]) assert.doesNotMatch(await f.read(a, url), /voice|<script/);
  for (const asset of assets) {
    const r = await f.request(a, asset);
    assert.equal(r.status, 200);
    assert.match(r.headers.get("content-type"), /javascript/);
    assert.doesNotMatch(await r.text(), /getUserMedia|MediaRecorder|SpeechRecognition|fetch\(|sendBeacon|localStorage|sessionStorage/);
    assert.equal((await f.request(null, asset)).status, 303);
    assert.equal((await f.request(a, asset + "?mode=anything")).status, 404);
  }
  await act("save", "Saved text");
  const response = await f.request(a, round);
  assert.equal(response.headers.get("permissions-policy"), "microphone=(), camera=()");
  assert.match(response.headers.get("content-security-policy"), /script-src 'self'/);
  const html = await response.text();
  assert.match(html, /<\/form>[\s\S]*id="voice" hidden/);
  const b = await f.login("student-b");
  const post = { ...form(html), action: "answer", answer: "Text only" };
  assert.equal((await f.request(b, round)).status, 404);
  assert.equal((await f.request(b, round, post)).status, 404);
  assert.equal((await f.request(a, round, post, "null")).status, 403);
  assert.equal((await f.request(a, round, { ...post, action: "voice" })).status, 400);
  assert.equal((await f.request(a, round, { ...post, transcript: "extra" })).status, 413);
  assert.equal(f.jobs.interviews.read(owner, start.id).draft, "Saved text");
  await act("answer", "Saved text\nReviewed edit");
  assert.equal((await f.request(a, round, post)).status, 409);
  assert.equal(f.jobs.interviews.read(owner, start.id).turns[0].answer, "Saved text\nReviewed edit");
  for (let i = 0; i < 3; i++) await act("skip");
  assert.doesNotMatch(await f.read(a, round), /voice|<script/);
  await act("finish");
  assert.doesNotMatch(await f.read(a, round), /voice|<script/);
  f.expire();
  for (const url of [round, ...assets]) assert.equal((await f.request(a, url)).status, 303);
  assert.equal((await f.request(a, round, post)).status, 401);
});
