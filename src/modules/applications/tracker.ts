import { jobSnapshot, statuses } from "./application.ts";
import { calendarDay, empty, followUp, interviewUTC, type TrackerEntry } from "./attempt-notes.ts";
import type { JobStore } from "../jobs/job-store.ts";

export const dates = {
  status: "Status date", applied: "Applied date", interview: "Interview date (local)", due: "Follow-up date",
};
export type Filter = { q: string; status: string; when: keyof typeof dates; from: string; to: string };
export const clear: Filter = { q: "", status: "", when: "status", from: "", to: "" };

export function parseFilter(body: Record<string, string>): Filter | undefined {
  if (!body || Object.keys(body).length !== 6 || Object.keys(clear).some(key => typeof body[key] !== "string") ||
      (body.view !== "table" && body.view !== "board")) return;
  const { q, status, when, from, to } = body;
  if (q.length > 100 || /\p{Cc}/u.test(q) || (status && !statuses.some(s => s === status)) ||
      !Object.hasOwn(dates, when) || (from && !calendarDay(from)) || (to && !calendarDay(to)) ||
      (from && to && from > to)) return;
  return { q: q.trim(), status, when: when as Filter["when"], from, to };
}

// Use the same owner projection and inclusive date interval for both views and CSV.
export function trackerEntries(jobs: JobStore, owner: string, filter: Filter) {
  const rows = jobs.applications.list(owner);
  const notes = jobs.applications.notes(owner);
  const tracked = new Set(rows.map(r => r.job.feedPost ?? r.job.id));
  const entries: TrackerEntry[] = rows.map(({ job, current, id, attempt }) =>
    ({ job, current, id, attempt, details: notes.get(id)?.data ?? empty }));
  for (const item of jobs.bookmarks(owner)) {
    if (tracked.has(item.feed?.post ?? item.id)) continue;
    entries.push({
      job: jobSnapshot(item), id: "", attempt: 0, details: empty,
      current: { status: "Saved", date: item.savedAt!.slice(0, 10), appliedOn: null, resume: null },
    });
  }
  const term = filter.q.toLowerCase();
  return entries.filter(({ job, current, details }) => {
    if (filter.status && current.status !== filter.status) return false;
    const day = { status: current.date, applied: current.appliedOn, interview: details.interviewDate,
      due: details.due }[filter.when];
    if (filter.from && (!day || day < filter.from)) return false;
    if (filter.to && (!day || day > filter.to)) return false;
    return !term || [job.title, job.employer, job.location, job.postingId, details.contact, details.notes,
      details.compensation, details.offer, details.reference?.label ?? ""].some(s => s.toLowerCase().includes(term));
  });
}

const columns = [
  "Record", "Attempt", "Job title", "Employer", "Location", "Posting ID", "Original URL", "Deadline",
  "Status", "Status date", "Applied date", "Résumé version", "Recruiter or contact", "Private notes",
  "Interview date (local)", "Interview time (local)", "UTC offset", "Interview UTC",
  "Follow-up date", "Follow-up state", "Completed UTC", "Compensation", "Offer details", "Document reference",
];
const maxRows = 500;
const maxBytes = 4 * 1024 * 1024;

// Quoting alone does not prevent spreadsheet formulas. Test the first
// significant character but keep the entire original value after the prefix.
export function csvCell(value: string) {
  const risky = /^[\p{White_Space}\p{Cc}\p{Cf}]*[=+\-@＝＋－＠]/u.test(value);
  return '"' + (risky ? "'" : "") + value.replaceAll('"', '""') + '"';
}

function line(values: string[]) {
  return values.map(csvCell).join(",") + "\r\n";
}

export function exportCsv(entries: TrackerEntry[], today: string) {
  if (entries.length > maxRows) return;
  const lines = ["\uFEFF" + line(columns)];
  let bytes = Buffer.byteLength(lines[0]);
  for (const { job, attempt, current, details: d } of entries) {
    const row = line([
      attempt ? "Attempt" : "Bookmark", attempt ? String(attempt) : "", job.title, job.employer,
      job.location, job.postingId, job.originalUrl, job.deadline, current.status, current.date,
      current.appliedOn ?? "", current.resume ? "V" + current.resume.revision : "", d.contact, d.notes,
      d.interviewDate, d.interviewTime, d.offset, interviewUTC(d), d.due, followUp(d, today),
      d.completed, d.compensation, d.offer, d.reference?.label ?? "",
    ]);
    bytes += Buffer.byteLength(row);
    if (bytes > maxBytes) return;
    lines.push(row);
  }
  return Buffer.from(lines.join(""), "utf8");
}
