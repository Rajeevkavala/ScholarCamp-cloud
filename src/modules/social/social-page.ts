import { randomUUID } from "node:crypto";
import { digest } from "../jobs/job.ts";
import { escape, page } from "../../shared/account-pages.ts";
import { audit, combine, fields, labels, limits, other, targets,
  type Addition, type Content, type Role } from "./social.ts";
import type { SocialStore, Version } from "./social-store.ts";

const css = `
  body { width:min(91%, 52rem); overflow-wrap:anywhere }
  main { padding:1.75rem 0 }
  h2 { font: normal 1.6rem Georgia,serif; margin:.5rem 0 }
  h3, p { margin:.45rem 0 }
  nav, .actions { display:flex; gap:.75rem; flex-wrap:wrap; align-items:center }
  .actions button { flex:1 1 14rem; margin:0 }
  section, fieldset, .panel { min-width:0; border:1px solid #b5c5bf; background:#fffefa;
    border-radius:.75rem; padding:clamp(.8rem,3vw,1.4rem); margin:1.2rem 0 }
  textarea { display:block; width:100%; padding:.6rem; font:inherit; color:inherit; background:white;
    border-radius:.4rem; resize:vertical; border:1px solid #49665c }
  .tag { color:#8a3e19; font-weight:650 }
  ul, ol { padding-left:1.35rem }
  li { margin:.55rem 0 }
  .change { padding:.75rem 0; border-top:1px solid #cfd8cb }
  .change button { margin:.4rem 0 }
  button.secondary { border:1px solid #49665c }
  #feedback { min-height:1.6em }
  [hidden] { display:none }
`;
const path = (role: Role) => "/social/" + role;
type History = ReturnType<SocialStore["history"]>;

function history(role: Role, entries: History) {
  return `<section aria-label="Version history"><h2>${targets[role].label} history</h2>
    ${entries.length ? `<ol reversed>${entries.map(v => `<li>
      <a href="${path(role)}/${v.id}">Open V${v.revision}</a>${v.restored ? " · Restored from V" + v.restored : ""}
      </li>`).join("")}</ol>` : "<p>No versions saved for this role.</p>"}
    <a href="${path(other(role))}">Open ${targets[other(role)].label} workspace</a> · Loads its saved text</section>`;
}

function report(role: Role, content: Content) {
  const text = combine(content);
  const result = audit(role, text);
  const target = targets[role];
  return `<section aria-label="Audit"><h2>${target.label} audit</h2>
    <p>${content.method} · Local writing guide only. No recruiter ranking or hiring prediction.</p>
    <p><strong>${result.present} of 5 sections present</strong> · Missing means unknown. There is no penalty.</p>
    <p id="keywords">${result.readable ? `${result.terms.length - result.missingTerms.length} of ${result.terms.length} target terms mentioned`
      : "Keyword relevance unknown · Add some text to review."}</p>
    <ul>${result.terms.map(t => `<li>${t.term} · ${t.sections.length ? t.sections.map(f => labels[f]).join(", ")
      : result.readable ? "No mention" : "Unknown"}</li>`).join("")}</ul>
    <p id="examples">Project evidence · ${text.projects.trim() ? result.examples +
      (result.examples === 1 ? " line" : " lines") + " with an action and target term"
      : "Unknown · No project text"}</p>
    <details><summary>How this works</summary>
      <p>Each nonblank section counts once. Each distinct term counts once across the reviewed preview.
        We match whole terms without case, include Structured Query Language for SQL and ignore HTTP(S) links.
        Even a negative mention can match. Mentions never verify skills.</p>
      <p>We check for a common action verb such as built, analysed or tested and a target term on the same project line.
        About needs a target term and eight words. Other sections are checked for a target term.
        Review the wording yourself. These rules can miss valid examples.</p></details>
    <h3>Recommended order</h3>
    <ol>${result.gaps.map(g => `<li><strong>${labels[g.field]} · ${g.state}</strong><br>
      ${g.reason} ${g.next}</li>`).join("")}
      ${result.readable && result.missingTerms.length ? `<li><strong>Check remaining terms</strong><br>
        ${result.missingTerms.join(", ")} did not appear. Readers may look for them.
        Add a term only if you can support it with a specific example.</li>` : ""}
    </ol>${!result.gaps.length && !result.missingTerms.length ? "<p>No gaps flagged. Check accuracy before copying.</p>" : ""}
    </section>`;
}

