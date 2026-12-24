import { escape, page } from "../../shared/account-pages.ts";
import type { JobReview } from "../ats/coverage-store.ts";
import { analyze, type Score } from "../ats/coverage.ts";
import type { Draft } from "../resumes/draft.ts";
import { intent, maxFacts, type Options } from "../../integrations/drafting/drafting.ts";
import { sheet, sourceLabel } from "../resumes/editor-page.ts";
import { styles } from "../jobs/job-page.ts";
import { method, type Plan } from "./tailoring.ts";
import type { Version } from "../resumes/version-store.ts";

const css = styles + `
  nav, .choices, .finish { display: flex; flex-wrap: wrap; gap: .6rem 1rem; align-items: center; }
  nav { margin-bottom: 1.5rem; }
  .finish { justify-content: space-between; background: #163d34; color: #fffefa; }
  .finish button { color: #163d34; background: #fffefa; }
  .finish button:focus-visible { outline-color: #ffce9f; }
  button { width: auto; min-height: 2.75rem; padding: .5rem 1rem; }
  button[disabled] { opacity: .66; }
  .choices button:not(:first-child) { color: #163d34; background: #deede5; }
  .choices button[aria-pressed=true] { outline: 2px solid #163d34; outline-offset: 1px; font-weight: bold; }
  .choices button:focus-visible { outline: 3px solid #a53d11; outline-offset: 4px; }
  .pair { gap: .65rem; margin-bottom: .85rem; }
  .pair > div { padding: .8rem; background: #f5eee4; border-radius: .4rem; }
  .pair > div + div { background: #e5f2e7; }
  .copy, .sheet p { white-space: pre-wrap; margin: .3rem 0; }
  .sheet h3 { border-bottom: 1px solid #c2d3c8; margin: 1rem 0 .25rem; }
  .preview { background: white; }
  .result { font-variant-numeric: tabular-nums; }
  .decision { margin: .5rem 0; font-weight: 650; scroll-margin-top: 3rem; }
  details { margin-bottom: .7rem; }
  ul { padding-left: 1.25rem; }
  .open { padding-left: 1rem; border-left: .25rem solid #ad5524; margin: 1.2rem 0; }
  .suggest label { display: flex; align-items: center; gap: .65rem; min-height: 2.75rem; margin: 0; }
  .suggest input[type=checkbox] { width: 1.25rem; height: 1.25rem; accent-color: #165544; }
  .suggest summary { line-height: 1.5; }
  @media (max-width: 40rem) {
    .choices { gap: .6rem; }
    button { padding: .5rem .7rem; }
    .finish button { width: 100%; }
  }
`;

type View = {
  root: string; source: Version; review: JobReview; listing: string; basis: string;
  proposal: Plan; state: string; focus: number; error: boolean; draft: Draft;
  drafting: { mode: string; options?: Options; selected: string[]; notice: string; failed: boolean; suggestion?: string };
};

function draftPanel(target: string, basis: string, state: string, info: View["drafting"]) {
  const { options, mode, notice, selected, suggestion } = info;
  return `<section class="panel suggest" aria-label="Optional drafting">
    <h2>Skill highlights · ${mode}</h2>
    <p>${mode === "Local rules" ? "Local rules give the same draft for the same selection." : "A server test double is active."}
      Hosted AI is off. Nothing leaves this demo.</p>
    ${suggestion ? `<p>Review the skill change below. Accept it and save a new version to keep it.</p>`
      : options ? `<details${notice ? " open" : ""}><summary>Choose skills for a draft</summary>
        ${notice ? `<p tabindex="-1" autofocus role="${info.failed ? "alert" : "status"}">${escape(notice)}</p>` : ""}
        <form method="post" action="${target}/draft">
          <input type="hidden" name="basis" value="${basis}"><input type="hidden" name="state" value="${state}">
          <input type="hidden" name="intent" value="${intent}">
          <fieldset><legend>Select 1–${maxFacts} confirmed skills</legend>
            <p>Only matching technical skills are listed. Put selected skills first as bullets, keeping their wording.
              The draft uses only your selection and the reviewed technical terms.</p>
            ${options.choices.map(c => `<label><input type="checkbox" name="fact" value="${c.id}"${selected.includes(c.id) ? " checked" : ""}>
              ${escape(c.value)} · Skills, line ${c.line}</label>`).join("")}
          </fieldset>
          <p class="hint">Use the browser’s Stop control to cancel a request. You can discard the suggestion before saving.</p>
          <div class="choices"><button>Draft skill highlights</button>
            ${mode === "Server test double" ? `<button formaction="${target}/draft/local">Use local rules</button>` : ""}</div>
        </form></details>`
      : `<p>Use a confirmed, visible skill that matches a reviewed term and has no bullet yet. This option
          requires recognized technical names throughout Skills and both term lists, with up to 16 reviewed
          terms and 16 matches. You can still review other changes below.</p>`}
  </section>`;
}

function percent(score: Score) {
  return score.percent === null ? "Unscored" : `${score.percent}% (${score.matches.length}/${score.total})`;
}

