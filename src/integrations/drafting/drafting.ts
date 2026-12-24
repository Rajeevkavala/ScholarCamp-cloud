import { termKey, type Groups } from "../../modules/ats/coverage.ts";
import { textLimit, type Draft } from "../../modules/resumes/draft.ts";
import { digest } from "../../modules/jobs/job.ts";
import type { Plan } from "../../modules/tailoring/tailoring.ts";

export const intent = "highlight-skills";
export const maxFacts = 4;
type Fact = { id: string; value: string };
export type DraftInput = { intent: typeof intent; facts: Fact[]; terms: Groups };
export type Suggestion = { intent: typeof intent; lines: { citation: string; text: string }[] };
export interface DraftAdapter {
  suggest(input: DraftInput, signal: AbortSignal): Promise<unknown>;
}

// Closed vocabulary. Never forward free text, profile fields, documents, job prose or source IDs.
const technologies = new Set([
  "java", "javascript", "typescript", "python", "sql", "c", "c++", "c#", "html", "css", "node.js",
  "react", "git", "docker", "kubernetes", "postgresql", "mysql", "linux", "rust", "kotlin", "swift",
]);
function technology(value: string) {
  if (!/^[A-Za-z+#. ]{1,32}$/.test(value)) return;
  const key = termKey(value);
  return technologies.has(key) ? key : undefined;
}
const skill = (value: string) => technology(value.replace(/ \((beginner|intermediate|advanced)\)$/, ""));

type Choice = Fact & { line: number };
export type Options = { choices: Choice[]; terms: Groups };

export function optionsFor(source: Draft, proposal: Plan, groups: Groups, basis: string): Options | undefined {
  const part = source.find(p => p.name === "Skills");
  if (!part || part.hidden || proposal.gaps.length || part.text.length + maxFacts * 2 > textLimit) return;
  const terms = [...groups.required, ...groups.preferred];
  if (!terms.length || terms.length > 16 || terms.some(t => !technology(t))) return;
  const matches = new Set(terms.map(termKey));
  const choices: Choice[] = [];
  const lines = part.text.split("\n");
  for (const claim of proposal.apply([]).claims) {
    if (claim.section !== "Skills") continue;
    const value = part.evidence[claim.evidence].value.trim();
    const key = skill(value);
    if (!key) return;
    if (!matches.has(key) || lines[claim.line - 1] !== value) continue;
    const id = digest([basis, intent, claim.sourceLine, claim.evidence]);
    choices.push({ id, value, line: claim.sourceLine });
  }
  if (!choices.length || choices.length > 16) return;
  return { choices, terms: { required: groups.required, preferred: groups.preferred } };
}

export function selectFacts(options: Options, ids: unknown): DraftInput | undefined {
  const selected = Array.isArray(ids) ? ids : [ids];
  if (!selected.length || selected.length > maxFacts || new Set(selected).size !== selected.length) return;
  const facts = options.choices.filter(c => selected.includes(c.id)).map(({ id, value }) => ({ id, value }));
  if (facts.length !== selected.length) return;
  return { intent, facts, terms: options.terms };
}

export const localDraft: DraftAdapter = {
  async suggest(input): Promise<Suggestion> {
    const priority = [...input.terms.required, ...input.terms.preferred].map(termKey);
    const rank = (fact: Fact) => priority.indexOf(skill(fact.value)!);
    const ordered = input.facts.toSorted((a, b) => rank(a) - rank(b));
    return { intent, lines: ordered.map(f => ({ citation: f.id, text: "• " + f.value })) };
  },
};

function exact(value: unknown, a: string, b: string): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype &&
    Object.keys(value).length === 2 && Object.hasOwn(value, a) && Object.hasOwn(value, b);
}

// Accept a permutation of whole selected facts with a bullet. Never render adapter prose.
// A changed digit, role, skill level or qualification fails even with a valid citation.
function validate(input: DraftInput, output: unknown) {
  if (!exact(output, "intent", "lines") || output.intent !== intent || !Array.isArray(output.lines) ||
      output.lines.length !== input.facts.length) return;
  const unused = new Map(input.facts.map(f => [f.id, f.value]));
  const ids: string[] = [];
  for (const row of output.lines) {
    if (!exact(row, "citation", "text") || typeof row.citation !== "string") return;
    const fact = unused.get(row.citation);
    if (!fact || row.text !== "• " + fact) return;
    ids.push(row.citation);
    unused.delete(row.citation);
  }
  return ids;
}

type Outcome = { status: "ready"; ids: string[] } | { status: "timeout" | "cancelled" | "unavailable" | "invalid" };

export async function generate(adapter: DraftAdapter, input: DraftInput, cancelled: AbortSignal): Promise<Outcome> {
  const signal = AbortSignal.any([cancelled, AbortSignal.timeout(1500)]);
  const stopped = (): Outcome => ({ status: cancelled.aborted ? "cancelled" : "timeout" });
  if (signal.aborted) return stopped();
  try {
    const output = await Promise.race([
      adapter.suggest(structuredClone(input), signal),
      new Promise<void>(resolve => signal.addEventListener("abort", () => resolve(), { once: true })),
    ]);
    if (signal.aborted) return stopped();
    const ids = validate(input, output);
    return ids ? { status: "ready", ids } : { status: "invalid" };
  } catch {
    return signal.aborted ? stopped() : { status: "unavailable" };
  }
}
