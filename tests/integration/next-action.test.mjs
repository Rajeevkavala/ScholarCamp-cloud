import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { applicationSummary } from "../../src/modules/dashboard/dashboard.ts";
import { choose } from "../../src/modules/recommendations/next-action.ts";
import { indiaDay } from "../../src/modules/placement/placement.ts";
import { createApp } from "../../src/app/server.ts";
import { budgetKeys, dayAt, record, schedule, settings } from "../../src/modules/learning/study.ts";
import { localStudy } from "../../src/modules/learning/study-store.ts";

const day = "2028-02-28", leap = "2028-02-29", owner = "student-a", next = "/account/next";
const beforeIndia = Date.parse(day + "T18:29:59.999Z");
const midnight = Date.parse(leap);
const approve = n => ({ start: day, skill_java: "gap", skill_sql: "gap", skill_junit: "unknown",
  approve: "yes", ...Object.fromEntries(budgetKeys.map(key => [key, n.toString()])) });
const version = n => ({ ...schedule(settings("java", undefined, approve(n)), day), revision: 1 });
const review = (question, due) => ({ question, due, lastRight: 0, attempts: 1, revision: 1 });
function pick(v, { deadlines = [], time = beforeIndia, scores = [], counts = [], hidden = [] } = {}) {
  return choose({ deadlines, today: new Date(time).toISOString().slice(0, 10) }, v, scores,
    new Map(counts), indiaDay(time), new Set(hidden));
}

test("P37 only available approved steps fit the remaining 20 or 45 minutes", () => {
  for (const n of [20, 45]) {
    const v = version(n), first = pick(v);
    assert.equal(first.title, "Java · Practice");
    assert.equal(first.work.minutes, 20);
    assert.deepEqual(first, pick(v));
    const update = record(v.plan, "complete", v.plan.slots[0].id, new Date(beforeIndia).toISOString());
    const later = pick({ ...update, revision: 2 });
    if (n === 20) {
      assert.equal(later.title, "No minutes remaining today");
      assert.equal(later.work, undefined);
    } else {
      assert.equal(later.title, "Java · Build");
      assert.equal(later.work.minutes, 25);
      assert.match(later.work.budget, /25 min left/);
      assert.equal(pick(update, { counts: [["kit-1", 1]] }).work, undefined);
    }
  }
  assert.equal(pick(version(19)).work, undefined);
  assert.equal(pick(version(20), { counts: [["stack-1", 2]] }).title, "No minutes remaining today");
});

test("P37 relevant questions use exact IST midnight, stable ties and shared attempt costs", () => {
  const scores = [review("counts-1", leap), review("stack-1", day), review("dispatch-1", leap)];
  const v = version(20);
  assert.equal(pick(v, { scores }).title, "Java · Practice");
  const time = beforeIndia + 1;
  const action = pick(v, { scores, time });
  assert.equal(action.href, "/placement/counts-1/retry");
  assert.equal(action.work.minutes, 15);
  assert.match(action.work.budget, /2028-02-28 UTC/);
  assert.deepEqual(pick(v, { scores: scores.toReversed(), time }), action);
  assert.equal(pick(version(10), { scores, time }).work.minutes, 10);
  assert.equal(pick(version(9), { scores, time }).work, undefined);
  assert.equal(pick(v, { scores: [...scores, review("closure-1", day)], time }).href, "/placement/closure-1/retry");
  assert.equal(pick(v, { scores: [review("dispatch-1", "2028-02-30")] }).title, "Java · Practice");
});

test("P37 related misses rank approved lessons without adding unconfirmed gaps or unlocking later steps", () => {
  const scores = [review("counts-1", leap)];
  const v = version(65);
  assert.equal(pick(v).title, "Java · Practice");
  assert.equal(pick(v, { scores }).title, "SQL · Practice");
  assert.match(pick(v, { scores }).reason, /You missed “Count known scores”/);
  assert.equal(pick(v, { scores, hidden: [pick(v, { scores }).work.source] }).title, "Java · Practice");
  assert.equal(pick(v, { hidden: [pick(v).work.source] }).title, "SQL · Practice");
  const empty = settings("java", undefined, { ...approve(65), skill_java: "unknown", skill_sql: "unknown" });
  const step = pick(schedule(empty, day), { scores });
  assert.match(step.title, /Check one skill/);
  assert.equal(step.work, undefined);
});

