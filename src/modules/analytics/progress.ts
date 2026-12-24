import { effective, summary, type Attempt, type Event, type Row } from "../applications/application.ts";
import { calendarDay } from "../applications/attempt-notes.ts";
import { applicationSummary } from "../dashboard/dashboard.ts";
import { utcDay, type Opportunity } from "../jobs/discovery.ts";
import { indiaDay } from "../placement/placement.ts";
import type { Progress } from "../placement/placement-store.ts";
import { dayAt } from "../learning/study.ts";
import { topics } from "../learning/study-catalog.ts";
import type { Version } from "../learning/study-store.ts";

export type Range = { from: string; to: string };
export function lastWeek(today: string) {
  return { from: dayAt(today, -6), to: today };
}

type Activity = { at: string; label: string; href: string; detail: string; revision: number };
type Member = { id: string; label: string; href: string; applied: string; interview?: string; offer?: string };
const validInstant = (value: string) => Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;

function change(event: Event, active: Event[]) {
  const status = event.step.status;
  const label = event.kind === "undo" ? `Reversed entry ${event.target} · Back to ${status}`
    : event.kind === "correct" ? `Corrected entry ${event.target} · ${status}` : status;
  const replaced = event.kind !== "undo" && !active.includes(event);
  return `${label} · ${calendarDay(event.step.date) ? event.step.date : "Date unknown"}${replaced ? " · Superseded" : ""}`;
}

export function dueReviews(practice: Progress[], india: string) {
  return new Set(practice.filter(item => calendarDay(item.due) && item.due <= india).map(item => item.question));
}

// One UTC cutoff for all recorded history. The chosen interval controls cohort
// entry only. Subsequent stages are evaluated through the report instant.
export function progress(time: number, range: Range, histories: Attempt[], saved: Opportunity[],
  study: Version | undefined, practice: Progress[]) {
  const through = new Date(time).toISOString();
  const today = utcDay(time);
  const week = lastWeek(range.to);
  const inWeek = (at: string) => at.slice(0, 10) >= week.from && at.slice(0, 10) <= week.to;
  const chronology: Activity[] = [];
  const cohort: Member[] = [];
  const rows: Row[] = [];
  let missingDates = 0;
  const attempts = new Map<string, Attempt>();
  for (const row of histories) {
    if ((attempts.get(row.id)?.revision ?? 0) < row.revision) attempts.set(row.id, row);
  }
  for (const row of attempts.values()) {
    const seen = new Map(row.events.map(e => [e.revision, e]));
    const events = [...seen.values()].sort((a, b) => a.revision - b.revision);
    // Do not fold a correction or reversal against a partial sequence.
    if (events.length !== row.revision || events.some((e, i) => !validInstant(e.at) || e.revision !== i + 1)) {
      missingDates++;
      continue;
    }
    // Keep a contiguous prefix if two writers' clocks disagree.
    const future = events.findIndex(e => e.at > through);
    const recorded = future < 0 ? events : events.slice(0, future);
    if (!recorded.length) continue;
    const active = effective(recorded);
    const current = summary(recorded);
    rows.push({ ...row, current });
    const href = "/jobs/applications/" + row.id + "#timeline";
    const label = `${row.job.title} · ${row.job.employer} · Attempt ${row.attempt}`;
    for (const e of recorded) {
      if (inWeek(e.at)) chronology.push({ at: e.at, revision: e.revision, label, href, detail: change(e, active) });
    }

    const index = active.findIndex(e => e.step.status === "Applied");
    if (index < 0) continue;
    const applied = active[index].step.date;
    if (!calendarDay(applied)) { missingDates++; continue; }
    if (applied < range.from || applied > range.to) continue;
    const later = active.slice(index + 1).map(e => e.step);
    const first = (stage: "Interview" | "Offer") => later.find(s => s.status === stage &&
      calendarDay(s.date) && s.date >= applied && s.date <= today)?.date;
    cohort.push({ id: row.id, label, href, applied, interview: first("Interview"), offer: first("Offer") });
  }
  cohort.sort((a, b) => b.applied.localeCompare(a.applied) || a.id.localeCompare(b.id));
  function outcome(key: "interview" | "offer", name: string) {
    const members = cohort.filter(m => m[key]);
    const percent = cohort.length ? members.length * 100 / cohort.length : null;
    return { key, name, members, percent };
  }
  const outcomes = [outcome("interview", "Interview"), outcome("offer", "Offer")];

  // The latest P26 plan already carries all historical completion marks.
  // Replans and role changes must not inflate either counts or minutes.
  const completed = new Set<string>();
  const days = new Set<string>();
  let minutes = 0;
  if (study) {
    for (const { lesson, at } of study.plan.completed) {
      if (completed.has(lesson.id) || !validInstant(at) || at > through || !inWeek(at)) continue;
      completed.add(lesson.id);
      days.add(at.slice(0, 10));
      minutes += lesson.minutes;
      chronology.push({ at, label: topics[lesson.skill].name + " · " + lesson.step, revision: 0,
        detail: `Marked complete · ${lesson.minutes} estimated minutes`, href: "/study/" + study.id + "#history" });
    }
  }
  chronology.sort((a, b) => b.at.localeCompare(a.at) || b.revision - a.revision || a.href.localeCompare(b.href));
  const bookmarks = new Map(saved.map(item => [item.feed?.post ?? item.id, item]));
  const { deadlines, unknown, past } = applicationSummary(rows, [...bookmarks.values()], today);
  const india = indiaDay(time);
  const due = dueReviews(practice, india);
  const soon = deadlines[0];
  const next = soon && soon.job.deadline <= dayAt(today, 6)
    ? { href: soon.href, action: "Check the deadline", why: `${soon.job.title} closes on ${soon.job.deadline} UTC. Verify it with the source.` }
    : due.size ? { href: "/placement?view=due", action: "Review one question", why: "At least one India-local review is due." }
    : study ? { href: "/study", action: "Review your plan", why: "Check the next task against your available minutes." }
    : { href: "/study", action: "Choose a study goal", why: "No study plan yet. Confirm one gap to start." };
  return { today, through, range, cohort, outcomes, missingDates, week, chronology,
    learning: { count: completed.size, days: days.size, minutes, version: study?.id },
    deadlines, unknown, past, india, due: due.size, next };
}

export type Report = ReturnType<typeof progress>;
