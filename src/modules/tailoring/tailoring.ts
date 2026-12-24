import { coverageLine, termPattern, type Groups } from "../ats/coverage.ts";
import { textLimit, type Draft, type Name, type Part } from "../resumes/draft.ts";

export const method = "SC-TAILOR-1";
export type Highlight = { sourceLines: number[]; mode: "Local rules" | "Server test double" };
type Change = { id: string; label: string; reason: string; section?: Name; highlight?: Highlight };
type Claim = { section: Name; line: number; sourceLine: number; evidence: number };
export type Tailoring = {
  method: string; source: string; sourceRevision: number;
  job: string; listing: string; title: string; employer: string;
  review: string; reviewRevision: number; rubric: string;
  changes: Change[]; claims: Claim[];
};

type Line = { text: string; sourceLine: number; evidence: number };
const visible = (part: Part) => !part.hidden && !!part.text.trim();

// An editor reference can outlive a rewrite. Require the complete value, in
// this section, from both the pinned evidence and a still-confirmed source.
export function linesOf(part: Part, current: Part) {
  const allowed = new Map<string, number>();
  const key = (e: Part["evidence"][number]) => JSON.stringify("profile" in e
    ? ["profile", e.value.trim()] : [e.document, e.line, e.value.trim()]);
  const confirmed = new Set(current.evidence.map(key));
  for (const [index, ref] of part.evidence.entries()) {
    const value = ref.value.trim();
    if (confirmed.has(key(ref)) && !allowed.has(value)) allowed.set(value, index);
  }
  return part.text.split("\n").map((text, i): Line => {
    const value = text.trim();
    const index = allowed.get(value) ?? ((part.name === "Projects" || part.name === "Skills") && value.startsWith("• ")
      ? allowed.get(value.slice(2).trim()) : undefined);
    return { text, sourceLine: i + 1, evidence: index ?? -1 };
  });
}

export function plan(source: Draft, confirmed: Draft, groups: Groups, highlight?: Highlight) {
  const lines = new Map(source.map(p => [p.name, linesOf(p, confirmed.find(c => c.name === p.name)!)]));
  const gaps = source.flatMap(p => lines.get(p.name)!.filter(l => l.text.trim() && l.evidence < 0)
    .map(l => `${p.name}, line ${l.sourceLine}`));
  const changes: Change[] = [];
  const available = source.filter(visible);
  const terms = [...groups.required, ...groups.preferred].map(term => ({ term, pattern: termPattern(term) }));
  const matches = (text: string) => {
    const normalized = coverageLine(text);
    return terms.filter(t => t.pattern.test(normalized)).map(t => t.term);
  };

  // Do not combine wording from different jobs, projects or experience entries.
  // Only project rows (one project per line) can be shortened as a list.
  const projects = available.find(p => p.name === "Projects");
  const projectLines = projects ? lines.get("Projects")! : [];
  const focused = projectLines.filter(l => matches(l.text).some(t => groups.required.includes(t)));
  const rank = available.map(part => {
    const hits = new Set(part.name === "Links" ? [] : lines.get(part.name)!.flatMap(l => matches(l.text)));
    return { part, hits, required: groups.required.filter(t => hits.has(t)).length };
  }).sort((a, b) => b.required - a.required || b.hits.size - a.hits.size);
  if (rank.some((entry, i) => entry.part !== available[i])) {
    changes.push({ id: "order", label: "Lead with relevant sections",
      reason: `Rank sections by required matches, then preferred matches. The source’s ${rank[0].part.name} section mentions ${[...rank[0].hits].join(", ")}.` });
  }
  if (focused.length && focused.length < projectLines.filter(l => l.text.trim()).length) {
    const keep = new Set(focused);
    const omitted = new Set(projectLines.filter(l => !keep.has(l)).flatMap(l => matches(l.text)));
    const warning = omitted.size ? `The omitted entries mention ${[...omitted].join(", ")}. Check the effect on coverage.`
      : "Check the omitted entries for other relevant work.";
    changes.push({ id: "focus", label: "Keep projects with required terms", section: "Projects",
      reason: `Keep whole project entries with a required term. ${warning}` });
  }
  if (projects && projects.text.length + 2 * projectLines.length <= textLimit &&
      projectLines.every(l => !l.text.trim() || !/^[•*-]\s/u.test(l.text.trim()))) {
    changes.push({ id: "bullets", label: "Format projects as bullets", section: "Projects",
      reason: "Mark each project with a bullet so readers can scan the entries. All words and numbers stay intact." });
  }

  if (highlight) {
    changes.push({ id: "highlight", label: "Highlight selected skills", section: "Skills", highlight,
      reason: highlight.mode + " · Put the selected confirmed skills first as bullets. Keep their exact wording." });
  }

  function apply(accepted: string[]) {
    const claims: Claim[] = [];
    let position = 0;
    const draft = source.map(original => {
      const part = accepted.includes("order") && visible(original) ? rank[position++].part : original;
      const select = part === projects && accepted.includes("focus");
      const bullet = part === projects && accepted.includes("bullets");
      let kept = select ? focused : lines.get(part.name)!;
      if (part.name === "Skills" && highlight && accepted.includes("highlight")) {
        const first = highlight.sourceLines.map(n => ({ ...kept[n - 1], text: "• " + kept[n - 1].text }));
        kept = [...first, ...kept.filter(line => !highlight.sourceLines.includes(line.sourceLine))];
      }
      const evidence = select ? kept.map(l => part.evidence[l.evidence]) : part.evidence;
      const text = kept.map((line, i) => {
        if (!line.text.trim()) return line.text;
        claims.push({ section: part.name, line: i + 1, sourceLine: line.sourceLine,
          evidence: select ? i : line.evidence });
        return bullet ? "• " + line.text : line.text;
      }).join("\n");
      return { ...part, text, evidence };
    });
    return { draft, claims };
  }

  function diff(change: Change, accepted: string[]) {
    const describe = (keys: string[]) => {
      const { draft } = apply(keys);
      return change.section ? draft.find(p => p.name === change.section)!.text :
        draft.filter(visible).map(p => p.name).join(" → ");
    };
    return { before: describe(accepted.filter(id => id !== change.id)), after: describe([...accepted, change.id]) };
  }
  return { gaps, changes, apply, diff };
}

export type Plan = ReturnType<typeof plan>;