test("P37 nearest manual tracker date beats reviews, includes day six and expires exactly at UTC midnight", () => {
  const row = (id, deadline = day, status = "Preparing") => ({ id, revision: 1, current: { status, appliedOn: null },
    job: { title: id, id, deadline, importedAt: day, employer: "Fictional" } });
  const rows = [row("z"), row("x", ""), row("a"), row("late", dayAt(day, 7)), row("closed", day, "Rejected"),
    row("sent", day, "Applied"), row("prior", dayAt(day, -1)), row("unknown", "2028-02-30")];
  const sample = row("00"), feed = row("01");
  sample.job.importedAt = null;
  feed.job.feedPost = "fixture";
  rows.push(sample, feed);
  const scores = [review("counts-1", day)];
  const options = list => ({ deadlines: applicationSummary(list, [{ id: "02", listing: { deadline: day },
    importedAt: day }], day).deadlines, scores });
  const v = version(20);
  const first = pick(v, options(rows));
  assert.equal(first.href, "/jobs/applications/a");
  assert.equal(first.work.minutes, 5);
  assert.match(first.reason, /unverified/);
  assert.deepEqual(first, pick(v, options(rows.toReversed())));
  assert.equal(pick(version(4), options(rows)).work, undefined);
  assert.equal(pick(version(5), options([row("six", dayAt(day, 6), "Saved")])).work.minutes, 5);
  assert.equal(pick(v, options(rows.filter(r => !["a", "z"].includes(r.id)))).work.minutes, 15);
  assert.equal(pick(v, { ...options(rows), time: midnight - 1 }).work.minutes, 5);
  assert.equal(pick(v, { ...options([row("a")]), time: midnight }).work.minutes, 15);
});

function form(html, action, values = {}) {
  const section = html.match(/<form [\s\S]*?<\/form>/g)?.find(f => f.includes(`name="action" value="${action}"`));
  assert.ok(section, action);
  return { ...Object.fromEntries([...section.matchAll(/type="hidden" name="(\w+)" value="([^"]*)"/g)]
    .map(m => [m[1], m[2]])), ...values };
}

