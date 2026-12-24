import { escape, page } from "../../shared/account-pages.ts";
import type { Row } from "../applications/application.ts";
import type { Opportunity } from "../jobs/discovery.ts";
import type { Entry, Letter } from "./letter-store.ts";
import { limit, method, type Sources } from "./letter.ts";
import type { VersionInfo } from "../resumes/version-store.ts";

const css = `
  body { width:min(90%,46rem); overflow-wrap:anywhere }
  main { padding:1.5rem 0 4rem }
  h2 { font:400 1.6rem Georgia,serif; margin:1.4rem 0 .5rem }
  section, details { padding:1rem; background:#fff; border:1px solid #a5b8ac; border-radius:.6rem; margin:1rem 0 }
  section > :first-child { margin-top:0 }
  textarea { display:block; width:100%; padding:.8rem; color:inherit; border:1px solid #49665c; font:inherit; border-radius:.4rem }
  summary { cursor:pointer; font-weight:650 }
  li { margin:.45rem 0 }
  .hint { color:#405f55; font-size:.95rem }
  .words { white-space:pre-wrap; overflow-wrap:anywhere }
  mark { background:#fce7c9; color:#163d34 }
  #feedback:empty { margin:0 }`;

export const root = (job: string) => `/jobs/${job}/letters`;
export const saved = (job: string, id: string) => `${root(job)}/history/${id}`;
const edit = (job: string, version: string, attempt?: string) =>
  `${root(job)}/edit/${version}${attempt ? "?attempt=" + attempt : ""}`;
const script = '<script defer src="/jobs/letter-editor.js"></script>';
const track = (id: string) => `/jobs/applications/${id}`;

function context(item: Opportunity, attempt?: Row) {
  return `<a href="/jobs/discover/${item.id}">${escape(item.listing.title)} · ${escape(item.listing.employer)}</a>
    ${attempt ? ` · <a href="${track(attempt.id)}">Attempt ${attempt.attempt}</a>` : ""}
    <p class="hint">Private demo · Synthetic text only. Nothing is sent to an employer.</p>`;
}

function history(job: string, entries: Entry[]) {
  return `<h2>Letter history</h2>${entries.length ? `<ol reversed>${entries.map(e =>
    `<li><a href="${saved(job, e.id)}">Letter L${e.number} · Résumé V${e.revision}${e.attemptNumber ?
      " · Attempt " + e.attemptNumber : " · Job only"}</a>
      <br>${e.created.slice(0, 16).replace("T", " ")} UTC${e.restored ? " · Restored from L" + e.restored : ""}</li>`
  ).join("")}</ol>` : "<p>No saved letters yet.</p>"}`;
}

export function start(item: Opportunity, versions: VersionInfo[], entries: Entry[], row?: Row) {
  return page("Cover letters", `${context(item, row)}
    <h2>Choose a saved résumé</h2>
    <p>Each résumé and attempt has its own letter history. A job-only letter can be attached later.</p>
    ${versions.length ? `<ul>${versions.map(v => `<li>
      <a href="${edit(item.id, v.id, row?.id)}">Use résumé V${v.revision}</a>${v.tailoredJob ? " · Tailored" : ""}
      </li>`).join("")}</ul>` : '<a href="/resumes/editor">Save a matching résumé version first</a>'}
    ${history(item.id, entries)}`, css);
}

function evidence(s: Sources) {
  return `<section><h2>Template sources</h2>
    <a href="/resumes/editor/versions/${s.version}">Résumé V${s.revision}</a>${s.review ? " · Tailored" : ""}
    ${s.attempt ? ` · <a href="${track(s.attempt.id)}">Attempt ${s.attempt.number}</a> at revision ${s.attempt.revision}` : " · Job only"}
    <p class="hint">Listing ${s.listing.slice(0, 12)} · ${method}. Manual additions are unverified.</p>
    ${s.examples.length ? `<ul>${s.examples.map(({ line, source }) => `<li>Projects, line ${line} · ${
      "profile" in source ? "Profile revision " + source.profile :
        `<a href="/resumes/${source.document}/review">${source.source === "manual" ? "Pasted text" :
          source.source.toUpperCase()} · Line ${source.line}</a>`}
      <br>${escape(source.value)}</li>`).join("")}</ul>` : ""}
    <h3>Questions for you</h3>
    ${s.examples.length < 2 ? "<p>Which other project or coursework can you confirm and include in a new résumé?</p>" : ""}
    <p>What did you contribute, and what result can you verify? Leave unsupported details out.</p></section>`;
}

function field(text: string, readonly: boolean) {
  return `<label for="words">Letter text</label>
    <textarea id="words" name="text" rows="13" maxlength="${limit}" autocomplete="off" spellcheck="false"
      ${readonly ? "readonly" : "required"} aria-describedby="help">
${escape(text)}</textarea>
    <p id="help" class="hint">${readonly ? "" : "Up to 4,000 characters. "}To copy manually, select all the text and use Copy.</p>
    <button hidden type="button" id="copy" class="secondary">Copy letter</button>
    <p id="feedback" role="status" tabindex="-1"></p>${script}`;
}

