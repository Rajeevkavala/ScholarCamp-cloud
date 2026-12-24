import assert from "node:assert/strict";
import { test } from "node:test";
import { utcDay } from "../../src/modules/jobs/discovery.ts";
import { indiaDay, questions } from "../../src/modules/placement/placement.ts";
import { initial } from "../../src/modules/placement/placement-store.ts";
import { calendar, costs, definition, original, progress, revise } from "../../src/modules/placement/prep-track.ts";
import { evidenceFor, record, schedule, summary } from "../../src/modules/learning/study.ts";

const start = "2028-02-28";
const time = Date.parse(start + "T18:29:59Z");
const track = { revision: 0, definition: original, retired: [] };
const score = (id, marks, due = "") => ({
  ...initial(id), attempts: marks.length, correct: marks.filter(Boolean).length, lastRight: marks.at(-1), due,
});
const ids = items => items.map(i => i.q.id);
const planFor = (minutes, gaps = []) => schedule({ role: "java", profile: 0, start, minutes,
  evidence: evidenceFor("java").map(e => gaps.includes(e.skill) ? { ...e, choice: "gap" } : e) }, start).plan;

test("P33 original track validates against the existing directory and supports both progressions", () => {
  const fields = {
    source: "SC-P27-1", edition: "01", progression: "levels", order: original.order.join(" "),
    logic: "40", software: "30", data: "30",
  };
  assert.deepEqual(definition(fields), original);
  assert.equal(questions.length, 10);
  for (const input of [{ order: "" }, { order: "stack-1 stack-1 dispatch-1 counts-1" }, { order: "stack-1 unknown" },
    { order: "counts-1 dispatch-1 stack-1" }, { order: "stack-1 dispatch-1" }, { progression: "any" },
    { source: "employer" }, { edition: "x1" }, { data: "0", logic: "70" }, { data: "30.0" },
    { logic: "41" }, { software: "-1" }, { data: "101" }]) {
    assert.equal(typeof definition({ ...fields, ...input }), "string");
  }
  const next = definition({ ...fields, order: "crates-1\nstack-1 counts-1", progression: "sequence",
    software: "0", data: "60" });
  assert.equal(typeof next, "object");
  const updated = revise(track, next);
  assert.deepEqual(ids(progress(updated, [], start).ready), ["crates-1"]);
  assert.deepEqual(ids(progress(updated, [score("crates-1", [1])], start).ready), ["stack-1"]);
  assert.deepEqual(ids(progress(track, [], start).ready), ["stack-1", "crates-1", "dispatch-1"]);
});

test("P33 progress counts each active ID once, reconciles old misses and keeps retired history outside the denominator", () => {
  const scores = [score("stack-1", [1, 1, 0], start), score("crates-1", [0, 1]),
    score("dispatch-1", [1]), score("kit-1", [1, 1, 0], start), score("unknown", [1])];
  const report = progress(track, scores, start);
  assert.equal(report.done, 3);
  assert.equal(report.weighted, 55);
  assert.deepEqual(report.topics[0], { area: "logic", weight: 40, total: 2, done: 2, attempts: 5, misses: 2 });
  assert.deepEqual(ids(report.ready), ["counts-1", "closure-1", "quantum-1"]);
  assert.deepEqual(ids(report.reviews), ["stack-1"]);
  assert.equal(report.resume.q.id, "stack-1");
  const shorter = revise(track, { ...original, order: ["dispatch-1"], weights: { logic: 0, software: 100, data: 0 } });
  const current = progress(shorter, scores, start);
  assert.equal(current.weighted, 100);
  assert.equal(current.done, 1);
  assert.equal(current.resume, undefined);
  assert.equal(current.reviews.length, 0);
  assert.equal(current.retired.find(i => i.q.id === "stack-1").score.attempts, 3);
  assert.deepEqual(progress(revise(shorter, original), scores, start), report);
});

test("P33 one calendar slot per question, review priority at IST midnight and no duplicate unfinished item", () => {
  const due = "2028-02-29";
  const scores = [score("stack-1", [0, 0], due), score("dispatch-1", [1], due)];
  const plan = planFor([30, 15, 10, 0, 0, 0, 0]);
  const usage = new Map([["stack-1", 2], ["kit-1", 4]]);
  for (const delta of [0, 1000, 2000]) {
    const when = time + delta;
    assert.equal(utcDay(when), start);
    const report = progress(track, scores, indiaDay(when));
    assert.deepEqual(ids(report.reviews), ["stack-1", "dispatch-1"]);
    assert.deepEqual(ids(report.ready), ["crates-1"]);
    const { week, waiting } = calendar(track, report, plan, usage, when);
    assert.equal(week[0].used, 20);
    assert.deepEqual(ids(week.flatMap(d => d.items)), delta ? ["stack-1", "dispatch-1", "crates-1"]
      : ["crates-1", "stack-1", "dispatch-1"]);
    assert.equal(report.resume.q.id, week[0].items[0].q.id);
    assert.equal(waiting.length, 0);
  }
  const cleared = progress(track, [score("stack-1", [0])], start);
  assert.equal(cleared.reviews.length, 0);
  assert.equal(cleared.resume.q.id, "stack-1");
});

test("P33 budgets include P26 marks, open lessons and retries across mixed, full, paused and absent weeks", () => {
  const scores = [score("counts-1", [0], start), score("crates-1", [0], start), score("dispatch-1", [1], start)];
  const report = progress(track, scores, start);
  const usage = new Map([["counts-1", 1]]);
  const first = planFor(Array(7).fill(45), ["java"]);
  const marked = record(first, "complete", first.slots[0].id, new Date(time).toISOString()).plan;
  const before = structuredClone(marked);
  const calendarFor = plan => calendar(track, report, plan, usage, time);
  const { week } = calendarFor(marked);
  assert.deepEqual([week[0].marked, week[0].reserved, week[0].minutes], [20, 25, 0]);
  assert.equal(week[1].reserved, 45);
  assert.equal(week[1].minutes, 0);
  assert.deepEqual(marked, before);
  assert.equal(calendarFor(undefined).waiting.length, 4);
  assert.equal(calendarFor(planFor(Array(7).fill(0))).waiting.length, 4);
  for (let i = 0; i < 100; i++) {
    const minutes = Array.from({ length: 7 }, (_, day) => (i * 17 + day * 13) % 82);
    const plan = planFor(minutes, ["java", "sql"]);
    const result = calendarFor(plan);
    const pending = [...result.week.flatMap(d => d.items), ...result.waiting];
    assert.deepEqual(ids(pending).sort(), ids([...report.ready, ...report.reviews]).sort());
    for (const [n, day] of result.week.entries()) {
      assert.equal(day.reserved, summary(plan).week[n].minutes);
      assert.equal(day.minutes, day.items.reduce((sum, i) => sum + costs[i.q.difficulty], 0));
      assert.ok(day.minutes <= Math.max(0, day.limit - day.marked - day.reserved - day.used));
    }
  }
  const later = calendar(track, report, first, new Map(), time + 86400000 * 8);
  assert.equal(later.waiting.length, 4);
});
