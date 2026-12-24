import assert from "node:assert/strict";
import { test } from "node:test";
import { progress, lastWeek } from "../../src/modules/analytics/progress.ts";
import { lessons } from "../../src/modules/learning/study-catalog.ts";

const time = "2028-02-29T18:30:00.000Z";
const today = time.slice(0, 10);
const week = lastWeek(today);
function report(options = {}) {
  const { through = time, range = week, rows = [], saved = [], study, reviews = [] } = options;
  return progress(Date.parse(through), range, rows, saved, study, reviews);
}
function event(revision, status, at, date = at.slice(0, 10)) {
  return { revision, kind: status === "Saved" ? "start" : status === "Applied" ? "applied" : "stage",
    step: { status, date, resume: null }, at };
}
function history(id, events, deadline = "") {
  return { id, attempt: 1, revision: Math.max(...events.map(e => e.revision)),
    job: { id: "job-" + id, title: "Example", employer: "Demo", deadline }, events };
}

test("P29 cutoff includes exact instants and deduplicates both event revisions and attempts", () => {
  const start = event(1, "Saved", "2028-02-22T23:59:59.999Z");
  const applied = event(2, "Applied", "2028-02-23T00:00:00.000Z");
  const interview = event(3, "Interview", time);
  const offer = event(4, "Offer", "2028-02-29T18:30:00.001Z");
  const initial = history("a", [start, applied]);
  const final = history("a", [offer, start, applied, interview, interview]);
  const rows = [initial, final, structuredClone(final)];
  const result = report({ rows });
  assert.equal(result.cohort.length, 1);
  assert.deepEqual(result.outcomes.map(o => o.percent), [100, 0]);
  assert.deepEqual(result.chronology.map(item => item.at), [time, applied.at]);
  assert.deepEqual(report({ rows, through: "2028-02-29T18:29:59.999Z" }).outcomes.map(o => o.percent), [0, 0]);
  assert.deepEqual(report({ rows, through: offer.at }).outcomes.map(o => o.percent), [100, 100]);
  assert.deepEqual(report({ rows, range: { from: today, to: today } }).outcomes.map(o => o.percent), [null, null]);
});

test("P29 a later correction moves cohort membership only at its log instant, missing dates stay unknown", () => {
  const start = event(1, "Saved", "2028-02-22T00:00:00.000Z");
  const applied = event(2, "Applied", "2028-02-23T01:00:00.000Z");
  const changed = { ...event(3, "Applied", time, "2028-02-22"), kind: "correct", target: 2 };
  const rows = [history("corrected", [start, applied, changed]),
    history("unknown", [start, event(2, "Applied", applied.at, "")]),
    history("missing", [start, event(2, "Applied", "", today)])];
  assert.equal(report({ rows, through: "2028-02-29T18:29:59.999Z" }).cohort.length, 1);
  const result = report({ rows });
  const incomplete = { ...rows[0], events: [start, applied] };
  assert.equal(report({ rows: [incomplete] }).missingDates, 1);
  assert.equal(result.cohort.length, 0);
  assert.equal(result.missingDates, 2);
  assert.ok(result.chronology.some(entry => entry.detail.includes("Date unknown")));
});

test("P29 UTC marks use stable lesson IDs, include midnight and stay separate from IST reviews", () => {
  const [practice, build, review, extend] = lessons("java");
  const first = { lesson: practice, at: "2028-02-23T00:00:00.000Z" };
  const study = { id: "version", plan: { completed: [
    first, structuredClone(first), { lesson: build, at: time },
    { lesson: review, at: "2028-02-22T23:59:59.999Z" },
    { lesson: extend, at: "2028-02-29T18:30:00.001Z" },
    { lesson: lessons("sql")[0], at: "" },
  ] } };
  const reviews = [{ question: "stack-1", due: "2028-03-01" }, { question: "stack-1", due: "2028-03-01" },
    { question: "counts-1", due: "" }];
  const before = report({ study, reviews, through: "2028-02-29T18:29:59.999Z" });
  assert.equal(before.india, today);
  assert.equal(before.due, 0);
  assert.equal(before.learning.count, 1);
  const result = report({ study, reviews });
  assert.equal(result.india, "2028-03-01");
  assert.equal(result.due, 1);
  assert.equal(result.today, today);
  assert.deepEqual(result.learning, { count: 2, days: 2, minutes: 45, version: "version" });
  assert.deepEqual(result.chronology.map(entry => entry.at), [time, first.at]);
  assert.equal(result.chronology[1].href, "/study/version#history");
  assert.equal(result.next.href, "/placement?view=due");
  const through = "2028-03-01T00:00:00.000Z";
  assert.equal(report({ through, study, range: week }).learning.minutes, 75);
  const later = report({ through, study, range: lastWeek("2028-03-01") });
  assert.equal(later.learning.minutes, 55);
  assert.equal(later.learning.days, 1);
  assert.deepEqual(lastWeek("2029-01-01"), { from: "2028-12-26", to: "2029-01-01" });
});

test("P29 present deadlines follow dashboard precedence, including today and excluding expired and unknown", () => {
  const row = history("one", [event(1, "Saved", time)], today);
  const bookmark = (id, deadline) => ({ id, listing: { title: "Demo", employer: "Sample", deadline } });
  const saved = [bookmark(row.job.id, today), bookmark("unknown", ""), bookmark("past", "2028-02-28"),
    bookmark("next", "2028-03-03"), bookmark("next", "2028-03-03")];
  const result = report({ rows: [row, structuredClone(row)], saved, range: lastWeek("2028-02-01") });
  assert.deepEqual(result.deadlines.map(item => item.job.id), [row.job.id, "next"]);
  assert.equal(result.next.href, "/jobs/applications/one");
  assert.equal(result.unknown, 1);
  assert.equal(result.past, 1);
  assert.equal(result.chronology.length, 0);
  const midnight = report({ rows: [row], saved, through: "2028-03-01T00:00:00.000Z" });
  assert.equal(midnight.deadlines.length, 1);
  assert.equal(midnight.past, 2);
});
