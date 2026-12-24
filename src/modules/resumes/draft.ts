import { createHash } from "node:crypto";
import type { Profile, Review } from "./resume-facts.ts";

export const names = ["Education", "Skills", "Projects", "Experience", "Certificates", "Links"] as const;
export type Name = typeof names[number];
export const textLimit = 4000;
type Evidence = { value: string } & (
  { profile: number } | { document: string; source: Review["source"]; line: number }
);
export type Part = { name: Name; text: string; hidden: boolean; evidence: Evidence[] };
export type Draft = Part[];

export function original(part: Part) {
  const lines = new Map<string, string>();
  for (const source of part.evidence) {
    const value = source.value.trim();
    const key = part.name === "Links" ? value : value.toLowerCase().replace(/\s+/gu, " ");
    if (!lines.has(key)) lines.set(key, value);
  }
  return [...lines.values()].join("\n");
}

// Snapshot only reviewed facts. A profile draft and outstanding suggestions
// are never inputs. Later edits retain the source values as references.
export function fromConfirmed(profile: Profile, records: { id: string; review: Review }[]): Draft {
  const draft = names.map((name): Part => ({ name, text: "", hidden: false, evidence: [] }));
  function add(name: Name, evidence: Evidence) {
    draft.find(part => part.name === name)!.evidence.push(evidence);
  }
  if (profile) {
    const revision = profile.revision;
    const { education, skills, projects, experience, certificates, links } = profile.facts;
    function manual(name: Name, lines?: string[] | null) {
      for (const value of lines ?? []) {
        if (value.trim()) add(name, { value, profile: revision });
      }
    }
    const { degree, branch, college, graduationYear, gradeType, grade, scale } = education;
    manual("Education", [
      [degree, branch, college].filter(Boolean).join(" · "),
      graduationYear ? `Graduation · ${graduationYear}` : "",
      grade ? `${gradeType} ${grade} / ${scale}` : "",
    ]);
    manual("Skills", skills?.map(skill => `${skill.name} (${skill.proficiency})`));
    manual("Projects", projects);
    manual("Experience", experience);
    manual("Certificates", certificates);
    manual("Links", links);
  }
  for (const { id, review } of records) {
    if (review.state !== "confirmed") continue;
    for (const entry of review.entries) {
      add(entry.section, { value: entry.value, document: id, line: entry.line, source: review.source });
    }
  }
  for (const part of draft) part.text = original(part);
  return draft;
}

// Detect new confirmations between displaying and saving a fresh draft.
export function stamp(draft: Draft) {
  return createHash("sha256").update(JSON.stringify(draft)).digest("hex");
}

export const formKeys = new Set(["base", "source", "order", ...names.flatMap(n => [n, "hide" + n])]);

export function edits(previous: Draft, input: Record<string, string>): Draft | undefined {
  const order = input.order?.split(",");
  if (order?.length !== names.length || new Set(order).size !== names.length
      || names.some(name => !order.includes(name) || typeof input[name] !== "string"
        || ![undefined, "yes"].includes(input["hide" + name]))) return;
  return order.map(name => {
    const part = previous.find(item => item.name === name)!;
    return { ...part, text: input[name].replace(/\r\n?/g, "\n"), hidden: input["hide" + name] === "yes" };
  });
}

export function problems(draft: Draft) {
  const errors: { name: Name; message: string }[] = [];
  if (!draft.some(part => !part.hidden && part.text.trim())) {
    errors.push({ name: draft[0].name, message: "Enter text in at least one visible section." });
  }
  for (const { name, text } of draft) {
    if (text.length > textLimit) errors.push({ name, message: `Shorten ${name} to ${textLimit} characters.` });
    if (/\p{Cc}/u.test(text.replace(/[\n\t]/g, ""))) {
      errors.push({ name, message: `Remove control characters from ${name}.` });
    }
    if (name === "Links") {
      for (const line of text.split("\n").filter(s => s.trim())) {
        const url = URL.parse(line.trim());
        if (!url || !["https:", "http:"].includes(url.protocol) || url.username || url.password) {
          errors.push({ name, message: "Use one HTTP or HTTPS link per line without credentials." });
          break;
        }
      }
    }
  }
  return errors;
}

export function compare(left: Draft, right: Draft) {
  return names.flatMap(name => {
    const a = left.findIndex(p => p.name === name);
    const b = right.findIndex(p => p.name === name);
    const before = left[a], after = right[b];
    const changes = [];
    if (before.text !== after.text) changes.push("Wording");
    if (before.hidden !== after.hidden) changes.push("Visibility");
    if (a !== b) changes.push(`Position ${a + 1} → ${b + 1}`);
    if (JSON.stringify(before.evidence) !== JSON.stringify(after.evidence)) changes.push("Sources");
    return changes.length ? [{ name, changes, before, after }] : [];
  });
}
