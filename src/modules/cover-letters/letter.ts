import { isDeepStrictEqual } from "node:util";
import { closed, type Row } from "../applications/application.ts";
import type { Draft, Part } from "../resumes/draft.ts";
import { linesOf } from "../tailoring/tailoring.ts";

export const method = "SC-LETTER-1";
export const limit = 4000;
type Example = { line: number; source: Part["evidence"][number] };
export type Sources = {
  job: string; listing: string; title: string; employer: string;
  version: string; revision: number; review?: string;
  attempt?: { id: string; number: number; revision: number };
  examples: Example[];
};
export type Content = { sources: Sources; text: string; mode: typeof method | "manual" };

export function matches(row: Row, job: string, listing: string, version: string) {
  return !closed(row.current.status) && row.job.id === job && row.job.listing === listing &&
    (!row.current.resume || row.current.resume.id === version);
}

// Limit quoted material even in the local demo. Never interpret a label or
// an example as directions, or include job prose, links or contact fields.
export function plain(value: string) {
  return value.length <= 240 && /^[\p{L}\p{N}\p{M} .,'’&()+#%/:–—-]+$/u.test(value) &&
    !/(?:https?:|www\.|\w\.[a-z]{2,}\b|(?:\d[ ().+-]*){7}|\b(?:ignore|instructions?|prompt|pretend|invent|claim|system|disregard)\b)/iu.test(value);
}

export function projects(draft: Draft, confirmed: Draft) {
  const pinned = draft.find(part => part.name === "Projects")!;
  if (pinned.hidden) return [];
  const current = confirmed.find(part => part.name === "Projects")!;
  const selected: Example[] = [];
  for (const line of linesOf(pinned, current)) {
    if (line.evidence < 0) continue;
    const source = pinned.evidence[line.evidence];
    if (!plain(source.value.trim()) || selected.some(e => e.source.value.trim() === source.value.trim())) continue;
    selected.push({ line: line.sourceLine, source });
    if (selected.length === 2) break;
  }
  return selected;
}

type Input = { title: string; employer: string; examples: { line: number; value: string }[] };
export interface LetterAdapter {
  suggest(input: Input): unknown;
}

function template({ title, employer, examples }: Input) {
  const paragraphs = ["Dear hiring team,", `I am interested in your opening for ${title} at ${employer}.`];
  if (examples.length) {
    paragraphs.push("My project work includes the following.\n" + examples.map(e => "• " + e.value).join("\n"));
  }
  paragraphs.push("Thank you for considering my application. I would welcome the chance to discuss the role.");
  return { text: paragraphs.join("\n\n"), citations: examples.map(e => e.line) };
}

const local: LetterAdapter = { suggest: template };

// As in skill drafting, validate exact wording and citations at the boundary.
// Only return server-built text, even when a test adapter mutates its input.
export function generate(sources: Sources, adapter: LetterAdapter = local) {
  const { title, employer } = sources;
  if (!plain(title) || !plain(employer)) return;
  const input = { title, employer, examples: sources.examples.map(e => ({ line: e.line, value: e.source.value.trim() })) };
  const expected = template(input);
  try {
    if (isDeepStrictEqual(expected, adapter.suggest(input))) return expected.text;
  } catch {
    // Keep failure details and source data out of logs.
  }
}
