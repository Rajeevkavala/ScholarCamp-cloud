import type { Draft, Name } from "../resumes/draft.ts";
import type { Listing } from "../jobs/job.ts";

export const rubric = "SC-ATS-1";
export const aliases = [
  ["JavaScript", "JS"], ["SQL", "Structured Query Language"],
  ["C++", "C plus plus"], ["C#", "C sharp"], ["Node.js", "NodeJS"],
];
export type Terms = { required: string; preferred: string };
export type Groups = { required: string[]; preferred: string[] };
export type Source = Pick<Listing, "title" | "employer" | "description" | "requiredSkills" |
  "preferredSkills" | "experience" | "graduation" | "gradYear">;

export function sourceOf(job: Listing): Source {
  const { title, employer, description, requiredSkills, preferredSkills, graduation } = job;
  return { title, employer, description, requiredSkills, preferredSkills, graduation,
    experience: job.experience ?? "", gradYear: job.gradYear ?? "" };
}

const normalize = (text: string) => text.normalize("NFKC").trim().replace(/\s+/gu, " ");
const families = new Map(aliases.flatMap(group => group.map(term => [term.toLowerCase(), group] as const)));

export function termKey(text: string) {
  const key = normalize(text).toLowerCase();
  return families.get(key)?.[0].toLowerCase() ?? key;
}

// Required wins when the same concept appears in both lists.
export function reviewTerms(input: Terms): Groups | string {
  const seen = new Set<string>();
  const groups: Groups = { required: [], preferred: [] };
  for (const key of ["required", "preferred"] as const) {
    const raw = input[key];
    if (raw.length > 1200 || /[\p{Cc}<>]/u.test(raw.replace(/[\t\r\n]/g, ""))) {
      return "Use plain text up to 1,200 characters in each list. Remove tags and control characters.";
    }
    for (const entry of raw.split(/[,;\r\n]/)) {
      const term = normalize(entry).replace(/^[-•*]\s+/u, "");
      if (!term) continue;
      if (term.length > 64 || !/[\p{L}\p{N}]/u.test(term)) {
        return "Use terms with a letter or number and up to 64 characters each. Split long requirements into keywords.";
      }
      const label = families.get(term.toLowerCase())?.[0] ?? term;
      const id = label.toLowerCase();
      if (!seen.has(id)) groups[key].push(label);
      seen.add(id);
    }
    if (groups[key].length > 40) return "Use up to 40 distinct terms per list.";
  }
  if (!seen.size) return "Insufficient evidence. Add at least one required or preferred term from the job.";
  return groups;
}

type Hit = { section: Name; line: number; text: string };
type Match = { term: string; hits: Hit[] };
export type Score = { matches: Match[]; missing: string[]; total: number; percent: number | null };

// Escape every term before matching. Keep + and # inside tokens.
// A JS alias must not match the suffix of Node.js.
export function termPattern(term: string) {
  const forms = families.get(term.toLowerCase()) ?? [term];
  const literal = forms.map(s => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
  return new RegExp(`(?:^|[^\\p{L}\\p{M}\\p{N}_+#.])(${literal})(?![\\p{L}\\p{M}\\p{N}_+#])`, "iu");
}

export function coverageLine(line: string) {
  return normalize(line.replace(/https?:\/\/\S+/giu, " "));
}

export function analyze(draft: Draft, groups: Groups) {
  const visible = draft.filter(part => !part.hidden && part.text.trim());
  const sections = visible.filter(part => part.name !== "Links").map(part => ({
    name: part.name,
    lines: part.text.split("\n").map(coverageLine),
  }));
  const readable = sections.some(({ lines }) => lines.some(line => /[\p{L}\p{N}]/u.test(line)));
  function score(terms: string[]): Score {
    const matches: Match[] = [];
    const missing: string[] = [];
    const total = terms.length;
    if (!readable || !total) return { matches, missing, total, percent: null };
    for (const term of terms) {
      const find = termPattern(term);
      const hits: Hit[] = [];
      for (const { name, lines } of sections) {
        for (const [index, line] of lines.entries()) {
          const match = find.exec(line);
          if (match) {
            hits.push({ section: name, line: index + 1, text: match[1] });
            break;
          }
        }
      }
      if (hits.length) matches.push({ term, hits });
      else missing.push(term);
    }
    return { matches, missing, total, percent: Math.round(100 * matches.length / total) };
  }
  const risks: string[] = [];
  for (const { name, text } of visible) {
    if (/\t|[|].*[|]/u.test(text)) risks.push(`${name} uses tabs or repeated pipes. Check the reading order.`);
    if (text.split("\n").some(line => line.length > 180)) risks.push(`${name} has a line over 180 characters. Check wrapping.`);
    if (/\S{61}/u.test(text)) risks.push(`${name} contains a long unbroken string. Check for overflow.`);
  }
  return { required: score(groups.required), preferred: score(groups.preferred), readable, risks };
}
