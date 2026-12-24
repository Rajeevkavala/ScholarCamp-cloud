import { randomUUID } from "node:crypto";
import { calendarDay } from "../applications/attempt-notes.ts";
import { digest } from "../jobs/job.ts";
import { plain } from "../cover-letters/letter.ts";
import type { ProfileStore } from "../profile/profile-store.ts";

export const labels = { alias: "Contact alias", company: "Company", role: "Role", source: "Source label" };
export const limits = { alias: 60, company: 120, role: 100, source: 80 };
export const types = {
  connection: { title: "Connection", max: 300, ask: "Would you be open to connecting?" },
  recruiter: { title: "Recruiter", max: 700, ask: "Could you share which openings might suit this work and how to request a referral?" },
  followup: { title: "Follow-up", max: 500, ask: "May I ask about next steps or any further information that would help?" },
};
export type Kind = keyof typeof types;
export type Project = { key: string; revision: number; item: number; value: string };
type Stage = "Draft" | "User-marked sent" | "Reply" | "Closed";
export type Draft = {
  id: string; kind: Kind; project: Project; text: string;
  history: { stage: Stage; at: string }[];
};
export type Fields = Record<keyof typeof labels, string> & { code: string; job: string };
export type Contact = Fields & {
  id: string; revision: number; due: string; completed: string; drafts: Draft[];
};
export type Summary = Pick<Contact, "id" | "alias" | "company" | "due" | "completed">;
export type Change =
  | { action: "add" | "edit"; fields: Fields }
  | { action: "schedule"; due: string }
  | { action: "save"; kind: Kind; project: Project; text: string }
  | { action: "complete" | "clear" | "sent" | "reply" | "close" | "remove" | "delete" };

export function projects(owner: string, profile: ReturnType<ProfileStore["confirmed"]>): Project[] {
  if (!profile) return [];
  const revision = profile.revision;
  return (profile.facts.projects ?? []).flatMap((value, i) => {
    if (!plain(value) || value.length > 160 || !/\p{L}/u.test(value) ||
        /\b(?:unknown|none|unsure|tbd|n\/a)\b/i.test(value)) return [];
    return [{ key: digest([owner, revision, i, value]), revision, item: i + 1, value }];
  });
}

export function template(kind: Kind, project: Project) {
  return `Hello,\n\nOne project from my profile is “${project.value}”.\n\n${types[kind].ask}\n\nThank you.`;
}

export function contactFields(body: Record<string, string>): Fields | string {
  const fields = {} as Fields;
  for (const key of Object.keys(labels) as (keyof typeof labels)[]) {
    if (!body[key].trim() || body[key].length > limits[key] || /\p{Cc}/u.test(body[key])) {
      return `Enter ${labels[key]} on one line using at most ${limits[key]} characters.`;
    }
    fields[key] = body[key].trim();
  }
  const code = body.code.trim();
  if (body.code.length > 48 || (code && (!/^[a-z][a-z0-9_-]{2,47}$/i.test(code) || body.confirmCode !== "yes"))) {
    return "Confirm a valid local code for matching or leave it blank.";
  }
  return { ...fields, code: code.toLowerCase(), job: body.job };
}

export function stage(draft: Draft) {
  return draft.history.at(-1)!.stage;
}

export const transitions: Record<Stage, Partial<Record<"sent" | "reply" | "close", Stage>>> = {
  Draft: { sent: "User-marked sent", close: "Closed" },
  "User-marked sent": { reply: "Reply", close: "Closed" },
  Reply: { close: "Closed" },
  Closed: {},
};

// Called on a transaction-local copy. Only explicit status actions append events.
export function revise(contact: Contact, draft: Draft | undefined, change: Change, at: string) {
  switch (change.action) {
    case "add":
    case "edit":
      Object.assign(contact, change.fields);
      break;
    case "schedule":
      if (!calendarDay(change.due)) return "Choose a real UTC date.";
      if (contact.due === change.due) return "Choose a different date to reschedule.";
      contact.due = change.due;
      contact.completed = "";
      break;
    case "complete":
      if (!contact.due || contact.completed) return "Complete an open reminder.";
      contact.completed = at;
      break;
    case "clear":
      contact.due = contact.completed = "";
      break;
    case "save":
      if (!change.text.trim() || change.text.length > types[change.kind].max ||
          /\p{Cc}/u.test(change.text.replace(/[\n\t]/g, ""))) {
        return `Enter draft text within ${types[change.kind].max} characters without unsupported controls.`;
      }
      if (draft) {
        if (stage(draft) !== "Draft") return "Only drafts are editable.";
        draft.text = change.text;
      } else {
        if (contact.drafts.length >= 30) return "Remove an old entry first. Each contact holds up to 30 entries.";
        contact.drafts.push({ id: randomUUID(), kind: change.kind, project: change.project,
          text: change.text, history: [{ stage: "Draft", at }] });
      }
      break;
    case "sent":
    case "reply":
    case "close": {
      const next = draft && transitions[stage(draft)][change.action];
      if (!draft || !next) return "That status change is unavailable.";
      draft.history.push({ stage: next, at });
      break;
    }
    case "remove":
      contact.drafts = contact.drafts.filter(d => d !== draft);
      break;
  }
}
