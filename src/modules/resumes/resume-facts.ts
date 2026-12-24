import type { ProfileStore } from "../profile/profile-store.ts";
import type { Format } from "./resume-store.ts";
import { textLimit } from "../../workers/resume-worker.ts";

export const sections = ["Education", "Projects", "Skills", "Experience"] as const;
export type Section = typeof sections[number];
export type Entry = { section: Section; value: string; excerpt: string; line: number; corrected?: boolean };
export type Source = Format | "manual";
export type Review = {
  source: Source;
  state: "ready" | "confirmed" | "empty" | "unrecognized" | "invalid" | "limit" | "encrypted" | "unavailable";
  entries: Entry[];
  profileRevision?: number;
};
export type DocumentReview = { name: string; version: number; review?: Review };
export type Profile = ReturnType<ProfileStore["confirmed"]>;
export const maxEntries = 32;
export const maxValue = 320;

export function manualValues(profile: Profile, section: Section): string[] {
  const facts = profile?.facts;
  if (!facts) return [];
  switch (section) {
    case "Education": return Object.values(facts.education).filter((v): v is string => !!v?.trim());
    case "Skills": return facts.skills?.map(s => `${s.name} (${s.proficiency})`) ?? [];
    case "Experience": return facts.experience?.length === 0 ? ["No work experience yet"] : facts.experience ?? [];
    case "Projects": return facts.projects ?? [];
  }
}

export function identity(entry: Entry) {
  return entry.section + "/" + entry.value.trim().replace(/\s+/gu, " ").toLowerCase();
}

const heading = /^(education|academic qualifications|projects?|academic projects|skills?|technical skills|experience|work experience|internships?)\s*(?::\s*(.*))?$/i;
const clean = (s: string) => s.replace(/[\p{Cc}\p{Cf}]/gu, " ").trim();

// Keep literal evidence. No inferred dates, degree mapping, employer or proficiency.
export function suggest(source: Source, text: string): Review {
  const failure = (state: Review["state"]): Review => ({ source, state, entries: [] });
  if (Buffer.byteLength(text) > textLimit) return failure("limit");
  if (!text.trim()) return failure("empty");
  let section: Section | undefined;
  const entries: Entry[] = [];
  const seen = new Set<string>();
  const lines = text.split(/\r\n?|\n/u);
  for (const [i, raw] of lines.entries()) {
    const excerpt = clean(raw);
    if (!excerpt) {
      section = undefined;
      continue;
    }
    const label = heading.exec(excerpt);
    let content = excerpt;
    if (label) {
      section = /skill/i.test(label[1]) ? "Skills" : /project/i.test(label[1]) ? "Projects"
        : /experience|internship/i.test(label[1]) ? "Experience" : "Education";
      content = label[2] ?? "";
    } else if (/^[^:]{1,60}:|^[A-Z ]{4,}$/.test(excerpt) && !/^[-*•]/.test(excerpt)) {
      section = undefined;
    }
    if (!section || !content) continue;
    if (excerpt.length > 512) return failure("limit");
    const parts = section === "Skills" ? content.split(/[,;|]/) : [content];
    for (const part of parts) {
      const value = part.replace(/^\s*[-*•]\s*/, "").trim();
      if (!value) continue;
      // A rejected sibling skill must not survive in another skill's evidence.
      const entry = { section, value, excerpt: parts.length > 1 ? value : excerpt, line: i + 1 };
      if (seen.has(identity(entry))) continue;
      if (value.length > maxValue || entries.length >= maxEntries) return failure("limit");
      entries.push(entry);
      seen.add(identity(entry));
    }
    if (label?.[2]) section = undefined;
  }
  return entries.length ? { source, state: "ready", entries } : failure("unrecognized");
}

export function confirm(review: Review, profile: Profile, input: Record<string, string>): Review | undefined {
  const accepted = new Map<string, Entry>();
  for (const [i, entry] of review.entries.entries()) {
    const conflict = manualValues(profile, entry.section).length > 0;
    const choice = input["choice" + i];
    if (choice === "reject" || (conflict && choice === "keep")) continue;
    if (choice !== (conflict ? "include" : "accept")) return;
    const value = input["value" + i]?.trim();
    if (!value || value.length > maxValue || clean(value) !== value) return;
    const fact = { ...entry, value, corrected: value !== entry.value };
    accepted.set(identity(fact), fact);
  }
  return { source: review.source, state: "confirmed", profileRevision: profile?.revision ?? 0,
    entries: [...accepted.values()] };
}
