import { randomUUID } from "node:crypto";
import { escape, page } from "../../shared/account-pages.ts";
import { digest } from "../jobs/job.ts";
import { assess, checklist, closing, coverage, emptyQuery, fields, filter, initial, kinds, levels, limits,
  path, sourceLink, statuses, tasks, views, type Entry, type Fields, type Profile } from "./scholarship.ts";

const styles = `
  body { width:min(92%,59rem); overflow-wrap:anywhere }
  main { padding:1.6rem 0 }
  h2, legend { font:normal 1.55rem Georgia,serif; margin:.55rem 0 }
  nav,.links { display:flex; flex-wrap:wrap; gap:.65rem 1.1rem }
  nav { margin-bottom:1rem }
  nav a,.links a { padding:.35rem 0; font-weight:650 }
  .grid,.filters { display:grid; grid-template-columns:repeat(2,minmax(0,1fr)); gap:1rem }
  .filters { grid-template-columns:repeat(auto-fit,minmax(min(100%,12rem),1fr)); align-items:end }
  article,fieldset { margin:1rem 0; min-width:0; padding:clamp(.75rem,2vw,1.15rem);
    border:1px solid #a6b8ae; border-radius:.7rem; background:#fffefa }
  .grid article { margin:.25rem 0 }
  article p { margin:.45rem 0 }
  .tag { font-weight:650; color:#8a3e19 }
  .band { padding:.6rem; background:#e6f0ea; border-radius:.4rem }
  .single { max-width:42rem }
  h3 { margin:1.2rem 0 .35rem }
  ul { padding-left:1.25rem } li { margin:.5rem 0 }
  label { margin-top:.85rem }
  input:not([type=checkbox]), textarea { width:100%; font:inherit; color:inherit; padding:.7rem;
    border:1px solid #49665c; border-radius:.5rem }
  input[type=checkbox] { height:1.15rem; width:1.15rem; vertical-align:middle }
  button:disabled { background:#d8e2dc; color:#163d34; cursor:default }
  .error { color:#892b11; font-weight:bold }
  [aria-invalid=true] { border:2px solid #892b11 }
  @media(max-width:42rem) { .grid { grid-template-columns:1fr } }
`;
const nav = `<nav><a href="/account">Dashboard</a><a href="${path}">Active listings</a>
  <a href="${path}?view=saved">Saved history</a><a href="${path}?view=unknown">Unknown deadlines</a>
  <a href="${path}/new">Add manual listing</a></nav>`;
const intro = `<p>Private practice with fictional listings. All sources are unverified. Nothing is sent to a provider.
  Use synthetic text only.</p>`;

function options(values: Record<string, string>, selected: string) {
  return Object.entries(values).map(([key, label]) =>
    `<option value="${escape(key)}"${key === selected ? " selected" : ""}>${escape(label)}</option>`).join("");
}

function select(key: string, title: string, values: Record<string, string>, selected = "") {
  return `<div><label for="${key}">${title}</label><select id="${key}" name="${key}">${options(values, selected)}</select></div>`;
}

export function formBasis(session: string, action: string, id: string, revision: number, request: string) {
  return digest([session, action, id, revision, request]);
}

function hidden(session: string, action: string, id = "", revision = 0) {
  const request = randomUUID();
  const basis = formBasis(session, action, id, revision, request);
  return Object.entries({ action, revision, request, basis }).map(([key, value]) =>
    `<input type="hidden" name="${key}" value="${value}">`).join("");
}

function evidence(profile: Profile, now: number) {
  return `<p>Deadline status as of ${new Date(now).toISOString()} · UTC. The exact closing instant is expired.</p>
    <p>${profile ? `Using confirmed profile revision ${profile.revision}.` : "No confirmed profile yet."}
      <a href="/profile">Review education</a>. Only recognized degree labels and the graduation year are compared.
      These checks cannot establish enrolment or official eligibility.</p>`;
}