export function recover(message: string, path: string, text?: string) {
  return page("Check your letter", `<p role="alert" tabindex="-1" autofocus>${message}</p>
    ${text !== undefined ? "<p>Copy your unsaved text before reopening.</p>" + field(text, true) : ""}
    <a href="${path}">Reopen cover letters</a>`, css);
}

const mode = (local: boolean) => local ? "Local template" : "Manual text · Unverified";

export function editor(s: Sources, entries: Entry[], basis: string, generated?: string, latest?: Letter) {
  const text = latest?.text ?? generated ?? "";
  const path = edit(s.job, s.version, s.attempt?.id);
  return page("Edit cover letter", `<a href="${root(s.job)}">All letters for this job</a>
    <h2>${escape(s.title)} · ${escape(s.employer)}</h2>
    <p>${latest ? "Editing L" + latest.number : "Unsaved draft"} · <strong id="mode">${mode(text === generated)}</strong></p>
    <p>No autosave. Leaving loses unsaved edits. Saving stays private and does not attach or send a letter.</p>
    ${generated === undefined ? '<p role="alert">Local template unavailable for these job labels. You can write manually.</p>' : ""}
    <form method="post" action="${path}" id="editor">
      <input type="hidden" name="basis" value="${basis}">
      ${field(text, false)}
      <details id="regenerate" hidden><summary>Regenerate from confirmed sources</summary>
        <p>Review a new local template before replacing your wording. Only a source reference is requested.</p>
        <button type="button" id="confirm">Confirm regeneration</button>
        <div id="preview" hidden>
          <h3 tabindex="-1">Proposed replacement</h3>
          <p class="words"></p>
          <button type="button" id="replace">Replace my wording</button>
          <button type="button" class="secondary" id="keep">Keep my text</button>
        </div>
      </details>
      <noscript>Enable JavaScript to preview a replacement.</noscript>
      <button name="action" value="save">Save new letter version</button>
    </form>
    ${evidence(s)}${history(s.job, entries)}`, css);
}

// Highlight the changed run of complete lines. Common leading and trailing
// paragraphs remain visible for context, including repeated lines.
function compare(before: Letter, after: Letter) {
  if (before.text === after.text) return "<p>Wording unchanged.</p>";
  const a = before.text.split("\n"), b = after.text.split("\n");
  let left = 0, right = 0;
  const n = Math.min(a.length, b.length);
  while (left < n && a[left] === b[left]) left++;
  while (right < n - left && a.at(-1 - right) === b.at(-1 - right)) right++;
  const show = (lines: string[]) => lines.map((line, i) =>
    i < left || i >= lines.length - right ? escape(line) : `<mark>${escape(line)}</mark>`).join("\n");
  return `<h3>Before · L${before.number}</h3><p class="words">${show(a)}</p>
    <h3>After · L${after.number}</h3><p class="words">${show(b)}</p>`;
}

export function detail(letter: Letter, entries: Entry[], previous: Letter | undefined, restoreBasis: string,
  approval?: { row: Row; basis: string; linked?: string }) {
  const s = letter.sources;
  const path = saved(s.job, letter.id);
  const link = approval?.linked;
  return page(`Cover letter L${letter.number}`, `<a href="${root(s.job)}">All letters for this job</a>
    <h2>${escape(s.title)} · ${escape(s.employer)}</h2>
    <p>${mode(letter.mode === method)} · Saved privately${letter.restored ? " · Restored from L" + letter.restored : ""}</p>
    ${field(letter.text, true)}
    ${previous ? `<details><summary>Compare with L${previous.number}</summary>${compare(previous, letter)}</details>` : ""}
    ${restoreBasis ? `<p><a href="${edit(s.job, s.version, letter.attempt)}">Edit latest letter</a></p>
      ${letter.id !== entries[0].id ? `<form method="post" action="${path}">
        <input type="hidden" name="basis" value="${restoreBasis}">
        <button name="action" value="restore">Restore L${letter.number} as a new version</button></form>` : ""}`
      : "<p>This source history is read-only. Check the attempt and current confirmed facts.</p>"}
    <section><h2>Tracker attachment</h2>
      ${approval ? `<a href="${track(approval.row.id)}">Open attempt ${approval.row.attempt}</a>
        ${link === letter.id ? "<p>Attached to this attempt.</p>" :
          `<form method="post" action="${path}">
          ${link ? `<p>This will replace the <a href="${saved(s.job, link)}">current attachment</a>.</p>` : ""}
          <input type="hidden" name="basis" value="${approval.basis}">
          <button name="action" value="approve">Approve L${letter.number} for attempt ${approval.row.attempt}</button></form>`}`
      : `<p>Requires an active attempt with the same job and a compatible résumé.</p>
        <a href="/jobs/applications/job/${s.job}">Check tracker</a>`}
      <p>Approval only links this saved copy. It never sends a letter or changes application status.</p></section>
    ${evidence(s)}${history(s.job, entries)}`, css);
}
