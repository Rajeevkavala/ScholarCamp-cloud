import { randomUUID } from "node:crypto";
import { escape, page } from "../../shared/account-pages.ts";
import { closed, effective, next, statuses, usesResume, type Attempt, type Event,
  type JobSnapshot, type Row, type Step } from "./application.ts";
import { followUp, type Details, type TrackerEntry } from "./attempt-notes.ts";
import { dates, type Filter } from "./tracker.ts";
import type { PracticeEvent } from "../application-practice/practice.ts";
import { styles } from "../jobs/job-page.ts";
import type { VersionInfo } from "../resumes/version-store.ts";
import type { Letter } from "../cover-letters/letter-store.ts";
import { root as letters, saved } from "../cover-letters/letter-page.ts";

export const root = "/jobs/applications";
const css = styles + `
  nav, .actions, .tabs { display: flex; flex-wrap: wrap; align-items: center; gap: .75rem 1rem; }
  nav { margin-bottom: 1.25rem; }
  .tabs { gap: .35rem; background: #e7eee5; border-radius: .6rem; padding: .25rem; width: fit-content; }
  .tabs a { padding: .5rem .9rem; border-radius: .4rem; font-weight: 600; }
  .tabs [aria-current] { color: #fff; background: #165544; text-decoration: none; }
  .hint { margin: .2rem 0; }
  .stage { display: inline-block; font-size: .9rem; font-weight: 650; background: #daeee2; border-radius: 1rem; padding: .2rem .7rem; }
  .closed { background: #ece7df; color: #564535; }
  .board { display: grid; gap: 1rem; grid-template-columns: repeat(auto-fit, minmax(min(100%, 18rem), 1fr)); align-items: start; }
  .group { background: #eaf0e8; border-radius: .7rem; padding: .8rem; }
  .group h2 { display: flex; justify-content: space-between; align-items: center; gap: .5rem; }
  .group article { padding: .9rem; margin: .85rem 0 0; }
  .job { font-weight: 650; }
  .summary { margin: .35rem 0; }
  table { width: 100%; border-collapse: collapse; background: #fffefa; }
  th, td { text-align: left; padding: .8rem; border-bottom: 1px solid #c2d3c8; }
  thead { background: #eaf0e8; }
  tbody th { max-width: 21rem; font-weight: 400; }
  .mobile { display: none; }
  button { width: auto; min-height: 44px; padding: .55rem .9rem; }
  .alternate { background: #e3ede4; color: #163d34; }
  .alternate:hover { background: #d1e2d7; }
  .actions, form button { margin-top: .9rem; }
  .actions button { margin: 0; }
  .panel h3 { margin-bottom: .4rem; }
  .pair { align-items: start; }
  .pair > *, .layout > * { min-width: 0; }
  .apply { background: #edf5ee; border: 1px solid #8eb7a0; }
  .timeline { padding-left: 1.5rem; }
  .timeline li { padding: .7rem 0; border-top: 1px solid #d0ddd2; }
  .timeline p { margin: .25rem 0; }
  .timeline li::marker { font-weight: bold; }
  .filters { margin-block:1rem }
  .filters .pair { grid-template-columns:repeat(2,minmax(0,1fr)) }
  .follow { display:block; margin-top:.45rem; font-weight:600 }
  .late { color:#91280f }
  .filters select { padding:.7rem }
  @media (max-width: 48rem) {
    table, tbody, tr, td, th { display: block; }
    thead { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
    tr { padding: .75rem; border-bottom: 1px solid #c2d3c8; }
    th, td { border: none; padding: .25rem; }
    .mobile { display: inline; }
    button { width: 100%; }
    .layout, .pair, .filters .pair { grid-template-columns: minmax(0,1fr); }
  }
`;

const views = (active = "", suffix = "") => `<nav class="tabs" aria-label="Tracker views">
  <a href="${root}${suffix}"${active === "table" ? ' aria-current="page"' : ""}>Table view</a>
  <a href="${root}${suffix ? suffix + "&amp;" : "?"}view=board"${active === "board" ? ' aria-current="page"' : ""}>Board view</a></nav>`;
const date = (day: string) => `<time datetime="${day}">${day}</time>`;
const resume = (value: Step["resume"]) => value
  ? `<a href="/resumes/editor/versions/${value.id}">V${value.revision}</a>` : "None recorded";
const stage = (status: Step["status"]) =>
  `<span class="stage${closed(status) ? " closed" : ""}">${status}</span>`;
const label = (name: string) => `<span class="mobile">${name} · </span>`;
const trackerNote = "Private tracking only. Nothing is sent to an employer. Status and follow-up dates use UTC.";

