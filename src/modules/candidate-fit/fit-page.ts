import { escape, page } from "../../shared/account-pages.ts";
import type { JobReview } from "../ats/coverage-store.ts";
import type { Opportunity } from "../jobs/discovery.ts";
import { evaluateFit, rubric, rules, threshold } from "./fit.ts";
import { styles } from "../jobs/job-page.ts";
import type { ProfileStore } from "../profile/profile-store.ts";

const css = styles + `
  nav { display: flex; flex-wrap: wrap; gap: .6rem 1.5rem; }
  .sources { margin: .4rem 0 1.25rem; }
  .warning { border-left: .35rem solid #a23c12; background: #fff0de; }
  .warning h2, .unmet { color: #8a2f10; }
  .estimate { background: #143f35; color: #fffefa; }
  .figure { font: 2.6rem Georgia, serif; display: block; margin: .3rem 0; }
  .estimate p:last-child, .panel p:last-child { margin-bottom: 0; }
  .estimate summary { color: #cff5e3; }
  .estimate summary:focus-visible { outline-color: #ffce9f; }
  .rule, .line { border-top: 1px solid #cbdad1; padding: .8rem 0; }
  .line { display: grid; grid-template-columns: 11rem 1fr 9rem; gap: 1rem; align-items: baseline; }
  .line strong { font-variant-numeric: tabular-nums; text-align: right; }
  .rule:last-child, .line:last-child { padding-bottom: 0; }
  .rule b { margin-right: .5rem; }
  .rules h2, .evidence h2 { margin-bottom: .7rem; }
  .next { padding: .85rem 1rem; margin: 0 0 1.25rem; background: #ddefe4; border-radius: .5rem; }
  @media (max-width: 46rem) {
    .line { grid-template-columns: 1fr; gap: .25rem; }
    .line strong { text-align: left; }
    .pair > * { min-width: 0; }
  }
`;

const points = (value: number) => Number(value.toFixed(2));

export function fitPage(item: Opportunity, revision: string, profile: ReturnType<ProfileStore["confirmed"]>,
  review: JobReview | undefined, basis: string) {
  const job = item.listing;
  const path = `/jobs/${item.id}`;
  const { checks, components, earned, known, percentage, mismatch, next } = evaluateFit(job, profile?.facts, review?.groups);
  const heading = mismatch ? "Mandatory mismatch" : "Mandatory checks";
  const signals = [
    ["Strengths", components.filter(c => c.score !== null && c.score > 0)],
    ["Gaps", components.filter(c => c.score !== null && c.score < 1)],
    ["Unknowns", components.filter(c => c.score === null && !c.inactive)],
  ] as const;

  return page("Candidate fit", `
    <nav><a href="/jobs/discover/${item.id}">← Opportunity details</a>
      <a href="/profile">Update profile</a><a href="${path}/coverage">Check ATS keyword coverage</a></nav>
    <p class="role"><strong>${escape(job.title)}</strong> · ${escape(job.employer)}</p>
    <p class="sources hint">${item.importedAt ? "Manual · Unverified" : "Synthetic listing"} · Job revision ${revision.slice(0, 10)}
      · ${profile ? `Confirmed profile P${profile.revision}` : "No confirmed profile"}
      · ${review ? `Reviewed terms R${review.revision}` : "Original job terms"}</p>

    <section class="panel rules${mismatch ? " warning" : ""}" aria-labelledby="checks">
      <h2 id="checks">${heading}</h2>
      ${checks.map(rule => `<div class="rule">
        <b class="${rule.status.toLowerCase()}">${rule.status} · ${rule.label}</b>
        ${escape(rule.evidence)}</div>`).join("")}
      <p class="hint">${rules} · These checks cover explicit rules only. Verify any other requirements in the listing.
        ${job.graduation ? `Graduation wording · “${escape(job.graduation)}”` : ""}</p>
    </section>
    <p class="next"><strong>Next step</strong> · ${escape(next)}</p>
    <div class="pair">
      <section class="panel estimate" aria-labelledby="estimate">
        <h2 id="estimate">ScholarCamp fit estimate</h2>
        <strong class="figure">${percentage === null ? "Insufficient evidence" : percentage.toFixed(1) + "%"}</strong>
        <p><b>${points(earned)} of ${known} known points earned</b><br>Coverage · ${known} of 100 weight points</p>
        <p>${rubric} · Earned points ÷ known weight × 100. At least ${threshold} known points are needed.</p>
        <details><summary>How the points work</summary>
          <p>Multiply each weight by a match from 0 to 1. Unknown and inapplicable factors have no weight.
          Round only for display. Mandatory checks take priority over this estimate.</p>
          <p>Each skill list uses its share of distinct terms found in confirmed skills at any level.
          Required terms take priority over duplicate preferred terms.
          Projects use the share of required terms mentioned in project lines. Missing evidence leaves a gap.
          A mention alone cannot prove proficiency.</p>
          <p>Other factors earn full points or none. Compare completed years with the stated minimum,
          the graduation year with the listed year, and the exact job title with preferred roles.
          Work mode must match or be flexible. On-site and hybrid roles also need a matching city.
          Compare pay only in matching units against your expectation.</p>
        </details>
      </section>
      <section class="panel">
        <h2>What stands out</h2>
        <dl>${signals.map(([name, items]) => `<dt>${name}</dt><dd>${items.map(c => c.label).join(", ") || "None identified"}</dd>`).join("")}</dl>
        <p class="hint">A partial match can show both a strength and a gap. The estimate uses confirmed profile details only.
          You decide whether to apply. ATS keyword coverage is separate.</p>
      </section>
    </div>
    <section class="panel evidence" aria-labelledby="evidence">
      <h2 id="evidence">Evidence by factor</h2>
      ${components.map(c => `<div class="line"><b>${c.label}</b><span>${escape(c.evidence)}</span>
        <strong>${c.score === null ? `${c.inactive ? "Excluded" : "Unknown"} · weight ${c.weight}`
          : `${points(c.weight * c.score)} / ${c.weight} pts`}</strong></div>`).join("")}
    </section>
    ${item.importedAt && percentage !== null ? `<form class="panel" method="post" action="${path}/fit/record">
      <input type="hidden" name="basis" value="${basis}">
      <h2>Keep this assessment</h2>
      <p>Count this job once on your dashboard, regardless of the score. You can assess it again when your details change.</p>
      <button>Record fit assessment</button></form>`
      : `<p class="hint">${item.importedAt ? "A fit estimate needs enough confirmed evidence before you can record it."
        : "Example jobs are for practice. Only imported jobs can count as assessed matches."}</p>`}
    <nav><a href="/account">← Back to account</a><a href="${path}/fit?basis=${basis}">Check these revisions</a>
      <a href="${path}/fit">Recalculate with latest details</a></nav>
    <p class="hint">Drafts and résumé text are excluded. Confirm profile edits before recalculating.
      The latest job term review replaces the original skill lists here.</p>`, css);
}
