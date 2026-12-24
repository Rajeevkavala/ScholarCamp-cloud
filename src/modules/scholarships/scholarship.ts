import { isIP } from "node:net";
import type { ProfileStore } from "../profile/profile-store.ts";

export const path = "/scholarships";
export const kinds = { scholarship: "Scholarship", fellowship: "Fellowship" };
export const levels = { undergraduate: "Undergraduate", postgraduate: "Postgraduate", doctoral: "Doctoral", unknown: "Unknown" };
export const coverage = { unknown: "Requirements may be incomplete", complete: "All requirements recorded" };
export const views = { active: "Active", saved: "Saved · all deadlines", unknown: "Unknown deadline", expired: "Expired", all: "All listings" };
export const statuses = {
  "": "No status entered", reviewing: "Reviewing", preparing: "Preparing", ready: "Ready for my review",
  paused: "Paused", closed: "Closed locally",
};
export const tasks = {
  rules: "I reviewed the requirements", timing: "I checked the closing time", plan: "I planned my next step",
};
export const limits = {
  title: 100, kind: 12, award: 300, level: 16, year: 4, coverage: 10, extra: 400,
  source: 800, sourceAt: 29, deadline: 19, zone: 12,
};
export type Fields = Record<keyof typeof limits, string>;
export type Listing = Fields & { id: string; origin: "fixture" | "manual"; addedAt: string | null };
export type Progress = { status: keyof typeof statuses; done: (keyof typeof tasks)[]; notes: string };
export type Entry = { listing: Listing; revision: number; saved: boolean; progress: Progress };
export type Profile = ReturnType<ProfileStore["confirmed"]>;
export const initial: Fields = {
  title: "", kind: "scholarship", level: "unknown", year: "", coverage: "unknown", extra: "",
  award: "", source: "", sourceAt: "", deadline: "", zone: "",
};
export const fields = Object.keys(limits) as (keyof Fields)[];
export const checklist = Object.keys(tasks) as (keyof typeof tasks)[];

// Fixed original examples. No clock-relative dates, live source or verification state.
function fixture(id: string, title: string, data: Partial<Fields>): Listing {
  return { ...initial, ...data, id, title, origin: "fixture", addedAt: null };
}
export const examples = [
  fixture("sample-lantern", "Lantern Lab Scholarship", {
    level: "undergraduate", year: "2027", coverage: "complete", award: "₹25,000 for a student prototype.",
    deadline: "2027-08-01T00:00:00", zone: "Asia/Kolkata", sourceAt: "2026-07-12T10:00:00+05:30",
  }),
  fixture("sample-orchard", "Orchard Field Fellowship", {
    kind: "fellowship", level: "postgraduate", year: "any", coverage: "complete",
    award: "Three months of field mentoring with an illustrative ₹12,000 monthly stipend.",
    deadline: "2027-09-15T12:00", zone: "UTC", sourceAt: "2026-07-10T08:00:00Z",
  }),
  fixture("sample-river", "River Atlas Scholarship", {
    level: "undergraduate", award: "Learning materials allowance, amount unspecified.",
    extra: "A project outline is required.", deadline: "2027-08-15T17:00",
  }),
  fixture("sample-archive", "Paper Bridge Fellowship", {
    kind: "fellowship", level: "doctoral", year: "any", coverage: "complete",
    award: "Fictional research materials grant.", deadline: "2025-01-01T10:00", zone: "+05:30",
  }),
];

function offset(zone: string) {
  if (zone === "Asia/Kolkata") return "+05:30";
  if (zone === "UTC") return "+00:00";
  if (zone !== "-00:00" && /^[+-](?:(?:0\d|1[0-3]):[0-5]\d|14:00)$/.test(zone)) return zone;
}

