import { escape, page } from "../../shared/account-pages.ts";
import type { Job, JobSummary } from "./job-store.ts";
import { choices, fields, labels, limits, multiline, required, type Errors, type Field, type Listing } from "./job.ts";

export const styles = `
  body { width: min(92%, 66rem); overflow-wrap: anywhere; }
  main { padding: 2rem 0; }
  h2, legend { font: 1.5rem Georgia, serif; margin: 0; }
  .layout { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr); gap: 1.5rem; align-items: start; }
  .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0 1rem; }
  fieldset, article, .panel { min-width: 0; border: 1px solid #c2d3c8; border-radius: .8rem; background: #fffefa; padding: 1rem 1.25rem 1.3rem; margin: 0 0 1.25rem; }
  legend { padding: 0 .45rem; }
  label { margin: .75rem 0 .25rem; }
  input, textarea { width: 100%; min-width: 0; border: 1px solid #658175; border-radius: .5rem; padding: .7rem; font: inherit; color: inherit; }
  textarea { display: block; resize: vertical; }
  select { min-width: 0; }
  button { margin-top: 0; }
  .hint, .error { display: block; font-size: .92rem; color: #456256; margin: .25rem 0 .5rem; }
  .error { color: #91280f; }
  [aria-invalid=true] { border: 2px solid #91280f; }
  [role=alert], [role=status] { padding: .8rem 1rem; margin: 1rem 0; background: #fff0de; }
  [role=status] { background: #dfefe5; }
  .badge { display: inline-block; padding: .22rem .65rem; background: #ffebd6; border-radius: 1rem; color: #80400f; font-weight: 650; font-size: .9rem; }
  ul.jobs { list-style: none; margin: 0; padding: 0; }
  .jobs li { border-top: 1px solid #d2dfd5; padding-top: .9rem; margin-top: .9rem; }
  .jobs a, summary, dt { font-weight: 650; }
  summary { cursor: pointer; padding: .6rem 0; }
  details + details { border-top: 1px solid #d2dfd5; }
  dt { margin-top: 1rem; }
  dd { margin: .15rem 0; white-space: pre-wrap; }
  time { font-variant-numeric: tabular-nums; }
  .role { font-size: 1.4rem; margin: .5rem 0; }
  @media (max-width: 46rem) {
    .layout, .pair { grid-template-columns: minmax(0, 1fr); }
    fieldset, article, .panel { padding: .85rem; }
  }
`;

const hints: Partial<Listing> = {
  description: "Paste plain text only. Keep personal information out.",
  sourceUrl: "Optional. Use a public HTTP or HTTPS address. ScholarCamp never opens it.",
  postingId: "If the source gives a stable job ID, enter it with the source URL.",
  graduation: "Include eligible years, degrees or branches as stated.",
  gradYear: "Enter a year only if the listing limits eligibility to that single year. Keep complex rules above.",
  experience: "Use 0 only when explicitly stated. Leave unknown requirements blank.",
  postedOn: "Use YYYY-MM-DD only if the source states a date.",
  salary: "Use the full amount in the selected currency, for example 600000.",
  deadline: "Use YYYY-MM-DD. Leave unknown dates blank.",
};

function date(iso: string) {
  return `<time datetime="${iso}">${iso.slice(0, 19).replace("T", " ")} UTC</time>`;
}

function list(rows: JobSummary[]) {
  return `<ul class="jobs">${rows.map(row => `<li>
    <a href="/jobs/${row.id}">${escape(row.title)} · ${escape(row.employer)}${row.postingId ? " · " + escape(row.postingId) : ""}</a>
    ${row.location ? `<br>${escape(row.location)}` : ""}
    <span class="hint">${date(row.importedAt)}</span></li>`).join("")}</ul>`;
}