function privateLink(path: string, d: Details, today: string) {
  const state = followUp(d, today);
  return `<span class="follow${state === "Overdue" ? " late" : ""}">
    ${d.due ? `Follow-up · ${state} · ${d.due}<br>` : ""}
    ${d.interviewDate ? `Interview · ${d.interviewDate} ${d.interviewTime || "· Time unknown"}
      ${d.offset ? "UTC" + d.offset : "· Offset unknown"}<br>` : ""}
    <a href="${path}">Private details</a></span>`;
}

function filters(view: string, f: Filter, suffix: string, count: number) {
  return `<form class="panel filters" method="post" action="${root}/filter" role="search" autocomplete="off">
    <h2>Filter tracker</h2><input type="hidden" name="view" value="${view}">
    <div class="pair"><div><label for="q">Job or private text</label>
      <input id="q" name="q" maxlength="100" value="${escape(f.q)}" spellcheck="false"></div>
      <div><label for="status">Status</label><select id="status" name="status"><option value="">Any status</option>
        ${statuses.map(s => `<option${f.status === s ? " selected" : ""}>${s}</option>`).join("")}</select></div></div>
    <label for="when">Date to check</label><select id="when" name="when">
      ${Object.entries(dates).map(([key, name]) =>
        `<option value="${key}"${key === f.when ? " selected" : ""}>${name}</option>`).join("")}</select>
    <div class="pair"><div><label for="from">From (inclusive)</label>
      <input id="from" name="from" type="date" value="${f.from}"></div>
      <div><label for="to">Through (inclusive)</label>
      <input id="to" name="to" type="date" value="${f.to}"></div></div>
    <div class="actions"><button>Apply filters</button>
      <a href="${root}${view === "board" ? "?view=board" : ""}">Clear filters</a></div></form>
    <p id="matches">${count} ${count === 1 ? "record" : "records"} · <a href="${root}/export.csv${suffix}">Download filtered CSV</a></p>
    <p class="hint">The download includes private notes and compensation. Keep it private. Formula-like values
      have a leading apostrophe. Import as text to preserve wording and dates.</p>`;
}

export function trackerPage(view: "board" | "table", rows: TrackerEntry[], f: Filter, suffix: string, today: string,
  practice: PracticeEvent[]) {
  const entries = rows.map(({ job, id, attempt, current, details }) => {
    const href = id ? root + "/" + id + suffix : root + "/job/" + job.id;
    const name = id ? `Attempt ${attempt}` : "Bookmark";
    const title = `<a class="job" href="${href}">${escape(job.title)} · ${escape(job.employer)} · ${name}</a>
      <span class="hint">${id ? "Open timeline" : "Start tracking"} · ${escape(job.location || "Location unknown")}</span>
      ${id ? privateLink(root + "/" + id + "/notes" + suffix, details, today) : ""}`;
    return { title, status: current.status, changed: date(current.date),
      applied: current.appliedOn ? date(current.appliedOn) : "Not recorded", version: resume(current.resume) };
  });
  const table = `<table aria-label="Applications" role="table">
    <thead><tr>${["Opportunity", "Status", "Status date", "Applied date", "Résumé"].map(s => `<th scope="col">${s}</th>`).join("")}</tr></thead>
    <tbody>${entries.map(e => `<tr><th scope="row">${e.title}</th><td>${stage(e.status)}</td>
      <td>${label("Status date")}${e.changed}</td><td>${label("Applied date")}${e.applied}</td>
      <td>${label("Résumé")}${e.version}</td></tr>`).join("")}</tbody></table>`;
  const board = `<div class="board">${statuses.map(status => {
    const group = entries.filter(e => e.status === status);
    return `<section class="group" aria-label="${status}"><h2>${status} <span class="stage">${group.length}</span></h2>
      ${group.map(e => `<article>${e.title}<p class="summary">Status date · ${e.changed}<br>
        Applied date · ${e.applied}<br>Résumé · ${e.version}</p></article>`).join("") || '<p class="hint">No entries</p>'}</section>`;
  }).join("")}</div>`;
  return page("Application tracker", `
    <nav aria-label="Application tools"><a href="/account">← Back to account</a><a href="/jobs/discover">Find opportunities</a>
      <a href="/jobs/discover?view=saved">Saved jobs</a></nav>
    <p>${trackerNote} Open an attempt to record a change or review its timeline.</p>
    <p class="hint">Untracked bookmarks appear under Saved. Only Record Applied marks a submission.
      Removing a bookmark leaves tracked history intact.</p>
    ${views(view, suffix)}
    ${filters(view, f, suffix, entries.length)}
    ${!entries.length ? (suffix ? '<p role="status">No matches. Adjust or clear the filters.</p>' :
      '<p role="status">No entries yet. Save a job or open an opportunity and choose Track application.</p>')
      : view === "board" ? board : table}
    ${practice.length ? `<section class="panel" aria-label="Local practice events">
      <h2>Local practice events</h2>
      <p>Synthetic practice only. Nothing was sent. Excluded from application counts, filters and CSV.</p>
      <ul>${practice.map(e => `<li>Confirmed locally · ${escape(e.role)} · Résumé V${e.revision}
        · <a href="/jobs/${e.job}/preview/${e.draft}">Practice receipt ${escape(e.receipt)}</a></li>`).join("")}</ul>
    </section>` : ""}`, css);
}

