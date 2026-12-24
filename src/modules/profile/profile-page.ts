import { escape, page } from "../../shared/account-pages.ts";
import { choices, completeness, labels, limit, multiline, type Errors, type Field } from "./profile.ts";
import type { Snapshot } from "./profile-store.ts";

const styles = `
  body { width: min(92%, 68rem); }
  main { padding-top: 2rem; }
  .layout { display: grid; grid-template-columns: 17rem 1fr; gap: 2rem; align-items: start; }
  aside { position: sticky; top: 1.5rem; max-height: calc(100svh - 3rem); overflow: auto; padding: .5rem; }
  progress { width: 100%; accent-color: #165544; }
  summary { cursor: pointer; font-weight: 650; }
  fieldset { min-width: 0; margin: 0 0 1.5rem; padding: 1rem 1.3rem 1.5rem; border: 1px solid #cfdbd2; border-radius: .8rem; background: #fffefa; }
  legend { font: 1.6rem Georgia, serif; padding: 0 .4rem; }
  .grid, .actions { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1rem; }
  .grid > * { min-width: 0; }
  label, .actions button { margin: 0; }
  .wide { grid-column: 1 / -1; }
  .hint { display: block; color: #49665c; font-size: .92rem; }
  input:not([type=checkbox]), textarea, select { width: 100%; margin-top: .4rem; border: 1px solid #658175; border-radius: .45rem; color: inherit; background: white; padding: .7rem; font: inherit; }
  textarea { resize: vertical; }
  #college { field-sizing: content; overflow-wrap: anywhere; }
  input[type=checkbox] { width: 1.2rem; height: 1.2rem; vertical-align: middle; accent-color: #165544; }
  .error { display: block; color: #932d12; }
  .actions button:nth-child(2) { background: #deede5; color: #163d34; }
  @media (max-width: 48rem) {
    .layout, .grid, .actions { grid-template-columns: minmax(0, 1fr); }
    aside { position: static; max-height: none; padding: 0; overflow: visible; }
    fieldset { padding: .75rem; }
  }
`;

export function profilePage(snapshot: Snapshot, errors: Errors = {}) {
  const { raw, revision, confirmed } = snapshot;
  const { total, missing } = completeness(raw);
  const invalid = Object.keys(errors) as Field[];
  const summary = invalid.length
    ? `<div role="alert" tabindex="-1" autofocus><strong>Changes weren’t saved.</strong>
       <ul>${invalid.map(key => `<li><a href="#${key}">${labels[key]}</a> — ${errors[key]}</li>`).join("")}</ul></div>`
    : `<p role="status">${revision ? `Revision ${revision} · ${confirmed ? "Confirmed" : "Draft saved"}` : "New profile"}</p>`;

  function control(key: Field, hint = "") {
    const value = raw[key] ?? "";
    const options = choices[key];
    const multi = multiline.includes(key);
    const ids = [hint && key + "-hint", errors[key] && key + "-error"].filter(Boolean).join(" ");
    const attrs = `id="${key}" name="${key}"${ids ? ` aria-describedby="${ids}"` : ""}${errors[key] ? ' aria-invalid="true"' : ""}`;
    let input: string;
    if (options) {
      input = `<select ${attrs}><option value="">Not specified</option>${options.map(option =>
        `<option${value === option ? " selected" : ""}>${option}</option>`).join("")}</select>`;
    } else if (multi || key === "college") {
      input = `<textarea ${attrs} rows="3" maxlength="${limit(key)}">${escape(value)}</textarea>`;
    } else {
      const mode = ["year", "experienceYears"].includes(key) ? "numeric" : ["grade", "scale", "salary"].includes(key) ? "decimal" : "text";
      input = `<input ${attrs} inputmode="${mode}" maxlength="${limit(key)}" value="${escape(value)}">`;
    }
    return `<div${multi || key === "college" ? ' class="wide"' : ""}><label for="${key}">${labels[key]}</label>
      ${input}
      ${hint ? `<span class="hint" id="${key}-hint">${hint}</span>` : ""}
      ${errors[key] ? `<span class="error" id="${key}-error">${errors[key]}</span>` : ""}</div>`;
  }

  return page("Your student profile", `
    <p>Use sample details only. Anyone using this local demo can choose either student.</p>
    <div class="layout">
      <aside aria-label="Profile progress">
        <a href="/account">← Back to account</a>
        ${summary}
        <label for="progress">${total - missing.length} of ${total} core details</label>
        <progress id="progress" max="${total}" value="${total - missing.length}"></progress>
        ${missing.length ? `<details><summary>Missing details (${missing.length})</summary>
          <ul>${missing.map(item => `<li><a href="#${item.field}">${item.label}</a></li>`).join("")}</ul>
          </details>` : "<p>All core details entered.</p>"}
        <p>Save any section now. You can return from your account. Only confirmed details are available for reuse.</p>
        <a href="#save">Go to save options</a>
      </aside>
      <form method="post" action="/profile" autocomplete="off">
        <input type="hidden" name="revision" value="${revision}">
        <fieldset><legend>Education</legend><div class="grid">
          ${control("degree")}${control("branch")}${control("college", "Enter one line. Long names wrap automatically.")}
          ${control("year", "For example, 2027")}
          ${control("gradeType")}${control("grade", "Keep the original value, such as 8.40")}
          ${control("scale", "Maximum grade, such as 10 or 100")}
        </div></fieldset>
        <fieldset><legend>Skills and projects</legend>
          <p>Separate skills with commas. Put each skill at one proficiency level.</p>
          <div class="grid">${control("beginner")}${control("intermediate")}${control("advanced")}
            ${control("projects", "One project per line, including what you built.")}
          </div>
        </fieldset>
        <fieldset><legend>Optional background</legend><div class="grid">
          ${control("demoName", "Choose a fictional name to reuse in the local practice form. Leave blank if unknown.")}
          ${control("experience", "One role per line. Leave blank if unknown.")}
          ${control("experienceYears", "Optional for candidate fit. Use whole years from 0 to 99. Leave blank if unknown.")}
          <label class="wide"><input type="checkbox" name="noExperience" value="yes"${raw.experience === "" ? " checked" : ""}> No work experience yet</label>
          ${control("certificates", "One certificate per line.")}${control("links", "One HTTP or HTTPS address per line.")}
        </div></fieldset>
        <fieldset><legend>Job preferences</legend><div class="grid">
          ${control("roles", "Separate roles with commas.")}${control("cities", "Separate cities with commas.")}
          ${control("mode")}${control("availability", "For example, July 2027")}
        </div></fieldset>
        <fieldset><legend>Optional salary</legend><div class="grid">
          ${control("salary", "Full amount in the selected currency")}${control("currency")}${control("period")}
        </div></fieldset>
        <div id="save" class="actions" tabindex="-1" role="group" aria-label="Save options">
          <button name="intent" value="draft">Save draft</button>
          <button name="intent" value="later">Save and resume later</button>
          <button class="secondary wide" name="intent" value="confirm">Confirm entered details</button>
        </div>
      </form>
    </div>`, styles);
}
