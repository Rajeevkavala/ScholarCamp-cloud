import type { Opportunity } from "../jobs/discovery.ts";
import { leverSource } from "../../integrations/job-feeds/lever.ts";
import { digest } from "../jobs/job.ts";

export const statuses = ["Saved", "Preparing", "Applied", "Assessment", "Interview", "Offer", "Rejected", "Withdrawn"] as const;
export type Status = typeof statuses[number];
export const next: Record<Status, Status[]> = {
  Saved: ["Preparing", "Applied", "Withdrawn"],
  Preparing: ["Applied", "Withdrawn"],
  Applied: ["Assessment", "Interview", "Offer", "Rejected", "Withdrawn"],
  Assessment: ["Interview", "Offer", "Rejected", "Withdrawn"],
  Interview: ["Offer", "Rejected", "Withdrawn"],
  Offer: [], Rejected: [], Withdrawn: [],
};
export const closed = (status: Status) => next[status].length === 0;
export const usesResume = (status: Status) => status === "Preparing" || status === "Applied";

export function jobSnapshot(item: Opportunity) {
  const { title, employer, postingId, location, sourceUrl, deadline } = item.listing;
  return { id: item.id, title, employer, postingId, location, sourceUrl, deadline,
    ...(item.feed && { feedPost: item.feed.post, ...(item.feed.source === leverSource && { lever: true }) }),
    originalUrl: item.originalUrl, importedAt: item.importedAt, savedAt: item.savedAt,
    listing: digest(item.listing) };
}

export type JobSnapshot = ReturnType<typeof jobSnapshot>;
type Resume = { id: string; revision: number } | null;
export type Step = { status: Status; date: string; resume: Resume };
export type Event = {
  revision: number; at: string; step: Step; kind: "start" | "retry" | "stage" | "applied" | "correct" | "undo";
  target?: number; reason?: string;
};
export type Row = {
  id: string; job: JobSnapshot; attempt: number; revision: number;
  current: Step & { appliedOn: string | null };
};
export type Attempt = Row & { events: Event[] };
export type Command = {
  request: string; revision: number; action: string; date: string; resume: Resume;
  reason: string; target: number;
};

// Corrections replace an effective step in the projection only. The persisted
// sequence always includes the original record and every subsequent decision.
export function effective(events: Event[]) {
  const steps: Event[] = [];
  for (const event of events) {
    if (event.kind === "undo") steps.pop();
    else if (event.kind === "correct") steps[steps.findIndex(e => e.revision === event.target)] = event;
    else steps.push(event);
  }
  return steps;
}

export function summary(events: Event[]): Row["current"] {
  const steps = effective(events).map(e => e.step);
  const applied = steps.find(s => s.status === "Applied");
  const prepared = steps.find(s => s.status === "Preparing");
  return { ...steps.at(-1)!, appliedOn: applied?.date ?? null,
    resume: applied ? applied.resume : prepared?.resume ?? null };
}

function validDate(date: string, today: string) {
  if (!/^[1-9]\d{3}-\d{2}-\d{2}$/.test(date) || date > today) return false;
  const parsed = new Date(date);
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === date;
}

export function decide(events: Event[], input: Command, at: string): Event | string {
  const { action, date, resume, reason, target } = input;
  const steps = effective(events);
  const last = steps.at(-1);
  const base = { revision: events.length + 1, at };
  if (action === "correct" || action === "undo") {
    if (!reason.trim() || reason.length > 240 || /\p{Cc}/u.test(reason)) {
      return "Give a short reason for the correction, up to 240 characters on one line.";
    }
  }
  if (last && action === "undo") {
    const prior = steps.at(-2);
    if (!prior || last.revision !== target) return "Only the latest effective status can be reversed.";
    return { ...base, kind: "undo", target, reason, step: prior.step };
  }
  if (!validDate(date, at.slice(0, 10))) return "Enter a real date through today in YYYY-MM-DD format.";
  if (!last) {
    if (action !== "start" && action !== "retry") return "Start tracking before recording a status.";
    return { ...base, kind: action, step: { date, status: "Saved", resume: null } };
  }
  if (action === "correct") {
    const index = steps.findIndex(e => e.revision === target);
    if (index < 0) return "Choose a current entry to correct.";
    const old = steps[index].step;
    if (resume && !usesResume(old.status)) return "Choose a résumé only for Preparing or Applied.";
    if ((index && date < steps[index - 1].step.date) || (steps[index + 1] && date > steps[index + 1].step.date)) {
      return "Keep this date between the preceding and following steps.";
    }
    if (date === old.date && resume?.id === old.resume?.id) return "Change the date or résumé to record a correction.";
    return { ...base, kind: "correct", target, reason, step: { status: old.status, date, resume } };
  }
  // Only the dedicated action can create an Applied step.
  const status = next[last.step.status].find(s => (s === "Applied" ? "record-applied" : s) === action);
  if (!status) return "That transition is unavailable from the current status.";
  if (date < last.step.date) return "Use a date on or after the previous step.";
  if (resume && !usesResume(status)) return "Choose a résumé only for Preparing or Applied.";
  return { ...base, kind: status === "Applied" ? "applied" : "stage", step: { status, date, resume } };
}