function metadata(job: JobSnapshot) {
  return `<section class="panel"><h2>Job details</h2>
    <p><a href="/jobs/discover/${job.id}">${escape(job.title)} · ${escape(job.employer)}</a></p>
    <p class="hint">${job.lever ? "Synthetic Lever" : job.feedPost ? "Synthetic Greenhouse" : job.importedAt ? "Manual · Unverified" : "Synthetic example"} · Revision ${job.listing.slice(0, 10)}</p>
    <dl><dt>Location</dt><dd>${escape(job.location || "Unknown")}</dd>
      <dt>Posting ID</dt><dd>${escape(job.postingId || "Unknown")}</dd>
      <dt>Deadline</dt><dd>${escape(job.deadline || "Unknown")}</dd>
      <dt>Source URL</dt><dd dir="auto">${escape(job.originalUrl || "Unknown")}</dd>
      ${job.sourceUrl !== job.originalUrl ? `<dt>Normalized URL</dt><dd dir="auto">${escape(job.sourceUrl)}</dd>` : ""}</dl>
    <p class="hint">Addresses are shown as text only.</p></section>`;
}

const hidden = (revision: number) => `<input type="hidden" name="request" value="${randomUUID()}">
  <input type="hidden" name="revision" value="${revision}">`;
const dateField = (name: string, value: string, today: string, min = "") => `<label>${name}
  <input type="date" name="date" required value="${value}" max="${today}"${min ? ` min="${min}"` : ""}></label>`;

export function startPage(job: JobSnapshot, latest: Row | undefined, today: string) {
  return page("Track application", `${views()}<p>${trackerNote}</p>
    <div class="layout"><form class="panel" method="post" action="${root}/job/${job.id}">
      <h2>${escape(job.title)} · ${escape(job.employer)}</h2>
      ${latest ? `<p><a href="${root}/${latest.id}">Attempt ${latest.attempt}</a> closed as ${latest.current.status}.
        Starting a new attempt keeps its history.</p>` : ""}
      <p>Begin at Saved. You can then prepare a résumé or explicitly record a past submission.
        Choose the start date on or before any later steps.</p>
      ${hidden(latest?.revision ?? 0)}<input type="hidden" name="previous" value="${latest?.id ?? ""}">
      ${dateField("Start date", latest ? today : job.savedAt?.slice(0, 10) ?? today, today)}
      <button name="action" value="${latest ? "retry" : "start"}">${latest ? `Start attempt ${latest.attempt + 1}` : "Track as Saved"}</button>
    </form>${metadata(job)}</div>`, css);
}

function picker(versions: VersionInfo[], selected: Step["resume"], label: string) {
  return `<label>${label}<select name="version"><option value="">None recorded</option>
    ${versions.map(v => `<option value="${v.id}"${selected?.id === v.id ? " selected" : ""}>
      V${v.revision}${v.tailoredJob ? " · Tailored for this job" : ""}</option>`).join("")}</select></label>`;
}

function controls(row: Attempt, versions: VersionInfo[], today: string) {
  const { current, revision, id, job } = row;
  const path = root + "/" + id;
  const allowed = next[current.status];
  if (!allowed.length) return `<p><a href="${root}/job/${job.id}">Start a new attempt</a></p>`;
  const other = allowed.filter(s => !usesResume(s));
  return `${allowed.includes("Preparing") ? `<form class="panel" method="post" action="${path}" aria-label="Preparing">
      <h2>Prepare a résumé</h2><p class="hint">Choose a saved version now or leave it open. No application date is recorded.</p>
      ${hidden(revision)}${dateField("Preparation date", today, today, current.date)}${picker(versions, null, "Prepared résumé")}
      <button name="action" value="Preparing">Start preparing</button></form>` : ""}
    ${allowed.includes("Applied") ? `<form class="panel apply" method="post" action="${path}" aria-label="Applied">
      <h2>Already applied?</h2><p>Record a submission you made elsewhere. Check the date and the exact résumé you used.</p>
      ${hidden(revision)}${dateField("Applied date", today, today, current.date)}${picker(versions, current.resume, "Submitted résumé")}
      <button name="action" value="record-applied">Record Applied</button></form>` : ""}
    <form class="panel" method="post" action="${path}" aria-label="Update status">
      <h2>Update status</h2>${hidden(revision)}${dateField("Status date", today, today, current.date)}
      <div class="actions">${other.map(s => `<button name="action" value="${s}"${closed(s) ? ' class="alternate"' : ""}>
        Record ${s}</button>`).join("")}</div>
      <p class="hint">Offer, Rejected and Withdrawn close the attempt.</p></form>`;
}

