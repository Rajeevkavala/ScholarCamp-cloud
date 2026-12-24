import { escape, page } from "../../shared/account-pages.ts";
import { compare, original, textLimit, type Draft, type Part, type problems } from "./draft.ts";
import type { Version, VersionInfo } from "./version-store.ts";

const root = "/resumes/editor";
const styles = `
  body { width: min(92%, 72rem); overflow-wrap: anywhere; }
  main { padding: 2rem 0; }
  h2, legend { font: 1.5rem Georgia, serif; margin: 0 0 .8rem; }
  nav, .tools, .choices, .save, .caption { display: flex; flex-wrap: wrap; align-items: center; gap: .7rem 1rem; }
  .save, .caption { justify-content: space-between; }
  .save { padding: .75rem 1rem; background: #e6f1e9; border-radius: .7rem; }
  .save p { margin: 0; }
  .save button { padding: .55rem 1rem; }
  .caption span { font-size: .88rem; font-variant-numeric: tabular-nums; }
  nav { margin-bottom: 1.5rem; }
  .layout, .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.5rem; align-items: start; }
  fieldset, .sheet, .change { min-width: 0; border: 1px solid #ccd7cd; border-radius: .8rem; padding: 1rem; background: #fffefa; margin: 0 0 1.4rem; }
  fieldset:focus-within { border-color: #165544; }
  legend { padding: 0 .4rem; margin: 0; }
  label { margin: 0; }
  textarea { width: 100%; border: 1px solid #6c8278; border-radius: .45rem; font: inherit; padding: .75rem; resize: vertical; margin: .4rem 0; }
  [aria-invalid=true] { border: 2px solid #9a421c; }
  input[type=checkbox] { accent-color: #165544; width: 1.1rem; height: 1.1rem; vertical-align: middle; }
  button { margin: 0; width: auto; }
  .tools button { color: #165544; background: #e6f1e9; min-height: 44px; padding: .5rem .8rem; }
  .tools label { margin-right: auto; }
  .tools button:disabled { background: #f3f4f2; color: #53625b; border: 1px dashed #75867e; cursor: default; }
  .hint, summary { color: #456256; font-size: .94rem; }
  summary { cursor: pointer; font-weight: 650; }
  details { margin-top: .6rem; }
  .sheet { background: white; padding: clamp(1rem, 4vw, 2.5rem); border-radius: .25rem; box-shadow: 0 .5rem 2rem #163d340b; }
  .sheet h3 { margin: 0; padding-bottom: .25rem; border-bottom: 1px solid #92ad9e; font-size: .9rem; text-transform: uppercase; letter-spacing: .1em; }
  .sheet p, .copy { color: #243f36; white-space: pre-wrap; margin: .5rem 0 1.4rem; }
  aside { position: sticky; top: 1rem; max-height: calc(100svh - 2rem); padding: .4rem; overflow-y: auto; }
  #history { margin-top: 2rem; border-top: 1px solid #ccd7cd; padding-top: 1.5rem; }
  li { margin-bottom: .7rem; }
  .choices { align-items: end; }
  .choices select { margin-top: .25rem; }
  [role=alert] { margin: 1.4rem 0; }
  @media (max-width: 48rem) {
    .layout, .pair { grid-template-columns: minmax(0, 1fr); }
    aside { position: static; max-height: none; }
    fieldset { padding: .8rem; }
    .tools { gap: .5rem; }
    .tools label { width: 100%; }
  }
`;

export function sourceLabel(e: Part["evidence"][number]) {
  return "profile" in e ? `Profile revision ${e.profile}`
    : `<a href="/resumes/${e.document}/review">${e.source === "manual" ? "Pasted text" : e.source.toUpperCase()} · Line ${e.line}</a>`;
}

function sources(part: Part) {
  if (!part.evidence.length) return '<p class="hint">No confirmed source. Any text here is your own wording.</p>';
  return `<details><summary>Confirmed sources (${part.evidence.length})</summary><ul>
    ${part.evidence.map(e => `<li>${sourceLabel(e)}
      — <bdi>${escape(e.value)}</bdi></li>`).join("")}</ul></details>`;
}

export function sheet(draft: Draft) {
  const visible = draft.filter(part => !part.hidden && part.text.trim());
  return `<div class="sheet">${visible.length ? visible.map(part => `<section>
    <h3>${part.name}</h3><p dir="auto">${escape(part.text)}</p></section>`).join("")
    : "<p>Enter text in a visible section to see it here.</p>"}</div>`;
}