function wallTime(value: string) {
  if (!/^(?:19|20|21)\d\d-(?:0[1-9]|1[0-2])-(?:0[1-9]|[12]\d|3[01])T(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(value)) return false;
  return new Date(value + "Z").toISOString().slice(0, value.length) === value;
}

export function closing({ deadline, zone }: Fields, now: number) {
  const suffix = offset(zone);
  if (!suffix || !wallTime(deadline)) return { state: "unknown", at: null } as const;
  const at = Date.parse(deadline + suffix);
  return { state: now < at ? "active" : "expired", at } as const;
}

function sourceTime(value: string) {
  const match = /^(.+?)(Z|[+-]\d\d:\d\d)$/.exec(value);
  return !!match && wallTime(match[1]) && (match[2] === "Z" || !!offset(match[2]));
}

// Display only a literal HTTPS address. No resolution, redirects or server-side requests.
export function sourceLink(text: string) {
  if (!/^https:\/\/[a-z0-9.-]+(?:[/?#]|$)/i.test(text) || /[\s\\<>"\p{Cc}\p{Cf}]/u.test(text)) return;
  const url = URL.parse(text);
  if (!url || url.protocol !== "https:" || url.username || url.password || url.port || isIP(url.hostname)) return;
  const host = url.hostname;
  if (host.length > 253 || !host.includes(".") || /(?:^|\.)(localhost|local|internal|lan|home|arpa)$/.test(host) ||
      !host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) return;
  return url.href;
}

export function validate(input: Fields, now: number) {
  const errors: Partial<Fields> = {};
  for (const k of fields) {
    if (input[k].length > limits[k] || /\p{Cc}/u.test(input[k])) {
      errors[k] = `Use one line of at most ${limits[k]} characters.`;
    }
  }
  if (!input.title.trim()) errors.title = "Enter a fictional title.";
  if (!Object.hasOwn(kinds, input.kind)) errors.kind = "Choose a listing type.";
  if (!Object.hasOwn(levels, input.level)) errors.level = "Choose an education level or unknown.";
  if (!Object.hasOwn(coverage, input.coverage)) errors.coverage = "Specify whether the rules are complete.";
  if (input.year && input.year !== "any" && !/^(19|20|21)\d{2}$/.test(input.year)) {
    errors.year = "Use 1900–2199, any for unrestricted, or blank for unknown.";
  }
  if (input.source && !sourceLink(input.source)) errors.source = "Use an external HTTPS domain without credentials or port.";
  if (input.sourceAt && (!sourceTime(input.sourceAt) || Date.parse(input.sourceAt) > now)) {
    errors.sourceAt = "Use a valid source timestamp with Z or an explicit offset, no later than now.";
  }
  if (input.deadline && !wallTime(input.deadline)) errors.deadline = "Enter a valid date and time such as 2027-08-01T17:00.";
  if (input.zone && !offset(input.zone)) errors.zone = "Use Asia/Kolkata, UTC or a signed offset such as +05:30.";
  return errors;
}

// Only exact degree labels qualify for this level rule. Never infer current
// enrolment, sensitive attributes or compliance with free-text requirements.
const degreeLevels = new Map([
  ["b.tech", "undergraduate"], ["btech", "undergraduate"], ["b.sc", "undergraduate"],
  ["b.e.", "undergraduate"], ["bca", "undergraduate"], ["ba", "undergraduate"],
  ["m.tech", "postgraduate"], ["mtech", "postgraduate"], ["m.sc", "postgraduate"],
  ["mca", "postgraduate"], ["mba", "postgraduate"], ["phd", "doctoral"], ["ph.d.", "doctoral"],
]);

export function assess(listing: Listing, profile: Profile) {
  const degree = profile?.facts.education.degree?.trim();
  const level = degree && degreeLevels.get(degree.toLowerCase());
  const year = profile?.facts.education.graduationYear?.trim();
  const compare = (required: string, actual?: string) => !required || !actual ? "Needs review" :
    required === actual ? "Met" : "Unmet";
  const rules = [
    { label: "Degree level", required: levels[listing.level as keyof typeof levels],
      evidence: degree || "No confirmed degree",
      result: compare(listing.level === "unknown" ? "" : listing.level, level) },
    { label: "Graduation year", required: listing.year === "any" ? "Unrestricted" : listing.year || "Unknown",
      evidence: year || "No confirmed year",
      result: listing.year === "any" ? "Met" : compare(listing.year, year) },
    { label: "Additional rules", required: listing.extra.trim() || (listing.coverage === "complete" ? "None stated" : "Unknown"),
      evidence: coverage[listing.coverage as keyof typeof coverage],
      result: listing.coverage === "complete" && !listing.extra.trim() ? "Met" : "Needs review" },
  ];
  const result = rules.some(r => r.result === "Unmet") ? "Unmet" :
    rules.every(r => r.result === "Met") ? "Met" : "Needs review";
  return { result, rules };
}

export const emptyQuery = { q: "", level: "", kind: "", view: "active" };
export function filter(entries: Entry[], query: typeof emptyQuery, now: number) {
  const needle = query.q.trim().toLowerCase();
  return entries.filter(({ listing: l, saved }) =>
    (query.view === "saved" ? saved : query.view === "all" || closing(l, now).state === query.view) &&
    (!query.level || query.level === l.level) && (!query.kind || query.kind === l.kind) &&
    [l.title, l.award, l.extra].some(text => text.toLowerCase().includes(needle)));
}
