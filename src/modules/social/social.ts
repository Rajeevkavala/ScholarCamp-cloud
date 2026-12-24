import { coverageLine, termPattern } from "../ats/coverage.ts";
import { generate, localDraft, maxFacts } from "../../integrations/drafting/drafting.ts";
import type { ProfileStore } from "../profile/profile-store.ts";

export const targets = {
  java: { label: "Java developer", terms: ["Java", "Spring Boot", "SQL", "REST", "Git"],
    question: "Which service, API or test did you build, and what did you use?" },
  analyst: { label: "Data analyst", terms: ["SQL", "Excel", "Python", "Power BI", "Tableau"],
    question: "Which dataset did you analyse, with which tool, and what question did you answer?" },
};
export type Role = keyof typeof targets;
export const other = (role: Role) => role === "java" ? "analyst" : "java";
export const labels = {
  headline: "Headline", about: "About", experience: "Experience", projects: "Projects", skills: "Skills",
};
export type Field = keyof typeof labels;
export const fields = Object.keys(labels) as Field[];
export const limits = { headline: 220, about: 2000, experience: 2000, projects: 2000, skills: 800 };
export type Wording = Record<Field, string>;
export const blank: Wording = { headline: "", about: "", experience: "", projects: "", skills: "" };
export const method = "SC-SOCIAL-1";
type Profile = ReturnType<ProfileStore["confirmed"]>;
export type Addition = { id: string; field: "headline" | "skills"; value: string; source: string };
export type Content = { manual: Wording; accepted: Addition[]; profile: number; method: string };

export function problem(text: Wording) {
  for (const key of fields) {
    if (text[key].length > limits[key]) return `Shorten ${labels[key]} to ${limits[key]} characters.`;
    if (/\p{Cc}/u.test(text[key].replace(/[\t\n]/g, ""))) return `Remove control characters from ${labels[key]}.`;
  }
}

export function combine({ manual, accepted }: Content) {
  const text = { ...manual };
  for (const { field, value } of accepted) {
    text[field] += (text[field] ? field === "headline" ? " · " : "\n" : "") + value;
  }
  return text;
}

// Only exact role terms in structured, confirmed skill fields can enter P17's
// local bullet template. Never derive a claim from a paste, project or preference.
export async function suggestions(role: Role, profile: Profile): Promise<Addition[]> {
  const terms = targets[role].terms;
  const facts = terms.flatMap((term, index) => {
    const skill = profile?.facts.skills?.find(s => s.name.toLowerCase() === term.toLowerCase());
    return skill ? [{ id: String(index), value: `${skill.name} (${skill.proficiency})` }] : [];
  }).slice(0, maxFacts);
  if (!facts.length || !profile) return [];
  const result = await generate(localDraft, { intent: "highlight-skills", facts,
    terms: { required: terms, preferred: [] } }, new AbortController().signal);
  if (result.status !== "ready") throw new Error("Local template unavailable");
  const additions: Addition[] = [];
  for (const { id, value } of facts) {
    const source = `Confirmed profile P${profile.revision} · Skills · ${value}`;
    if (!additions.length) additions.push({ id: "lead", field: "headline", value, source });
    additions.push({ id, field: "skills", value: "• " + value, source });
  }
  return additions;
}

const action = /\b(?:built|created|tested|implemented|developed|designed|analysed|analyzed|cleaned|queried|visualised|visualized|compared|deployed|automated)\b/i;
export function audit(role: Role, text: Wording) {
  const target = targets[role];
  const lines = fields.map(field => ({ field, lines: text[field].split("\n").map(coverageLine) }));
  const terms = target.terms.map(term => {
    const match = termPattern(term);
    return { term, sections: lines.filter(part => part.lines.some(line => match.test(line))).map(p => p.field) };
  });
  const mentions = (field: Field) => terms.some(t => t.sections.includes(field));
  const readable = lines.some(part => part.lines.some(line => /[\p{L}\p{N}]/u.test(line)));
  const project = lines.find(p => p.field === "projects")!;
  const examples = project.lines.filter(line => action.test(line) &&
    target.terms.some(term => termPattern(term).test(line))).length;
  const gaps: { field: Field; state: string; reason: string; next: string }[] = [];
  function check(field: Field, enough: boolean, reason: string, next: string) {
    const missing = !text[field].trim();
    if (missing || !enough) gaps.push({ field, state: missing ? "Missing · unknown" : "Needs context", reason, next });
  }
  check("projects", examples > 0, "A tool name alone does not describe a contribution.", target.question);
  check("headline", mentions("headline"), `The headline gives the first clue about your ${target.label} focus.`,
    `Name a verified skill relevant to this target, such as ${target.terms[0]} only if supported.`);
  check("skills", mentions("skills"), "A skills list helps readers find relevant tools quickly.",
    "Include only tools you can demonstrate and keep your actual proficiency.");
  check("about", mentions("about") && coverageLine(text.about).split(" ").length >= 8,
    "A short label or an unrelated summary gives little context.",
    `Describe a relevant task in your own words. ${target.question}`);
  check("experience", mentions("experience"), "Work history is optional. Missing text tells us nothing about experience.",
    "If applicable, connect a real responsibility to a relevant tool. Otherwise leave this blank.");
  const missingTerms = terms.filter(t => !t.sections.length).map(t => t.term);
  return { terms, readable, examples, gaps, missingTerms,
    present: fields.filter(field => text[field].trim()).length };
}