export function jobForm(rows: JobSummary[], raw: Partial<Listing> = {}, errors: Errors = {}) {
  function control(key: Field) {
    const value = raw[key] ?? "";
    const error = errors[key];
    const hint = hints[key];
    const info = [hint && key + "-hint", error && key + "-error"].filter(Boolean).join(" ");
    const attrs = `name="${key}" id="${key}"${required.includes(key) ? " required" : ""}
      ${info ? `aria-describedby="${info}"` : ""}${error ? ' aria-invalid="true"' : ""}`;
    const options = choices[key];
    const input = options
      ? `<select ${attrs}><option value="">Unknown</option>${options.map(option =>
        `<option${value === option ? " selected" : ""}>${option}</option>`).join("")}</select>`
      : multiline.includes(key)
        ? `<textarea ${attrs} maxlength="${limits[key]}" rows="${key === "description" ? 7 : 3}">\n${escape(value)}</textarea>`
        : `<input ${attrs} maxlength="${limits[key]}" value="${escape(value)}"
            ${key === "salary" ? 'inputmode="decimal"' : key === "sourceUrl" ? 'inputmode="url"' : ""}>`;
    return `<div><label for="${key}">${labels[key]}</label>
      ${hint ? `<span class="hint" id="${key}-hint">${hint}</span>` : ""}
      ${input}${error ? `<span id="${key}-error" class="error">${error}</span>` : ""}</div>`;
  }

  const invalid = fields.filter(key => errors[key]);
  return page("Import a job", `
    <a href="/account">← Back to account</a> · <a href="/jobs/discover">Find opportunities</a> · <a href="#imports">Your imports (${rows.length})</a>
    <p>Use synthetic listings only. Job title, employer and description are required.
      Leave other fields blank when unknown. All manual imports are unverified.</p>
    ${invalid.length ? `<div role="alert" tabindex="-1" autofocus><strong>Job not imported. Check these fields.</strong>
      <ul>${invalid.map(key => `<li><a href="#${key}">${labels[key]}</a> — ${errors[key]}</li>`).join("")}</ul></div>` : ""}
    <div class="layout">
      <form method="post" action="/jobs" autocomplete="off" spellcheck="false" novalidate>
        <fieldset><legend>Listing</legend><div class="pair">${control("title")}${control("employer")}</div>
          ${control("description")}${control("location")}</fieldset>
        <fieldset><legend>Source evidence</legend>${control("sourceUrl")}${control("postingId")}</fieldset>
        <fieldset><legend>Requirements</legend>${control("requiredSkills")}${control("preferredSkills")}
          ${control("graduation")}${control("gradYear")}</fieldset>
        <fieldset><legend>Role details</legend>
          <div class="pair">${control("workMode")}${control("experience")}${control("fresher")}${control("internship")}</div>
          ${control("postedOn")}</fieldset>
        <fieldset><legend>Pay and deadline</legend>${control("salary")}
          <div class="pair">${control("currency")}${control("period")}</div>${control("deadline")}</fieldset>
        <button>Import job</button>
      </form>
      <aside class="panel" id="imports" tabindex="-1"><h2>Your imports</h2>
        ${rows.length ? `<p class="badge">Manual · Unverified</p>${list(rows)}`
          : "<p>No jobs imported yet. Your first listing will appear here.</p>"}
      </aside>
    </div>`, styles);
}

function details(values: Listing) {
  return `<dl>${fields.filter(key => values[key]).map(key =>
    `<dt>${labels[key]}</dt><dd dir="auto">${escape(values[key])}</dd>`).join("")}</dl>`;
}

export function jobPage(job: Job, outcome?: string) {
  const notice = outcome === "duplicate"
    ? `Already imported. Matched by ${escape(job.method)}. The first listing is unchanged. Distinct submissions are kept below.`
    : outcome === "imported" ? "Job imported. Review the listing and its source below." : "";
  return page("Job details", `
    <a href="/jobs">← Import a job</a> · <a href="/jobs#imports">Your imports</a>
    · <a href="/jobs/discover/${job.id}">View opportunity and save</a>
    · <a href="/jobs/${job.id}/coverage">Check ATS keyword coverage</a>
    · <a href="/jobs/${job.id}/fit">Check candidate fit</a>
    · <a href="/jobs/applications/job/${job.id}">Track application</a>
    · <a href="/interviews/new/${job.id}">Practise a mock interview</a>
    ${notice ? `<p role="status" tabindex="-1" autofocus>${notice}</p>` : ""}
    <p class="role"><strong>${escape(job.listing.title)}</strong> · ${escape(job.listing.employer)}</p>
    <div class="layout">
      <article><h2>Listing</h2>${details(job.listing)}</article>
      <aside>
        <section class="panel"><h2>Source evidence</h2>
          <p class="badge">Manual · Unverified</p>
          <p>Imported ${date(job.importedAt)}<br>Last verified · Never</p>
          ${!job.listing.sourceUrl ? "<p>No source URL provided.</p>" : ""}
          <p class="hint">Source addresses are plain text. No listing was fetched or checked.</p>
          ${job.evidence.map((entry, i) => `<details><summary>Original submission ${i + 1}</summary>
            ${date(entry.submittedAt)}${details(entry.raw)}</details>`).join("")}
        </section>
        ${job.related.length ? `<section class="panel"><h2>Possible matches</h2>
          <p>These imports have the same employer and job title. They were kept separate. Open each one to review its source.</p>
          ${list(job.related)}</section>` : ""}
      </aside>
    </div>`, styles);
}