export function tailoringPage({ root, source, review, listing, basis, proposal, state, focus, error, draft, drafting }: View) {
  const path = `${root}/${review.id}`;
  const saved = `/resumes/editor/versions/${source.id}`;
  const { changes } = proposal;
  const accepted = changes.filter((_, i) => state[i] === "A").map(c => c.id);
  const before = analyze(source.draft, review.groups);
  const after = analyze(draft, review.groups);
  const missing = after.readable ? [...after.required.missing, ...after.preferred.missing]
    : [...review.groups.required, ...review.groups.preferred];
  const { claims } = proposal.apply([]);
  const cards = changes.map((change, i) => {
    const diff = proposal.diff(change, accepted);
    const refs = claims.flatMap(c => {
      const part = source.draft.find(p => p.name === c.section)!;
      if (part.hidden || (change.section && c.section !== change.section)) return [];
      if (change.highlight && !change.highlight.sourceLines.includes(c.sourceLine)) return [];
      const ref = part.evidence[c.evidence];
      return [`<li><a href="${saved}#source-${c.section}-${c.sourceLine}">V${source.revision} · ${c.section}, line ${c.sourceLine}</a>
        · ${sourceLabel(ref)} · <bdi>${escape(ref.value)}</bdi></li>`];
    });
    const decision = state[i] === "A" ? "Accepted" : state[i] === "R" ? "Rejected" : "Pending";
    return `<article aria-labelledby="${change.id}">
      <h2 id="${change.id}">${i + 1}. ${change.label}</h2>
      <p>${escape(change.reason)}</p>
      <div class="pair"><div><strong>Without this change</strong><p class="copy" dir="auto">${escape(diff.before)}</p></div>
        <div><strong>With this change</strong><p class="copy" dir="auto">${escape(diff.after)}</p></div></div>
      <details><summary>Source evidence · ${change.label}</summary><ul>${refs.join("")}</ul></details>
      <p class="decision" ${focus === i ? 'role="status" tabindex="-1" autofocus' : ""}>${decision} · ${change.label}</p>
      <div class="choices">${["Accept", "Reject", "Undo"].map((action, index) =>
        `<button name="action" value="${action.toLowerCase()}-${change.id}" aria-label="${action} · ${change.label}"
          ${index === 2 ? (state[i] === "-" ? "disabled" : "") : `aria-pressed="${state[i] === "AR"[index]}"`}>${action}</button>`
      ).join("")}
        ${change.highlight ? '<button name="action" value="cancel-draft">Discard suggestion</button>' : ""}</div>
    </article>`;
  });
  return page(`Tailor résumé V${source.revision}`, `
    <nav><a href="${path}?version=${source.id}">← Keyword coverage</a>
      <a href="${saved}">Source V${source.revision}</a><a href="#preview">Jump to draft</a></nav>
    <h2>${escape(review.source.title)} · ${escape(review.source.employer)}</h2>
    <p class="hint">Job revision ${listing.slice(0, 10)} · Review R${review.revision} · <span style="white-space: nowrap">${method}</span></p>
    <p>Review each change against the saved wording. Only accepted changes go into the new version.
      Undo resets one choice. Leaving this page discards unsaved choices.</p>
    <p><b>Required</b> · ${escape(review.groups.required.join(", ") || "None")}<br>
      <b>Preferred</b> · ${escape(review.groups.preferred.join(", ") || "None")}</p>
    <section class="open" aria-label="Questions to verify"><h2>Questions to verify</h2>
      ${missing.length ? `<p>Missing from the draft · <strong>${escape(missing.join(", "))}</strong>.
        Which of these terms can you support with confirmed work?</p>` : ""}
      <p>What result can you verify? Is there a measured value and a source for it?
        Leave unknowns out. Confirm new facts separately before starting another version.</p></section>
    ${draftPanel(`${path}/tailor/${source.id}`, basis, state, drafting)}
    <form method="post" action="${path}/tailor/${source.id}" autocomplete="off">
      <input type="hidden" name="basis" value="${basis}"><input type="hidden" name="state" value="${state}">
      ${drafting.suggestion ? `<input type="hidden" name="suggestion" value="${drafting.suggestion}">` : ""}
      ${error ? '<p role="alert" tabindex="-1" autofocus>Accept at least one change before saving.</p>' : ""}
      ${cards.join("") || '<p role="status">No supported changes to suggest for this version and review.</p>'}
      <section class="panel preview" id="preview" tabindex="-1"><h2>Draft preview</h2>
        <p class="result">${review.rubric} · Source → draft<br>
          Required · ${percent(before.required)} → ${percent(after.required)}<br>
          Preferred · ${percent(before.preferred)} → ${percent(after.preferred)}</p>
        ${sheet(draft)}</section>
      ${cards.length ? `<div class="panel finish"><b>${accepted.length} of ${cards.length} accepted</b>
        <button name="action" value="save"${accepted.length ? "" : " disabled"}>Save as new version</button></div>` : ""}
    </form>`, css);
}
