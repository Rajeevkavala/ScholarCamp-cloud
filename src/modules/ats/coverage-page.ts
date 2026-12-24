import { escape, page } from "../../shared/account-pages.ts";
import { aliases, analyze, rubric, type Score, type Source, type Terms } from "./coverage.ts";
import type { JobReview } from "./coverage-store.ts";
import type { Opportunity } from "../jobs/discovery.ts";
import { styles } from "../jobs/job-page.ts";
import type { Version, VersionInfo } from "../resumes/version-store.ts";

const editor = "/resumes/editor";
const css = styles + `
  nav, .choose, .split { display: flex; flex-wrap: wrap; gap: .7rem 1.3rem; align-items: center; }
  nav { margin: .7rem 0 1.4rem; }
  .choose { align-items: end; }
  .choose label { flex: 1 1 12rem; margin: 0; min-width: 0; }
  select { margin-top: .3rem; }
  button { width: auto; }
  .split { align-items: start; }
  .split > article { flex: 1 1 24rem; }
  .measure { display: flex; flex-wrap: wrap; align-items: baseline; gap: .5rem; background: #e6f1e9; padding: .65rem .9rem; border-radius: .5rem; }
  .measure strong { font: 2rem Georgia, serif; }
  table { width: 100%; border-collapse: collapse; margin-top: .5rem; background: #fffefa; }
  th, td { padding: .6rem 1rem; text-align: left; border-bottom: 1px solid #c2d3c8; }
  thead { background: #e6f1e9; }
  td { font-size: 1.25rem; font-variant-numeric: tabular-nums; }
  .review { background: #eff5ee; }
  .sheet { white-space: pre-wrap; margin-top: .3rem; }
  .flag { color: #80400f; }
  li { margin-bottom: .35rem; }
  ul { padding-left: 1.3rem; }
  h3 { margin: 1.25rem 0 .4rem; }
  h4 { margin: .9rem 0 .25rem; }
  article p { margin: .6rem 0; }
  [tabindex] { scroll-margin-top: 1rem; }
  @media (max-width: 40rem) {
    h1 { font-size: 2rem; }
    th, td { padding: .5rem .3rem; font-size: .94rem; }
    .choose label, .choose button { flex-basis: 100%; }
  }
`;

function versions(rows: VersionInfo[], version: string, compare: string, button: string) {
  const options = (selected: string) => rows.map(row =>
    `<option value="${row.id}"${row.id === selected ? " selected" : ""}>V${row.revision} · ${row.created.slice(0, 10)}</option>`).join("");
  return `<div class="choose">
    <label>Résumé version<select required name="version">${options(version)}</select></label>
    <label>Compare with<select name="compare"><option value="">No comparison</option>${options(compare)}</select></label>
    <button>${button}</button></div>`;
}

function sourceDetails(source: Source) {
  return `<details><summary>Original job wording</summary>
    <dl><dt>Required skills and qualifications</dt><dd>${escape(source.requiredSkills || "Unknown")}</dd>
    <dt>Preferred skills</dt><dd>${escape(source.preferredSkills || "Unknown")}</dd>
    <dt>Description</dt><dd>${escape(source.description)}</dd></dl></details>`;
}

function rules() {
  return `<p>ScholarCamp estimates keyword coverage from text. Employers use different ATS rules.
    This estimate cannot predict screening or hiring decisions.</p>
    <details><summary>Formula and matching rules · ${rubric}</summary>
      <p>For each list, divide the number of distinct matched terms by the number of distinct reviewed terms.
        Multiply by 100 and round to the nearest whole percent. Empty lists stay unscored.
        Repetitions add no points. A term in both lists counts only as required.</p>
      <p>Matching ignores case and extra spaces. We look for whole terms on one visible line at a time.
        Java and JavaScript are separate. C++ and C# keep their punctuation.
        The only aliases are ${aliases.map(([a, b]) => `${a} (${b})`).join(", ")}.</p>
      <p>We exclude headings, hidden sections, the Links section, HTTP and HTTPS addresses and source notes.
        A mention alone does not prove proficiency. Section and formatting checks do not change the percentages.</p>
    </details>`;
}

type Correction = { terms: Terms; version: string; compare: string; message: string };