async function fixture(t, mode = "development", flag = "1") {
  const dir = mkdtempSync(join(tmpdir(), "next-action-"));
  let time = beforeIndia;
  const now = () => time;
  const server = createApp({ NODE_ENV: mode, SCHOLARCAMP_DEMO_ACCOUNTS: flag,
    SCHOLARCAMP_DEMO_DATA_DIR: dir }, now).listen(0, "127.0.0.1");
  t.after(async () => {
    await server[Symbol.asyncDispose]();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(server, "listening");
  const origin = "http://127.0.0.1:" + server.address().port;
  async function request(cookie, path, fields, source = origin) {
    const response = await fetch(origin + path, { redirect: "manual", method: fields ? "POST" : "GET",
      headers: { connection: "close", ...cookie && { cookie }, ...fields && { origin: source } },
      body: fields && new URLSearchParams(fields) });
    if (mode === "development" && flag === "1") assert.equal(response.headers.get("cache-control"), "no-store");
    return response;
  }
  const login = async (account = owner) => {
    const result = await request(null, "/sign-in", { account });
    assert.equal(result.status, 303);
    return result.headers.get("set-cookie").split(";")[0];
  };
  async function read(user, path = "/account") {
    const result = await request(user, path);
    assert.equal(result.status, 200);
    const text = await result.text();
    assert.doesNotMatch(text, /(?:action|href|src)="https?:/);
    if (path === "/account") assert.equal(text.match(/id="step"/g)?.length, 1);
    return text;
  }
  async function post(user, path, fields, expected = 303, source) {
    const result = await request(user, path, fields, source);
    assert.equal(result.status, expected, path);
    return result.headers.get("location");
  }
  async function plan(user, n) {
    return post(user, "/study", form(await read(user, "/study"), "approve", approve(n)));
  }
  return { read, login, request, post, plan, store: localStudy(dir, now), set: value => { time = value; } };
}

test("P37 onboarding, zero, out-of-week and changed confirmed evidence are distinct", async t => {
  const f = await fixture(t), a = await f.login();
  assert.match(await f.read(a), /Start profile/);
  await f.post(a, "/profile", { revision: 0, intent: "confirm", roles: "Java" });
  assert.match(await f.read(a), /Choose a role and daily limit/);
  const plan = await f.plan(a, 0);
  assert.match(await f.read(a), /No minutes remaining today/);
  await f.post(a, plan, form(await f.read(a, plan), "approve", approve(20)));
  const before = form(await f.read(a), "dismiss");
  await f.post(a, "/profile", { revision: 1, intent: "confirm", roles: "SQL" });
  await f.post(a, next, before, 409);
  assert.match(await f.read(a), /Review your changed profile/);
  f.set(Date.parse(dayAt(day, 7)));
  const later = await f.read(await f.login());
  assert.match(later, /Choose a week that includes today/);
  assert.doesNotMatch(later, /account\/next/);
});

test("P37 source completion changes selection and rejects the stale form without adding choices", async t => {
  const f = await fixture(t), a = await f.login();
  const plan = await f.plan(a, 45);
  const before = await f.read(a);
  assert.match(before, /Java · Practice/);
  assert.match(before, /20 min estimate/);
  await f.post(a, plan, form(await f.read(a, plan), "complete"));
  const after = await f.read(a);
  assert.match(after, /Java · Build/);
  assert.match(after, /25 min left/);
  await f.post(a, next, form(before, "dismiss"), 409);
  assert.equal(f.store.next.choices(owner, day).recent.length, 0);
  assert.match(await f.read(a, "/progress"), /Java · Practice/);
});

test("P37 tracker changes, competing choices, exact retry and UTC resurface without source writes", async t => {
  const f = await fixture(t), a = await f.login();
  await f.plan(a, 45);
  const id = (await f.post(a, "/jobs", { title: "Demo & review", employer: "Sample Studio",
    description: "Build a catalogue.", deadline: leap })).split("?")[0].split("/")[2];
  const start = await f.post(a, "/jobs/applications/job/" + id, {
    request: randomUUID(), action: "start", previous: "", date: day, revision: 0 });
  const current = await f.read(a);
  assert.match(current, /Demo &amp; review/);
  assert.match(current, /5 min estimate/);
  await f.post(a, start, { request: randomUUID(), action: "Preparing", date: day, revision: 1, version: "" });
  await f.post(a, next, form(current, "dismiss"), 409);
  const [one, two] = await Promise.all([f.read(a), f.read(a)]);
  const defer = form(one, "reschedule", { untilDay: leap });
  for (const untilDay of ["", "2028-02-31"]) await f.post(a, next, { ...defer, untilDay }, 422);
  for (const untilDay of [day, dayAt(day, 31)]) await f.post(a, next, { ...defer, untilDay }, 409);
  const replies = await Promise.all([defer, defer].map(body => f.post(a, next, body)));
  assert.deepEqual(replies, ["/account#step", "/account#step"]);
  await f.post(a, next, form(two, "dismiss"), 409);
  await f.post(a, next, { ...defer, untilDay: dayAt(day, 2) }, 409);
  assert.match(await f.read(a), /Reconsider from 2028-02-29 UTC/);
  assert.equal(f.store.next.choices(owner, day).recent.length, 1);
  assert.equal(f.store.read(owner).revision, 1);
  f.set(midnight - 1);
  const later = await f.login();
  const old = await f.read(later);
  assert.match(old, /id="step"[^>]*>Java · Practice/);
  f.set(midnight);
  await f.post(later, next, form(old, "dismiss"), 409);
  const back = await f.read(later);
  assert.match(back, /id="step"[^>]*>Check the date/);
  const results = await Promise.all([back, await f.read(later)].map(html => f.request(later, next, form(html, "dismiss"))));
  assert.deepEqual(results.map(r => r.status).sort(), [303, 409]);
  assert.equal(f.store.next.choices(owner, leap).recent.length, 2);
  assert.doesNotMatch((await f.read(later)).split("</section>")[0], /Demo &amp; review/);
});

test("P37 recording a submission at the source retires the date without a dashboard action", async t => {
  const f = await fixture(t), a = await f.login();
  await f.plan(a, 20);
  const id = (await f.post(a, "/jobs", { title: "Sample job", employer: "Example Studio",
    description: "Design a timetable.", deadline: day })).split("?")[0].split("/")[2];
  const path = await f.post(a, "/jobs/applications/job/" + id, {
    request: randomUUID(), action: "start", previous: "", date: day, revision: 0 });
  const active = await f.read(a);
  assert.match(active, /5 min estimate/);
  await f.post(a, path, { request: randomUUID(), action: "record-applied", date: day, revision: 1, version: "" });
  await f.post(a, next, form(active, "dismiss"), 409);
  const retired = await f.read(a);
  assert.match(retired, /id="step"[^>]*>Java · Practice/);
  assert.doesNotMatch(retired, /5 min estimate|Recent dashboard choices/);
});

test("P37 postponement survives explicit replans but never schedules a new lesson", async t => {
  const f = await fixture(t), a = await f.login();
  const plan = await f.plan(a, 20);
  const before = f.store.read(owner);
  const defer = form(await f.read(a), "reschedule", { untilDay: dayAt(day, 2) });
  await f.post(a, next, defer);
  assert.deepEqual(f.store.read(owner), before);
  assert.match(await f.read(a), /No eligible task fits/);
  f.set(midnight);
  const b = await f.login();
  const revised = await f.post(b, plan, form(await f.read(b, plan), "replan"));
  assert.equal(f.store.read(owner).plan.start, leap);
  assert.match(await f.read(b), /No eligible task fits/);
  f.set(midnight + 86400000);
  const c = await f.login();
  // SQL was already allocated to this day. Java is still a missed lesson.
  const saved = f.store.read(owner);
  assert.deepEqual(saved.plan.slots.slice(0, 2).map(s => s.date), [leap, dayAt(day, 2)]);
  assert.match(await f.read(c), /id="step"[^>]*>SQL · Practice/);
  assert.deepEqual(f.store.read(owner), saved);
  await f.post(c, revised, form(await f.read(c, revised), "replan"));
  assert.match(await f.read(c), /id="step"[^>]*>Java · Practice/);
  assert.equal(f.store.next.choices(owner, dayAt(day, 2)).recent.length, 1);
});

test("P37 IST transition invalidates earlier decision and a correct retry clears the current review", async t => {
  const f = await fixture(t), a = await f.login(), question = "/placement/dispatch-1";
  await f.plan(a, 45);
  await f.post(a, question, form(await f.read(a, question), "answer", { response: "example" }));
  const before = await f.read(a);
  assert.match(before, /35 min left/);
  f.set(beforeIndia + 1);
  await f.post(a, next, form(before, "dismiss"), 409);
  const current = await f.read(a);
  assert.match(current, /due 2028-02-29 IST/);
  assert.doesNotMatch(current, /overriding/i);
  await f.post(a, question, form(await f.read(a, question + "/retry"), "retry", { response: "overriding" }));
  await f.post(a, next, form(current, "dismiss"), 409);
  const after = await f.read(a);
  assert.match(after, /25 min left/);
  assert.match(after, /Java · Practice/);
  assert.equal(f.store.placement.list(owner)[0].due, "");
});

test("P37 only the signed-in form owner can change the dashboard, including identical plans and expired sessions", async t => {
  const f = await fixture(t), a = await f.login(), b = await f.login("student-b");
  await f.plan(a, 20);
  await f.plan(b, 20);
  const change = form(await f.read(a), "dismiss");
  await f.post(null, next, change, 401);
  await f.post(b, next, change, 409);
  await f.post(await f.login(), next, change, 409);
  await f.post(a, next, change, 403, "https://example.invalid");
  for (const altered of [{ owner }, { href: "/" }, { action: "complete" }, { action: ["dismiss", "dismiss"] }]) {
    await f.post(a, next, { ...change, ...altered }, 400);
  }
  await f.post(a, next + "?owner=student-b", change, 400);
  await f.post(a, next, change);
  await f.post(a, next, change);
  assert.match(await f.read(a), /Dismissed/);
  assert.doesNotMatch(await f.read(b), /Dismissed|Recent dashboard choices/);
  assert.match(await f.read(b), /Java · Practice/);
  assert.equal(f.store.next.choices(owner, day).recent.length, 1);
  f.set(beforeIndia + 1800000);
  await f.post(a, next, change, 401);
  assert.equal((await f.request(a, "/account")).status, 303);
  for (const [mode, flag] of [["production", "1"], ["development", "0"]]) {
    const off = await fixture(t, mode, flag);
    await off.post(null, next, change, 404);
    assert.equal((await off.request(null, "/account")).status, 404);
  }
});
