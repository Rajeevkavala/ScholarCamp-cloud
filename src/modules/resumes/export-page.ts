import { escape, page } from "../../shared/account-pages.ts";
import type { Part } from "./draft.ts";
import type { Version } from "./version-store.ts";

type Appearance = "simple" | "compact";

const styles = `
  body { width: min(92%, 210mm); }
  main { padding: 2rem 0; }
  h1 { font-size: clamp(2rem, 6vw, 2.7rem); }
  .actions, .styles { display: flex; align-items: center; flex-wrap: wrap; }
  .actions { justify-content: space-between; gap: 1rem; margin: 1.25rem 0 .75rem; }
  .styles { border: 1px solid #658175; border-radius: .55rem; padding: .2rem; }
  .styles a { padding: .4rem .8rem; border-radius: .35rem; }
  .styles [aria-current] { background: #deede5; font-weight: 650; text-decoration: none; }
  button { margin: 0; width: auto; }
  .hint { font-size: .94rem; color: #456256; margin: .75rem 0 1.5rem; }
  article {
    background: white; color: #1c2826; font: 11pt/1.45 Arial, sans-serif;
    overflow-wrap: anywhere; hyphens: none; font-variant-ligatures: none;
  }
  section + section { margin-top: 1.4em; }
  h2 {
    font: bold 15pt/1.25 Georgia, serif; color: #124f43; margin: 0 0 .48em;
    border-bottom: 1px solid #6a9289; padding-bottom: .22em; break-after: avoid;
  }
  .lead, .short { break-inside: avoid; }
  article p { margin: 0; white-space: pre-wrap; tab-size: 4; orphans: 2; widows: 2; }
  .entry + .entry { margin-top: 1em; }
  .entry > p:not(:first-child) { margin-top: .26em; }
  .title { font-weight: bold; break-after: avoid; }
  .bullet { padding-inline-start: 1em; text-indent: -1em; }
  article a { color: #124f43; text-underline-offset: .15em; }
  .compact { font-size: 10.25pt; line-height: 1.3; }
  .compact section + section { margin-top: .95em; }
  .compact h2 { font-size: 12.5pt; margin-bottom: .3em; padding-bottom: .15em; }
  .compact .entry > p:not(:first-child) { margin-top: .12em; }
  @media screen {
    article { padding: 16mm 17mm; box-shadow: 0 .4rem 2rem #14382f18; outline: 1px solid #ccd7cd; }
  }
  @media screen and (max-width: 40rem) {
    article { padding: 1.25rem; }
    button { width: 100%; }
  }
  @page { size: A4 portrait; margin: 16mm 17mm; }
  @media print {
    body { width: auto; margin: 0; background: white; }
    main { padding: 0; }
    header, main > :not(article) { display: none !important; }
  }
`;

const bullet = /^[•*-]\s/u;

function lineMarkup(value: string, title = false) {
  const url = URL.parse(value.trim());
  const text = escape(value);
  const content = url && ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
    ? `<a href="${escape(url.href)}" rel="noreferrer noopener">${text}</a>` : text;
  return `<p dir="auto" class="${bullet.test(value) ? "bullet" : title ? "title" : ""}">${content}</p>`;
}

function section(part: Part) {
  if (part.hidden || !part.text.trim()) return "";
  const entries = part.text.split(/\n[ \t]*\n/).filter(block => block.trim());
  return `<section>${entries.map((block, index) => {
    const lines = block.split("\n").filter(line => line.trim());
    const first = lineMarkup(lines[0], lines.length > 1 && bullet.test(lines[1]));
    const lead = index ? first : `<div class="lead"><h2>${escape(part.name)}</h2>${first}</div>`;
    // Preserve short groups separated by blank lines. Longer entries may flow across pages.
    const short = lines.length <= 7 && block.length <= 650;
    return `<div class="entry${short ? " short" : ""}">${lead}${lines.slice(1).map(line => lineMarkup(line)).join("")}</div>`;
  }).join("")}</section>`;
}

export function exportPage(version: Version, appearance: Appearance) {
  const path = `/resumes/editor/versions/${version.id}`;
  const option = (style: Appearance, label: string) =>
    `<a href="${path}/export?style=${style}"${style === appearance ? ' aria-current="page"' : ""}>${label}</a>`;
  return page(`Export résumé V${version.revision}`, `
    <a href="${path}">← Back to V${version.revision}</a>
    <div class="actions">
      <nav class="styles" aria-label="Print style">${option("simple", "Simple")}${option("compact", "Compact")}</nav>
      <button type="button" onclick="window.print()">Print / Save as PDF</button>
    </div>
    <p class="hint">In the print dialog, choose A4 portrait at 100% scale with default margins.
      Turn off browser headers and footers. Check the page breaks before saving.</p>
    <noscript>Use the browser’s Print command to save a PDF.</noscript>
    <article class="${appearance}" aria-label="Saved résumé V${version.revision}">${version.draft.map(section).join("")}</article>`, styles);
}
