import { escape, page } from "./account-pages.ts";
import { styles } from "./job-page.ts";
import { groups, missing, type DocumentRef, type Preview } from "./preview.ts";
import type { SavedPreview } from "./preview-store.ts";

const css = styles + `
  body { width:min(91%,44rem) }
  h2 { margin-bottom:.4rem }
  input[readonly] { background:#f1f5ee }
  dd { margin:0 0 .7rem }
  .target { border-left:4px solid #165544; padding-left:.85rem }
  button.secondary { background:transparent }
`;

export type Context = {
  job: string; employer: string; basis: string; saved?: SavedPreview; changed: boolean;
};

function heading(data: Preview, context: Context) {
  const { job, employer, saved } = context;
  return `<a href="/jobs/discover/${job}">← Opportunity details</a>
    <p class="target"><strong>Destination · ScholarCamp practice desk</strong><br>
      Fixed local form · Synthetic data only. Nothing was sent. No upload or submission is available.</p>
    <h2>${escape(data.role)} · ${escape(employer)}</h2>
    <p class="hint">Job snapshot ${data.listing.slice(0, 12)}${saved ? " · Private draft " + saved.edit : ""}</p>
    <p class="hint"><strong>Mapping confidence</strong> · Exact matches copy a source field directly.
      Source claims remain unverified. Unknown fields stay blank.</p>`;
}

function cancel({ job, basis, saved }: Context) {
  if (!saved) return `<a href="/jobs/discover/${job}">Cancel without saving</a>`;
  return `<form method="post" action="/jobs/${job}/preview/${saved.id}/cancel">
    <input type="hidden" name="basis" value="${basis}">
    <button class="secondary">Cancel and delete draft</button>
    <p class="hint">Removes this practice draft only. Your résumé and tracker stay unchanged.</p></form>`;
}

function source(data: Preview) {
  return data.profile ? `Confirmed profile revision ${data.profile} · Exact match` : "No confirmed profile";
}

function gaps(data: Preview) {
  const fields = missing(data);
  return fields.length ? `<p><strong>Missing required fields</strong> · ${fields.join(", ")}</p>` : "";
}

export function editPage(data: Preview, context: Context, choices: DocumentRef[]) {
  const { job, basis, saved, changed } = context;
  const path = "/jobs/" + job + "/preview";
  return page("Prepare local preview", `${heading(data, context)}
    ${changed ? '<p role="alert">Your confirmed profile changed. Check the refreshed fields before saving.</p>' : ""}
    <p><a href="/profile">Edit and confirm a synthetic name in your profile</a></p>
    ${gaps(data)}
    <form method="post" action="${path}${saved ? "/" + saved.id + "/edit" : ""}" autocomplete="off">
      <input type="hidden" name="basis" value="${basis}">
      <fieldset><legend>Source fields</legend>
        <label for="name">Name</label>
        <input type="text" id="name" readonly value="${escape(data.name)}" aria-describedby="nameSource">
        <span class="hint" id="nameSource">Required · ${data.name ? source(data) : "Unknown · Confirm a synthetic name first"}</span>
        <label for="role">Role</label>
        <input type="text" id="role" readonly value="${escape(data.role)}" aria-describedby="roleSource">
        <span class="hint" id="roleSource">Required · Exact job title from this snapshot</span>
        <label for="year">Graduation year</label>
        <input type="number" id="year" readonly value="${data.year}" aria-describedby="yearSource">
        <span class="hint" id="yearSource">${data.year ? source(data) : "Unknown · Optional"}</span>
        <label for="city">Current city</label><input type="text" id="city" readonly value="" aria-describedby="citySource">
        <span class="hint" id="citySource">Unknown · A preferred location does not establish residence.</span>
        <p class="hint">Contact details and pay are excluded.</p>
      </fieldset>
      <fieldset><legend>Choose for this draft</legend>
        <label for="version">Synthetic résumé version</label>
        <select id="version" name="version" required aria-describedby="docHelp">
          <option value="">Choose a saved version</option>
          ${choices.map(v => `<option value="${v.id}"${v.id === data.document?.id ? " selected" : ""}>Résumé V${v.revision}</option>`).join("")}
        </select>
        <p id="docHelp" class="hint">Required · Reference only. No file is copied.
          ${choices.length ? "" : '<a href="/resumes/editor">Save a résumé version first</a>'}</p>
        <label for="group">Practice group</label>
        <select id="group" name="group" required aria-describedby="groupHelp">
          <option value="">Choose a group</option>
          ${groups.map(g => `<option${g === data.group ? " selected" : ""}>${g}</option>`).join("")}
        </select>
        <p id="groupHelp" class="hint">Required · Your choice only. This cannot be inferred from your profile.</p>
      </fieldset>
      <p>Incomplete drafts can be saved. All required fields must be present for later review.</p>
      <button formnovalidate>Save draft and preview</button>
    </form>
    ${saved ? `<p><a href="${path}/${saved.id}">Back without saving</a></p>` : ""}
    ${cancel(context)}`, css);
}

export function previewPage(context: Context, saved: SavedPreview) {
  const data = saved.data;
  const doc = data.document;
  const ready = !context.changed && !missing(data).length;
  return page("Local application preview", `${heading(data, context)}
    <p role="status">${ready ? "Eligible for later review" : "Needs attention"} · Nothing was sent.</p>
    ${context.changed ? '<p role="alert">Your profile changed. Edit and save again to use the latest confirmed details.</p>' : ""}
    ${gaps(data)}
    <section class="panel" aria-label="Practice fields"><dl>
      <dt>Name</dt><dd>${data.name ? escape(data.name) + " · " + source(data) : "Unknown"}</dd>
      <dt>Role</dt><dd>${escape(data.role)} · Exact job title from this snapshot</dd>
      <dt>Graduation year</dt><dd>${data.year ? data.year + " · " + source(data) : "Unknown"}</dd>
      <dt>Current city</dt><dd>Unknown · Preferred locations excluded</dd>
      <dt>Practice group</dt><dd>${data.group ? data.group + " · Your selection" : "Unknown"}</dd>
      <dt>Synthetic résumé version</dt><dd>${doc
        ? `<a href="/resumes/editor/versions/${doc.id}">Résumé V${doc.revision}</a> · Your selection · Reference only`
        : "None selected"}</dd>
    </dl></section>
    <a href="/jobs/${context.job}/preview/${saved.id}/edit">Edit draft</a>
    ${cancel(context)}`, css);
}
