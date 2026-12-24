import { calendarDay } from "../applications/attempt-notes.ts";
import { digest, normalizeUrl, type Listing } from "../jobs/job.ts";
import type { Contact, Project } from "../networking/network.ts";

export const root = "/network/referrals";
export const limits = { text: 700, next: 120 };
export type Stage = "Planned" | "Requested" | "Acknowledged" | "Referred" | "Declined" | "Closed";
export const transitions: Record<Stage, Stage[]> = {
  Planned: ["Requested", "Closed"],
  Requested: ["Acknowledged", "Referred", "Declined", "Closed"],
  Acknowledged: ["Referred", "Declined", "Closed"],
  Referred: ["Closed"],
  Declined: [],
  Closed: [],
};

export type JobPin = Pick<Listing, "title" | "employer" | "sourceUrl"> & { id: string; importedAt: string };
export type Sources = {
  job: JobPin;
  contact: Pick<Contact, "id" | "alias" | "company" | "role" | "source">;
  project: Project;
};
export type Reminder = { next: string; due: string };
export type Referral = Sources & {
  id: string; revision: number; text: string; reminder: Reminder | null;
  history: { stage: Stage; at: string }[];
};
export type Change =
  | { action: "plan"; sources: Sources; text: string; reminder: Reminder }
  | { action: "edit"; text: string }
  | { action: "schedule"; reminder: Reminder }
  | { action: "stage"; target: Stage };

export function sameCompany(left: string, right: string) {
  const key = (value: string) => value.trim().replace(/\s+/gu, " ").toLowerCase();
  return !!key(left) && key(left) === key(right);
}

export function pinJob(id: string, { title, employer, sourceUrl }: Listing, importedAt: string): JobPin {
  return { id, title, employer, importedAt, sourceUrl: sourceUrl && normalizeUrl(sourceUrl) === sourceUrl ? sourceUrl : "" };
}

// Do not import the contact's drafts, matching code, linked job or reminder.
export function pinContact({ id, alias, company, role, source }: Contact) {
  return { id, alias, company, role, source };
}

export function currentContact(sources: Sources, contact?: Contact) {
  return !!contact && sameCompany(contact.company, sources.job.employer) &&
    digest(pinContact(contact)) === digest(sources.contact);
}

export function template({ project, job }: Sources) {
  return `Hello,\n\nWould you consider a referral for the ${job.title} role at ${job.employer}?\nOne project from my profile is “${project.value}”.\n\nThank you.`;
}

export function stage(record: Referral) {
  return record.history.at(-1)!.stage;
}

export function validate(change: Change) {
  if ("text" in change && (!change.text.trim() || change.text.length > limits.text ||
      /\p{Cc}/u.test(change.text.replace(/[\n\t]/g, "")))) {
    return `Use 1–${limits.text} characters of plain text for the draft.`;
  }
  if ("reminder" in change) {
    const { next, due } = change.reminder;
    if (!next.trim() || next.length > limits.next || /\p{Cc}/u.test(next)) {
      return `Enter one next action up to ${limits.next} characters on a single line.`;
    }
    if (!calendarDay(due)) return "Choose a real UTC calendar date.";
  }
}

// A single current reminder lives inside the same record as the history.
export function revise(record: Referral, change: Exclude<Change, { action: "plan" }>, at: string) {
  const current = stage(record);
  if (!record.reminder) return "This request has ended.";
  switch (change.action) {
    case "edit":
      if (current !== "Planned") return "Only planned wording is editable.";
      record.text = change.text;
      break;
    case "schedule":
      record.reminder = change.reminder;
      break;
    case "stage":
      if (!transitions[current].includes(change.target)) return "That stage change is unavailable.";
      record.history.push({ stage: change.target, at });
      if (!transitions[change.target].length) record.reminder = null;
      break;
  }
}