function history(rows: VersionInfo[]) {
  const options = (selected: number) => rows.map((row, i) =>
    `<option value="${row.id}"${i === selected ? " selected" : ""}>V${row.revision}</option>`).join("");
  return `<section id="history" tabindex="-1"><h2>Version history</h2>
    ${rows.length >= 2 ? `<form class="choices" method="get" action="${root}/compare">
      <label>From version<select name="from">${options(1)}</select></label>
      <label>To version<select name="to">${options(0)}</select></label>
      <button>Compare versions</button></form>` : "<p>Save two versions to compare them.</p>"}
    <ol>${rows.map(row => `<li><a href="${root}/versions/${row.id}">Open V${row.revision}</a>
      ${row === rows[0] ? " · Latest" : ""}${row.tailoredFrom ? ` · Tailored from V${row.tailoredFrom}`
        : row.base ? ` · Based on V${row.revision - 1}` : ""}
      ${row.restored ? ` · Restored from V${rows.find(r => r.id === row.restored)!.revision}` : ""}
      · <time datetime="${row.created}">${row.created.slice(0, 16).replace("T", " ")} UTC</time></li>`).join("")}</ol></section>`;
}

export function editorPage(draft: Draft, rows: VersionInfo[], source: string, errors: ReturnType<typeof problems> = [],
  conflict = false) {
  const head = rows[0];
  const status = source ? "Draft from confirmed facts" : `Editing from V${head.revision}`;
  return page("Résumé editor", `
    <nav><a href="/resumes">← Your résumés</a><a href="#history">Version history</a>
      <a href="#preview">Jump to preview</a>
      ${head ? `<a href="${root}?start=confirmed">Start from current confirmed facts</a>` : ""}</nav>
    ${conflict ? `<div role="alert" tabindex="-1" autofocus><strong>This draft wasn’t saved.</strong>
      A newer version or confirmation is available. Copy your edits before reopening.
      <a href="${root}" target="_blank" rel="noopener">Open latest in a new tab</a></div>`
      : `<div class="save"><p role="status">${status}</p>
        <button form="editor">Save V${(head?.revision ?? 0) + 1}</button></div>`}
    <p class="hint">Use synthetic text only. Empty or hidden sections stay out of the preview.
      Your edits never change your sources. Save before leaving or starting again.</p>
    ${errors.length ? `<div role="alert" tabindex="-1" autofocus><strong>Check these sections before saving.</strong>
      <ul>${errors.map((e, i) => `<li><a id="error-${i}" href="#${e.name}">${e.name} · ${e.message}</a></li>`).join("")}</ul></div>` : ""}
    <div class="layout">
      <form id="editor" tabindex="-1" aria-label="Résumé wording" action="${root}" method="post" autocomplete="off" spellcheck="false">
        ${conflict ? "" : `<input type="hidden" name="base" value="${head?.id ?? ""}">
        <input type="hidden" name="source" value="${source}">`}
        <input type="hidden" name="order" value="${draft.map(p => p.name).join(",")}">
        <div role="status" id="movement"></div>
        <div id="sections">${draft.map(({ name, text, hidden }, i) => `<fieldset data-name="${name}">
          <legend>${name}</legend>
          <div class="caption"><label for="${name}">${name} wording</label>
            <span class="hint" id="count-${name}">${text.length} / ${textLimit}</span></div>
          ${name === "Links" ? '<span class="hint">Use one HTTP or HTTPS address per line.</span>' : ""}
          <textarea name="${name}" id="${name}" rows="4" maxlength="${textLimit}" dir="auto"
            aria-describedby="count-${name}${errors.map((e, index) => e.name === name ? ` error-${index}` : "").join("")}"
            ${errors.some(e => e.name === name) ? 'aria-invalid="true"' : ""}>
${escape(text)}</textarea>
          <div class="tools">
            <label><input type="checkbox" name="hide${name}" value="yes"${hidden ? " checked" : ""}> Hide ${name}</label>
            <button type="button" data-step="-1" aria-label="Move ${name} up"${!i ? " disabled" : ""}>↑ Up</button>
            <button type="button" data-step="1" aria-label="Move ${name} down"${i === draft.length - 1 ? " disabled" : ""}>↓ Down</button>
          </div>
          ${conflict ? "" : sources(draft[i])}
        </fieldset>`).join("")}</div>
        ${conflict ? "" : '<button>Save new version</button>'}
      </form>
      <aside id="preview" tabindex="-1" aria-label="Live preview"><h2>Live preview</h2>
        ${sheet(draft)}<a href="#editor">Back to wording</a></aside>
    </div>${history(rows)}
    <script>${previewScript}</script>`, styles);
}