export function reviewPage(item: Opportunity, rows: VersionInfo[], head?: JobReview, correction?: Correction) {
  const job = item.listing;
  const terms = correction?.terms ?? head?.terms ?? { required: job.requiredSkills, preferred: job.preferredSkills };
  const missing = !terms.required.trim() && !terms.preferred.trim();
  return page("Review job keywords", `
    <nav><a href="/jobs/discover/${item.id}">← Opportunity details</a><a href="${editor}">Open résumé editor</a></nav>
    <h2>${escape(job.title)} · ${escape(job.employer)}</h2>
    <p>${item.importedAt ? "Manual · Unverified" : "Synthetic example"} · ${head ? "Latest review R" + head.revision : "First review"}</p>
    ${sourceDetails(job)}
    ${correction ? `<p role="alert" tabindex="-1" autofocus>${correction.message}</p>` :
      missing ? '<p role="status">Insufficient evidence. Add required or preferred terms from the job to begin.</p>' : ""}
    ${rows.length ? `<form method="post" action="/jobs/${item.id}/coverage" autocomplete="off" spellcheck="false">
      <input type="hidden" name="base" value="${head?.id ?? ""}">
      <fieldset class="review"><legend>Confirm the terms to check</legend>
        <p id="guide">Correct the lists using the posting. Use commas or new lines between terms.
          Keep phrases together. Each list can contain up to 40 terms of 64 characters each.</p>
        <div class="pair"><div><label for="required">Required terms</label>
          <textarea name="required" id="required" rows="5" maxlength="1200" aria-describedby="guide">
${escape(terms.required)}</textarea></div>
          <div><label for="preferred">Preferred terms</label>
          <textarea name="preferred" id="preferred" rows="5" maxlength="1200" aria-describedby="guide">
${escape(terms.preferred)}</textarea></div></div>
        <p class="hint">Changes create a private review revision. Your source listing and saved résumés stay unchanged.</p>
        ${versions(rows, correction?.version ?? rows[0].id, correction?.compare ?? "", "Confirm and check")}
      </fieldset></form>` : `<p role="status">Save a résumé version first. Return here to review the terms.</p>
        <a href="${editor}">Create a saved version</a>`}
    ${rules()}`, css);
}

function scoreBlock(label: string, score: Score, revision: number) {
  const heading = `<h3>${label} terms</h3>`;
  if (score.percent === null) return heading + `<p>Insufficient evidence · Unscored.
    ${score.total ? "Add visible résumé text." : "No distinct terms in this list."}</p>`;
  return `${heading}<div class="measure"><strong>${score.percent}%</strong>
    <span>${score.matches.length} of ${score.total} matched</span></div>
    ${score.matches.length ? `<ul>${score.matches.map(({ term, hits }) => `<li><strong>${escape(term)}</strong> ·
      ${hits.map(hit => `<a href="#v${revision}-${hit.section}">${hit.section}, line ${hit.line}</a>
      “${escape(hit.text)}”`).join(" · ")}</li>`).join("")}</ul>` : ""}
    <p class="flag"><strong>Missing</strong> · ${score.missing.map(escape).join(", ") || "None"}</p>`;
}

type Analysis = ReturnType<typeof analyze>;

function summaryRow(version: Version, result: Analysis) {
  const cell = (score: Score) => score.percent === null ? "Unscored" : `${score.percent}%`;
  return `<tr><th scope="row"><a href="#v${version.revision}">V${version.revision} evidence</a></th>
    <td>${cell(result.required)}</td><td>${cell(result.preferred)}</td></tr>`;
}