function card(entry: Entry, profile: Profile, now: number, detail = false, linked = true) {
  const { listing: l, saved, progress } = entry;
  const { state, at } = closing(l, now);
  const check = assess(l, profile);
  const title = escape(l.title);
  const link = sourceLink(l.source);
  const zone = l.zone === "UTC" || l.zone === "Asia/Kolkata" ? l.zone : l.zone ? "UTC" + l.zone : "Zone unknown";
  return `<article>
    <p class="tag">${l.origin === "fixture" ? "Original synthetic fixture" : "Manual entry"} · Unverified</p>
    <h2>${linked ? `<a href="${path}/${l.id}">${title}</a>` : title}</h2>
    <p>${kinds[l.kind as keyof typeof kinds]} · ${levels[l.level as keyof typeof levels]}</p>
    <p><strong>Award</strong> · ${escape(l.award) || "Unknown"}</p>
    <p class="deadline"><strong>${views[state]}${state === "unknown" ? "" : " deadline"}</strong>
      · ${escape(l.deadline.replace("T", " ")) || "Time unknown"} · ${escape(zone)}
      ${detail && at !== null ? `<br>UTC close · ${new Date(at).toISOString()}` : ""}</p>
    <p class="band">Listed rules · <strong>${check.result}</strong>${check.result === "Met" && state === "active"
      ? " · Profile matches the listed criteria" : ""}</p>
    ${detail ? `<ul>${check.rules.map(r => `<li><strong>${r.label} · ${r.result}</strong><br>
        Rule · ${escape(r.required)}<br>Evidence · ${escape(r.evidence)}</li>`).join("")}</ul>
      <p>Free-text requirements always need manual review. Personal attributes are never inferred.</p>
      <h3>Source details</h3>
      <p>Source timestamp · ${escape(l.sourceAt) || "Unknown"}</p>
      ${l.addedAt ? `<p>Added locally · ${escape(l.addedAt)}</p>` : ""}
      <p>${link ? `<a href="${escape(link)}" target="_blank" rel="external noopener noreferrer"
        referrerpolicy="no-referrer">Open unverified external source in a new tab · ${escape(l.source)}</a>`
        : "Source link · Unknown"}</p>` : ""}
    ${saved ? `<p class="progress">Saved · ${statuses[progress.status]} · ${progress.done.length}/${checklist.length} checks</p>` : ""}
  </article>`;
}

export function catalog(entries: Entry[], query: typeof emptyQuery, profile: Profile, now: number) {
  const shown = filter(entries, query, now);
  const choices = Object.fromEntries(shown.map((e, i) => [e.listing.id,
    `${i + 1}. ${e.listing.title} · ${e.listing.origin} · ${closing(e.listing, now).state}`]));
  return page("Scholarships and fellowships", `${nav}${intro}
    <form action="${path}" method="get" class="filters" aria-label="Search listings">
      <div><label for="q">Search title, award or rule</label>
      <input id="q" name="q" maxlength="80" value="${escape(query.q)}"></div>
      ${select("level", "Education level", { "": "All levels", ...levels }, query.level)}
      ${select("kind", "Listing type", { "": "Both types", ...kinds }, query.kind)}
      ${select("view", "Show", views, query.view)}
      <button>Filter listings</button>
    </form>
    <p class="links"><a href="${path}">Clear filters</a><a href="#compare">Compare two listings</a></p>
    ${evidence(profile, now)}
    <h2 id="results"><span role="status">${views[query.view as keyof typeof views]} · ${shown.length} ${shown.length === 1 ? "listing" : "listings"}</span></h2>
    ${shown.length ? `<div class="grid">${shown.map(e => card(e, profile, now)).join("")}</div>` :
      "<p>No listings in this view. Try clearing filters or checking unknown deadlines.</p>"}
    <form action="${path}/compare" method="get"><fieldset id="compare"><legend>Compare two listings</legend>
      <p>Choose two results from this view. <a href="${path}?view=all#compare">Show all listings to compare across deadlines</a>.</p>
      <div class="grid">${["left", "right"].map((side, i) =>
        select(side, i ? "Second listing" : "First listing", { "": "Choose a listing", ...choices })).join("")}</div>
      <button${shown.length < 2 ? " disabled" : ""}>Compare selected listings</button></fieldset></form>`, styles);
}