const previewScript = `
  const editor = document.querySelector("#editor");
  const list = editor.querySelector("#sections");
  const paper = document.querySelector(".sheet");
  function render() {
    const parts = Array.from(list.children);
    editor.elements.order.value = parts.map(part => part.dataset.name).join(",");
    paper.replaceChildren();
    for (const [index, part] of parts.entries()) {
      const buttons = part.querySelectorAll("button");
      buttons[0].disabled = index === 0;
      buttons[1].disabled = index === parts.length - 1;
      const input = part.querySelector("textarea");
      const text = input.value;
      part.querySelector(".caption span").textContent = text.length + " / " + input.maxLength;
      if (!text.trim() || part.querySelector("input").checked) continue;
      const section = document.createElement("section");
      const title = document.createElement("h3");
      const copy = document.createElement("p");
      title.textContent = part.dataset.name;
      copy.dir = "auto";
      copy.textContent = text;
      section.append(title, copy);
      paper.append(section);
    }
    if (!paper.childElementCount) paper.textContent = "Enter text in a visible section to see it here.";
  }
  list.addEventListener("input", render);
  list.addEventListener("click", event => {
    const button = event.target.closest("button[data-step]");
    if (!button) return;
    const part = button.closest("fieldset");
    if (button.dataset.step === "-1") list.insertBefore(part, part.previousElementSibling);
    else list.insertBefore(part.nextElementSibling, part);
    render();
    (button.disabled ? part.querySelector("button:enabled") : button).focus();
    const position = Array.from(list.children).indexOf(part) + 1;
    document.querySelector("#movement").textContent = part.dataset.name + " moved to position " + position + ".";
  });
  window.addEventListener("pageshow", render);
`;

function detail(part: Part, linkLines = false) {
  const copy = linkLines ? part.text.split("\n").map((line, i) =>
    `<span id="source-${part.name}-${i + 1}" tabindex="-1">${escape(line)}</span>`).join("\n") : escape(part.text);
  return `<p>${part.hidden ? "Hidden" : part.text.trim() ? "Visible" : "Empty"}</p>
    <p class="copy" dir="auto">${copy}</p>
    ${part.text !== original(part) ? '<p class="hint">Student wording differs from the confirmed sources.</p>' : ""}
    ${sources(part)}`;
}

function variantDetails(version: Version) {
  const variant = version.tailoring;
  if (!variant) return "";
  const { source, sourceRevision, job, listing, review, reviewRevision, rubric, changes, claims } = variant;
  const path = `/jobs/${job}/coverage/${review}?version=${source}&amp;compare=${version.id}`;
  return `<section class="change"><h2>Tailored for ${escape(variant.title)} · ${escape(variant.employer)}</h2>
    <p><a href="${root}/versions/${source}">Source V${sourceRevision}</a> ·
      <a href="/jobs/discover/${job}">Job revision ${listing.slice(0, 10)}</a>
      · Review R${reviewRevision} · ${variant.method}</p>
    <nav><a href="${path}">Compare keyword coverage · ${rubric}</a>
      <a href="${root}/compare?from=${source}&amp;to=${version.id}">Compare with source V${sourceRevision}</a></nav>
    <h3>Accepted changes</h3><ul>${changes.map(c =>
      `<li><strong>${escape(c.label)}</strong> · ${escape(c.reason)}</li>`).join("")}</ul>
    <details><summary>Claim sources (${claims.length})</summary><ul>${claims.map(c => {
      const part = version.draft.find(p => p.name === c.section)!;
      const ref = part.evidence[c.evidence];
      return `<li>${c.section}${part.hidden ? " (hidden)" : ""}, line ${c.line} ·
        <a href="${root}/versions/${source}#source-${c.section}-${c.sourceLine}"
          aria-label="V${sourceRevision}, line ${c.sourceLine} · ${c.section}">V${sourceRevision}, line ${c.sourceLine}</a>
        · ${sourceLabel(ref)} · <bdi>${escape(ref.value)}</bdi></li>`;
    }).join("")}</ul></details></section>`;
}

export function versionPage(version: Version, head: VersionInfo) {
  return page(`Résumé V${version.revision}`, `<nav><a href="${root}">← Editor</a>
    <a href="${root}#history">Version history</a>
    <a href="${root}/versions/${version.id}/export">Export V${version.revision} on A4</a></nav>
    ${version.id === head.id ? "<p>This is your latest version.</p>" : `
      <form method="post" action="${root}/versions/${version.id}/restore">
        <input type="hidden" name="base" value="${head.id}">
        <p>Restoring copies wording, order, visibility and sources into a new version. All earlier versions stay available.</p>
        <button>Restore V${version.revision} as V${head.revision + 1}</button>
      </form>`}
    ${variantDetails(version)}
    <h2>Saved preview</h2>${sheet(version.draft)}
    <h2>All saved sections and sources</h2>
    ${version.draft.map(p => `<details><summary>${p.name}${p.hidden ? " · Hidden" : ""}</summary>${detail(p, true)}</details>`).join("")}`, styles);
}

export function comparisonPage(a: Version, b: Version) {
  const differences = compare(a.draft, b.draft);
  return page(`Compare V${a.revision} and V${b.revision}`, `<nav><a href="${root}#history">← Version history</a></nav>
    <p role="status">${differences.length === 0 ? "No section changes."
      : `Changed sections · ${differences.map(d => d.name).join(", ")}`}</p>
    ${differences.map(d => `<section class="change"><h2>${d.name}</h2><p>${d.changes.join(" · ")}</p>
      <div class="pair">${[a, b].map((version, i) => `<div>
        <a href="${root}/versions/${version.id}">Open V${version.revision}</a>
        ${detail(i ? d.after : d.before)}</div>`).join("")}</div></section>`).join("")}`, styles);
}