const reason = (purpose: string) =>
  `<label>Reason for ${purpose}<input name="reason" required maxlength="240" autocomplete="off"></label>`;

function timeline(row: Attempt, latest: boolean, versions: VersionInfo[], today: string) {
  const active = effective(row.events);
  const path = root + "/" + row.id;
  const last = active.at(-1)!;
  function entry(event: Event) {
    const { step, kind, revision, target } = event;
    const current = active.includes(event);
    const label = kind === "undo" ? `Reversed entry ${target} · Back to`
      : kind === "correct" ? `Correction to entry ${target} ·` : kind === "retry" ? "New attempt ·" : "";
    return `<li><strong>${label} ${step.status}</strong> · ${date(step.date)}
      ${usesResume(step.status) ? `<p>Résumé · ${resume(step.resume)}</p>` : ""}
      ${event.reason ? `<p>Reason · ${escape(event.reason)}</p>` : ""}
      <p class="hint">Logged ${event.at.slice(0, 19).replace("T", " ")} UTC${!current && kind !== "undo" ? " · Superseded" : ""}</p>
      ${current && latest ? `<details><summary>Correct entry ${revision} · ${step.status}</summary>
        <form method="post" action="${path}">${hidden(row.revision)}<input type="hidden" name="target" value="${revision}">
          ${dateField(`Corrected date for entry ${revision}`, step.date, today)}
          ${usesResume(step.status) ? picker(versions, step.resume, `Résumé for entry ${revision}`) : ""}
          ${reason(`correcting entry ${revision}`)}
          <button name="action" value="correct">Save correction to entry ${revision}</button></form></details>` : ""}</li>`;
  }
  return `<section class="panel" aria-labelledby="timeline"><h2 id="timeline">Timeline</h2>
    <p class="hint">Shown in recording order. Corrections keep the original entries.</p>
    <ol class="timeline">${row.events.map(entry).join("")}</ol>
    ${latest && active.length > 1 ? `<details><summary>Reverse latest status</summary>
      <form method="post" action="${path}">${hidden(row.revision)}<input type="hidden" name="target" value="${last.revision}">
        <p>Correct an incorrectly recorded status by returning to ${active.at(-2)!.step.status}.
          ${last.step.status === "Applied" ? "This clears the applied date and keeps the original in history." : ""}</p>
        ${reason(`reversing ${last.step.status}`)}<button name="action" value="undo">Reverse ${last.step.status}</button></form></details>` : ""}</section>`;
}

export function attemptPage(row: Attempt, related: Row[], versions: VersionInfo[], today: string,
  details: Details, suffix: string, letter?: Letter) {
  const { job, current } = row;
  const latest = related[0].id === row.id;
  return page(`Application · Attempt ${row.attempt}`, `${views("", suffix)}
    <p>${trackerNote}</p>
    <section class="panel" aria-label="Current status"><h2>${escape(job.title)} · ${escape(job.employer)}</h2>
      <p aria-live="polite" aria-atomic="true">${stage(current.status)} · ${date(current.date)} · ${closed(current.status) ? "Closed" : "Active"}</p>
      <p>Applied date · ${current.appliedOn ? date(current.appliedOn) : "Not recorded"}<br>
        Résumé · ${resume(current.resume)}</p>
      ${letter ? `<p><a href="${saved(job.id, letter.id)}">Attached letter L${letter.number} · Résumé V${letter.revision}</a>
        ${current.resume && current.resume.id !== letter.version ? " · Different résumé from the current selection" : ""}</p>` : ""}
      ${closed(current.status) ? "" : `<a href="${letters(job.id)}?attempt=${row.id}">Cover letters for this attempt</a>`}
      ${privateLink(root + "/" + row.id + "/notes" + suffix, details, today)}</section>
    ${related.length > 1 ? `<nav aria-label="Attempts">${related.map(a => `<a href="${root}/${a.id}"${a.id === row.id ? ' aria-current="page"' : ""}>
      Attempt ${a.attempt} · ${a.current.status}</a>`).join("")}</nav>` : ""}
    <div class="layout"><div>
      ${latest ? controls(row, versions, today) : "<p>A later attempt exists. This history is read-only.</p>"}
      ${timeline(row, latest, versions, today)}
    </div>${metadata(job)}</div>`, css);
}