function output(content: Content) {
  const text = combine(content);
  const copy = fields.filter(f => text[f].trim()).map(f => labels[f] + "\n" + text[f]).join("\n\n");
  return `<section aria-label="Reviewed preview"><h2>Reviewed preview</h2>
    <p>Manual text is unverified. Confirmed additions are appended only to the indicated sections.</p>
    <ul>${content.accepted.map(a => `<li>${labels[a.field]} · Added ${escape(a.value)}<br>
      ${escape(a.source)}</li>`).join("")}</ul>
    ${content.accepted.length ? "" : "<p>No confirmed additions selected.</p>"}
    <label for="words">Profile text to copy</label>
    <textarea readonly id="words" rows="10">
${escape(copy)}</textarea>
    ${copy ? '<button id="copy" type="button" hidden>Copy reviewed text</button>' : ""}
    <p id="feedback" role="status">You can also select the preview and copy manually.</p>
    <script defer src="/social/copy.js"></script></section>`;
}

function start(role: Role) {
  return `<nav><a href="/account">← Back to account</a><a href="/profile">Student profile</a></nav>
    <p>Private practice · Fictional text only. No login to a social network, fetching, publishing or messaging.</p>
    <p class="tag">Target · ${targets[role].label}</p>`;
}

export function editor(session: string, role: Role, content: Content, options: Addition[], entries: History,
  message = "", error = false) {
  const { manual, accepted } = content;
  const next = other(role);
  return page("Social profile audit", `${start(role)}
    ${message ? `<p role="${error ? "alert" : "status"}" tabindex="-1" autofocus>${escape(message)}</p>` : ""}
    <form id="editor" method="post" action="${path(role)}" autocomplete="off">
      <input type="hidden" name="base" value="${entries[0]?.id ?? ""}">
      <input type="hidden" name="profile" value="${content.profile}">
      <input type="hidden" name="basis" value="${digest([session, role, content.method, content.profile, entries[0]?.id ?? ""])}">
      <input type="hidden" name="request" value="${randomUUID()}">
      <input type="hidden" name="selected" value="${accepted.map(a => a.id).join(",")}">
      <fieldset><legend>Your pasted or edited text</legend>
        <p>Leave unknown sections blank. Only saving creates a version. Review again after editing.</p>
        ${fields.map(f => `<label for="${f}">${labels[f]}</label>
          <textarea spellcheck="false" id="${f}" name="${f}" rows="${f === "headline" ? 2 : 4}" maxlength="${limits[f]}">
${escape(manual[f])}</textarea>`).join("")}
      </fieldset>
      <div class="actions"><button name="action" value="review">Review draft</button>
        <button class="secondary" name="action" value="switch" formaction="${path(next)}">Review for ${targets[next].label}</button></div>
      <p>Switching targets carries your manual text, clears selections and keeps each saved history separate.</p>
      ${report(role, content)}
      <section aria-label="Suggestions"><h2>Optional additions</h2>
        <p>Local template · Only matching confirmed skills, up to four. We keep your proficiency.
          Check for duplicate or conflicting wording. Undo removes only the addition.</p>
        ${options.length ? options.map(a => {
          const used = accepted.some(s => s.id === a.id);
          return `<div class="change"><p>${escape(a.source)}</p>
            <p>${used ? "Added" : "Append"} to ${labels[a.field]} · ${escape(a.value)}</p>
            <button name="action" value="${used ? "undo" : "accept"}:${a.id}"${used ? ' class="secondary"' : ""}>
              ${used ? "Undo" : "Accept"} · ${labels[a.field]} · ${escape(a.value)}</button></div>`;
        }).join("") : "<p>No supported additions. Confirm a matching skill in your student profile first.</p>"}
      </section>
      ${output(content)}
      <button name="action" value="save">Save new ${targets[role].label} version</button>
    </form>${history(role, entries)}`, css);
}

export function savedPage(session: string, role: Role, version: Version, entries: History) {
  return page(`${targets[role].label} · V${version.revision}`, `${start(role)}
    <p>Saved snapshot${version.restored ? " · Restored from V" + version.restored : ""}.
      Sources refer to the saved revision. Restoring preserves the exact historical wording.</p>
    <a href="${path(role)}">Edit latest ${targets[role].label} draft</a>
    ${output(version)}
    <details><summary>Original manual text for this version</summary>
      ${fields.map(f => `<h3>${labels[f]}</h3><p style="white-space:pre-wrap">${escape(version.manual[f])}</p>`).join("")}
    </details>
    ${version.id !== entries[0]?.id ? `<form method="post" action="${path(role)}/${version.id}">
      <input type="hidden" name="base" value="${entries[0].id}">
      <input type="hidden" name="basis" value="${digest([session, role, version.id, entries[0].id])}">
      <input type="hidden" name="request" value="${randomUUID()}">
      <button name="action" value="restore">Restore V${version.revision} as a new version</button></form>` : ""}
    ${report(role, version)}${history(role, entries)}`, css);
}