function variant(version: Version, result: Analysis) {
  const { revision, draft } = version;
  const visible = draft.filter(p => !p.hidden && p.text.trim());
  const missing = [...result.required.missing, ...result.preferred.missing];
  const project = visible.some(p => p.name === "Projects");
  const evidence = result.required.matches[0] ?? result.preferred.matches[0];
  return `<article aria-labelledby="v${revision}">
    <h2 id="v${revision}" tabindex="-1">Résumé V${revision}</h2>
    <a href="${editor}/versions/${version.id}">Open saved preview V${revision}</a>
    ${!result.readable ? '<p role="status">Insufficient evidence. Save a version with readable text outside Links.</p>' : ""}
    ${scoreBlock("Required", result.required, revision)}${scoreBlock("Preferred", result.preferred, revision)}
    <h3>What to review</h3>
    ${evidence ? `<p>“${escape(evidence.hits[0].text)}” is already in ${evidence.hits[0].section}. Repeating it cannot increase coverage.</p>` : ""}
    ${missing.length ? `<p>${project ? "Review your Projects section" : "Check your work samples"} for evidence of
      “${escape(missing[0])}”. Mention it only if you can describe how you used it. Otherwise leave it out.</p>` : ""}
    <h3>Section completeness</h3>
    <ul>${draft.map(p => `<li>${p.name} · ${p.hidden ? "Hidden" : p.text.trim() ? "Present" : "Empty"}</li>`).join("")}</ul>
    <p>Education and experience eligibility remain uncertain. Section text cannot verify a degree, graduation year or time worked.</p>
    <h3>Formatting checks</h3>
    ${result.risks.length ? `<ul>${result.risks.map(risk => `<li>${risk}</li>`).join("")}</ul>` :
      "<p>No long lines, long unbroken strings or tabular separators flagged.</p>"}
    <p class="hint">These checks cover saved text only. Page layout and employer parsing are untested.</p>
    <h3>Visible wording · V${revision}</h3>
    ${visible.map(p => `<section id="v${revision}-${p.name}" tabindex="-1"><h4>${p.name}</h4>
      <p class="sheet" dir="auto">${escape(p.text)}</p></section>`).join("")}
    <a href="#v${revision}">Back to V${revision} coverage</a>
  </article>`;
}

function differences(first: Analysis, second: Analysis) {
  if (!first.readable || !second.readable) return "<p>Both versions need readable text to compare matches.</p>";
  const added = (a: Score, b: Score) => a.matches.filter(m => b.missing.includes(m.term)).map(m => escape(m.term));
  return (["required", "preferred"] as const).map(key => {
    const gains = added(second[key], first[key]);
    const losses = added(first[key], second[key]);
    const changes = [gains.length && `New matches · ${gains.join(", ")}`,
      losses.length && `Lost matches · ${losses.join(", ")}`].filter(Boolean);
    return `<p><strong>${key === "required" ? "Required" : "Preferred"}</strong> ·
      ${changes.join(" · ") || "No change in matches"}</p>`;
  }).join("");
}

export function reportPage(job: string, review: JobReview, rows: VersionInfo[], left: Version, right?: Version) {
  const { source, groups } = review;
  const first = analyze(left.draft, groups);
  const second = right && analyze(right.draft, groups);
  const path = `/jobs/${job}/coverage`;
  return page("ATS keyword coverage", `
    <nav><a href="/jobs/discover/${job}">← Opportunity details</a>
      <a href="/jobs/${job}/fit?review=${review.id}">Check candidate fit</a>
      <a href="${path}">Review latest terms</a><a href="${editor}">Open résumé editor</a></nav>
    <h2>${escape(source.title)} · ${escape(source.employer)}</h2>
    <p class="badge">Job review R${review.revision} · Rubric ${review.rubric}</p>
    <nav aria-label="Create a job variant">${[left, right].map(v => v
      ? `<a href="${path}/${review.id}/tailor/${v.id}">Tailor V${v.revision} for this job</a>` : "").join("")}</nav>
    <table aria-label="Coverage by résumé version">
      <thead><tr><th scope="col">Résumé</th><th scope="col">Required</th><th scope="col">Preferred</th></tr></thead>
      <tbody>${summaryRow(left, first)}${right && second ? summaryRow(right, second) : ""}</tbody>
    </table>
    ${rules()}
    <details><summary>Reviewed terms and requirements</summary>
      <dl><dt>Required</dt><dd>${escape(review.terms.required || "None")}</dd>
      <dt>Preferred</dt><dd>${escape(review.terms.preferred || "None")}</dd>
      <dt>Minimum years of experience</dt><dd>${escape(source.experience || "Unknown")}</dd>
      <dt>Graduation rules</dt><dd>${escape(source.graduation || "Unknown")}</dd>
      <dt>Eligible year</dt><dd>${escape(source.gradYear || "Unknown")}</dd></dl>
      ${sourceDetails(source)}</details>
    <form method="get" action="${path}/${review.id}" class="panel review">
      <p>Check another saved version against this same review and rubric. The editor opens the latest version.</p>
      ${versions(rows, left.id, right?.id ?? "", "Update comparison")}
    </form>
    ${right && second ? `<section class="panel"><h2>Changes from V${left.revision} to V${right.revision}</h2>
      ${differences(first, second)}</section>` : ""}
    <div class="split">${variant(left, first)}${right && second ? variant(right, second) : ""}</div>`, css);
}