export function comparison(pair: Entry[], profile: Profile, now: number) {
  return page("Compare two listings", `${nav}${intro}${evidence(profile, now)}
    <div class="grid">${pair.map(e => card(e, profile, now, true)).join("")}</div>
    <p><a href="${path}#compare">Choose another pair</a></p>`, styles);
}

export function detailPage(entry: Entry, profile: Profile, now: number, session: string) {
  const { listing, saved, revision, progress } = entry;
  const action = saved ? "remove" : "save";
  const url = path + "/" + listing.id;
  return page("Listing and private progress", `${nav}${intro}<div class="single">${evidence(profile, now)}
    ${card(entry, profile, now, true, false)}
    <p role="status">${saved ? "In saved history" : "Outside saved history"} · Revision ${revision}</p>
    ${saved ? `<form method="post" action="${url}" autocomplete="off">
      ${hidden(session, "update", listing.id, revision)}
      <fieldset><legend>Private checklist</legend>
      <p>Choose your own status. Checking items never changes it. No application or reminder is sent.</p>
      ${checklist.map(key => `<label><input type="checkbox" name="${key}" value="yes"${progress.done.includes(key) ? " checked" : ""}>
        ${tasks[key]}</label>`).join("")}
      ${select("status", "My local status", statuses, progress.status)}
      <label for="notes">Private next step · synthetic text only</label>
      <textarea name="notes" id="notes" rows="3" maxlength="300">${escape(progress.notes)}</textarea>
      <button>Save progress</button></fieldset></form>` : ""}
    <form method="post" action="${url}">${hidden(session, action, listing.id, revision)}
      ${saved ? "<p>Removing the bookmark keeps your progress for a later save.</p>" : ""}
      <button${saved ? ' class="secondary"' : ""}>${saved ? "Remove from saved" : "Save listing"}</button></form>
    </div>`, styles);
}

const labels: Fields = {
  title: "Fictional listing title", kind: "Listing type", award: "Award description",
  level: "Required degree level", year: "Graduation year · blank if unknown, any if unrestricted",
  coverage: "Rule completeness", extra: "Other required terms · always need review",
  source: "Source link · optional HTTPS URL", sourceAt: "Source timestamp with offset · optional",
  deadline: "Closing date and time", zone: "Time zone or offset at close",
};
const selects: Partial<Record<keyof Fields, Record<string, string>>> = { kind: kinds, level: levels, coverage };
export function newPage(session: string, values = initial, errors: Partial<Fields> = {}) {
  const first = fields.find(k => errors[k]);
  return page("Add manual listing", `${nav}${intro}
    <p>Use a fictional example. Leave unknown details blank. A link or timestamp never verifies a record.
      Manual listings are fixed after creation.</p>
    <p>Use 2027-08-01T17:00 for a closing time and Asia/Kolkata, UTC or a signed offset such as +05:30 for its zone.
      Without both, the deadline is unknown. For the source timestamp include the offset, for example 2026-04-01T10:00:00+05:30.</p>
    ${first ? '<p role="alert">Correct the marked fields. Nothing was added.</p>' : ""}
    <form class="single" action="${path}/new" method="post" autocomplete="off">
      ${hidden(session, "create")}
      ${fields.map(k => {
        const error = errors[k], choices = selects[k];
        const attrs = `name="${k}" id="${k}"${error ? ` aria-invalid="true" aria-describedby="${k}-error"` : ""}${k === first ? " autofocus" : ""}`;
        return `<label for="${k}">${labels[k]}</label>${choices ? `<select ${attrs}>${options(choices, values[k])}</select>` :
          `<input ${attrs} value="${escape(values[k])}" maxlength="${limits[k]}"${k === "title" ? " required" : ""}>`}
          ${error ? `<p class="error" id="${k}-error">${escape(error)}</p>` : ""}`;
      }).join("")}
      <button>Add unverified listing</button></form>`, styles);
}
