import assert from "node:assert/strict";
import { test } from "node:test";
import { lessons, roles } from "../../src/modules/learning/study-catalog.ts";
import { dayAt, evidenceFor, record, replan, schedule, summary, tasks } from "../../src/modules/learning/study.ts";

const start = "2028-02-28";
const daily = Array(7).fill(45);
const input = (role = "java", minutes = daily, date = start) => ({
  role, start: date, minutes, profile: 0, evidence: evidenceFor(role).map(e => ({ ...e, choice: "gap" })),
});
const mark = (plan, unit, date = start) => record(plan, "complete", unit.id, date + "T12:00:00Z");

function partition(plan) {
  const { week, backlog, done, total } = summary(plan);
  assert.equal(week.length, 7);
  const scheduled = week.flatMap(d => d.scheduled);
  assert.equal(scheduled.length + backlog.length + done, total);
  assert.equal(new Set([...plan.completed.map(c => c.lesson.id), ...scheduled.map(t => t.id),
    ...backlog.map(t => t.id)]).size, plan.completed.length + scheduled.length + backlog.length);
  for (const day of week) {
    assert.equal(day.minutes, day.scheduled.reduce((sum, unit) => sum + unit.minutes, 0));
    assert.ok(day.minutes <= Math.max(0, day.limit - day.spent));
  }
  return week;
}

test("P26 ten role paths with original exercises, 45-minute days, delayed reviews and stable IDs", () => {
  assert.deepEqual(Object.values(roles).map(r => r.title), [
    "Java", "Full-stack", "Frontend", "Backend", "SDE", "AI/ML", "Data analyst", "Data engineer", "Cloud", "DevOps",
  ]);
  for (const role of Object.keys(roles)) {
    const { plan } = schedule(input(role), start);
    assert.deepEqual(schedule(input(role), start).plan, plan);
    assert.deepEqual(replan(plan, start).plan, plan);
    const days = partition(plan);
    assert.deepEqual(days.map(d => d.minutes), [45, 45, 45, 45, 45, 45, 0]);
    assert.equal(days[1].date, "2028-02-29");
    assert.equal(days[6].date, "2028-03-05");
    assert.equal(plan.slots.length, 12);
    for (const item of tasks(plan)) {
      assert.ok(item.level && item.objective.length > 20);
      assert.doesNotMatch(item.objective, /https?:/);
    }
    for (const skill of roles[role].skills) {
      const dates = lessons(skill).map(t => plan.slots.find(s => s.id === t.id).date);
      assert.ok(dates[0] <= dates[1] && dates[1] < dates[2] && dates[2] <= dates[3]);
    }
  }
});

test("P26 mixed minutes, zero, backlog, review capacity and prerequisite order under varied limits", () => {
  const mixed = [0, 20, 25, 0, 15, 30, 10];
  const { plan } = schedule(input("java", mixed), start);
  assert.deepEqual(partition(plan).map(d => d.minutes), [0, 20, 25, 0, 15, 30, 0]);
  assert.equal(summary(plan).backlog.length, 8);
  const tiny = schedule(input("java", [45, 14, 0, 0, 0, 0, 0]), start).plan;
  assert.equal(summary(tiny).backlog[0].step, "Review");
  for (let i = 0; i < 256; i++) {
    const minutes = Array.from({ length: 7 }, (_, j) => (i * (19 + j * j)) % (27 + j * 11));
    const week = schedule(input("cloud", minutes), start).plan;
    partition(week);
    for (const skill of roles.cloud.skills) {
      const dates = lessons(skill).map(t => week.slots.find(s => s.id === t.id)?.date);
      for (let n = 1; n < 4; n++) {
        if (dates[n]) assert.ok(dates[n - 1] && (n === 2 ? dates[n - 1] < dates[n] : dates[n - 1] <= dates[n]));
      }
    }
    assert.deepEqual(replan(week, start).plan, week);
  }
});

test("P26 exact match, aliases and conflicts remain distinct from student-approved gaps", () => {
  const profile = { revision: 1, facts: { skills: [
    { name: "JavaScript", proficiency: "advanced" }, { name: "Structured Query Language", proficiency: "beginner" },
    { name: "JUnit", proficiency: "advanced" }, { name: "JUnit", proficiency: "beginner" },
  ] } };
  const evidence = evidenceFor("java", profile);
  assert.deepEqual(evidence.map(item => item.source), [
    "Unknown · no exact confirmed entry", "Listed · beginner", "Uncertain · conflicting profile levels",
  ]);
  assert.deepEqual(tasks({ evidence }), []);
  evidence[1].choice = "covered";
  evidence[2].choice = "gap";
  assert.deepEqual(tasks({ evidence }), lessons("junit"));
});

test("P26 two shared SQL completions survive a pause, different role, changed date and budget", () => {
  const [practice, build, review] = lessons("sql");
  const original = schedule(input("analyst"), start).plan;
  assert.equal(mark(original, build), undefined);
  const one = mark(original, practice).plan;
  assert.equal(mark(one, practice), undefined);
  const two = mark(one, build).plan;
  assert.equal(mark(two, review), undefined);
  const paused = schedule(input("engineer", Array(7).fill(0)), start, two).plan;
  assert.equal(paused.slots.length, 0);
  assert.equal(summary(paused).done, 2);
  assert.equal(summary(paused).backlog.length, 10);
  const smaller = schedule(input("backend", Array(7).fill(30)), start, paused).plan;
  assert.equal(partition(smaller)[0].minutes, 0);
  assert.equal(partition(smaller)[0].spent, 45);
  const shifted = schedule(input("java", daily, "2028-03-08"), start, smaller).plan;
  assert.deepEqual(shifted.completed, two.completed);
  assert.equal(shifted.completed[0].role, "analyst");
  assert.equal(shifted.completed[0].evidence.choice, "gap");
  assert.equal(shifted.slots.filter(s => s.id === review.id).length, 1);
  assert.equal(summary(shifted).done, 2);
  partition(shifted);
  const unrelated = schedule(input("devops"), start, shifted).plan;
  assert.equal(summary(unrelated).done, 0);
  assert.equal(unrelated.completed.length, 2);
});

test("P26 skip blocks dependent tasks and missed-date replanning rotates budgets without duplication", () => {
  const { plan } = schedule(input("java", [45, 30, 0, 45, 40, 45, 30]), start);
  const date = dayAt(start, 5); // SQL and JUnit practice on Mar 3 are now missed.
  const first = lessons("java")[0];
  const skipped = record(plan, "skip", first.id, start + "T12:00:00Z").plan;
  assert.equal(summary(skipped).done, 0);
  assert.equal(skipped.slots.filter(s => s.id.includes("/java/")).length, 0);
  assert.equal(mark(skipped, first), undefined);
  assert.equal(mark(plan, first, date), undefined);
  const result = replan(skipped, date);
  assert.match(result.reason, /Reconsidered 2 missed tasks/);
  assert.match(result.reason, /Reconsidered 1 skipped task/);
  assert.deepEqual(result.plan.minutes, [45, 30, 45, 30, 0, 45, 40]);
  assert.ok(result.plan.slots.every(s => s.date >= date));
  assert.deepEqual(replan(result.plan, date).plan, result.plan);
  assert.equal(result.plan.slots.filter(s => s.id === first.id).length, 1);
  partition(result.plan);
});
