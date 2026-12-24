import { escape, page } from "../../shared/account-pages.ts";
import { identity, manualValues, maxValue, sections, type DocumentReview, type Entry,
  type Profile, type Review } from "./resume-facts.ts";

const styles = `
  body { width: min(92%, 60rem); overflow-wrap: anywhere; }
  main { padding: 2rem 0; }
  fieldset, article { min-width: 0; margin: 1.5rem 0; border: 1px solid #c4d6cb; border-radius: .8rem; padding: 1rem; background: #fffefa; }
  legend, h2 { font: 1.5rem Georgia, serif; }
  .pair { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 1.25rem; }
  blockquote { margin: .6rem 0; padding: .5rem 1rem; border-left: .2rem solid #699782; background: #edf5ef; }
  input, textarea { width: 100%; padding: .7rem; font: inherit; border-radius: .45rem; border: 1px solid #49665c; }
  label { margin: 0 0 .25rem; }
  select { margin-bottom: .5rem; }
  button { max-width: 24rem; margin: .75rem 0; }
  li { margin-bottom: .75rem; }
  .note { color: #823714; }
  @media (max-width: 45rem) { .pair { grid-template-columns: minmax(0,1fr); gap: .5rem; } }
`;

const messages = {
  empty: "No readable text found. This may be a scan, image or empty file. OCR is off.",
  unrecognized: "No supported section headings were found. Try labelled text below.",
  invalid: "The document is damaged or uses an unsupported layout. Choose a different file or paste text.",
  encrypted: "Encrypted documents cannot be read. Choose an unencrypted copy or paste text.",
  limit: "This exceeds the review limits. Paste a shorter selection below.",
  unavailable: "The reader couldn’t finish. Retry or paste text below.",
  ready: "Suggestions are unverified. Check each source and decide what to save.",
  confirmed: "Review complete. Only accepted facts appear here. Your manual profile is unchanged.",
};

function evidence(entry: Entry, source: string) {
  return `<div><strong>${source === "manual" ? "Pasted text" : source.toUpperCase()} · Line ${entry.line}</strong>
    <blockquote dir="auto">${escape(entry.excerpt)}</blockquote></div>`;
}

export function reviewPage(id: string, doc: DocumentReview, profile: Profile,
  error?: string, input: Record<string, string> = {}) {
  const { review, version } = doc;
  const done = review?.state === "confirmed";
  const action = `/resumes/${id}/review`;
  const stamp = `<input type="hidden" name="version" value="${version}">`;
  const entries = review?.entries ?? [];
  const missing = sections.filter(s => !entries.some(entry => entry.section === s));
  const manual = id === "manual" || id.startsWith("paste-");

  function control(entry: Entry, i: number) {
    const existing = manualValues(profile, entry.section);
    const options = existing.length
      ? [["keep", "Keep manual only"], ["include", "Accept separately"], ["reject", "Reject"]]
      : [["accept", "Accept"], ["reject", "Reject"]];
    const title = `${entry.section} ${i + 1}`;
    return `<fieldset><legend>${title}</legend><div class="pair">
      <div>${evidence(entry, review!.source)}
      ${existing.length ? `<p class="note">This section has confirmed profile data.</p>
        <p>${existing.map(escape).join(" · ")}</p>
        <p>Keep your manual value alone or accept this fact separately. Neither choice edits your profile.</p>` : ""}
      </div>
      <div><label for="value${i}">${title} value</label>
        <input id="value${i}" name="value${i}" maxlength="${maxValue}" value="${escape(input["value" + i] ?? entry.value)}">
        <label for="choice${i}">${title} decision</label>
        <select name="choice${i}" id="choice${i}" required><option value="">Choose a decision</option>
        ${options.map(([value, label]) => `<option value="${value}"${input["choice" + i] === value ? " selected" : ""}>${label}</option>`).join("")}
        </select></div></div></fieldset>`;
  }

  return page("Review résumé facts", `
    <a href="/resumes">← Your résumés</a>
    <h2><bdi>${escape(doc.name)}</bdi></h2>
    ${error ? `<p role="alert" tabindex="-1" autofocus>${error}</p>` : ""}
    ${review ? `<p role="status">${messages[review.state]}</p>` : ""}
    ${done ? `<p>Compared with manual profile revision ${review!.profileRevision || "0 (none)"}.</p>
      ${!entries.length ? "<p>No résumé facts accepted.</p>" : ""}
      ${entries.map(entry => `<article class="pair">${evidence(entry, review!.source)}
        <div><strong>${entry.section} · ${entry.corrected ? "Corrected" : "Accepted"}</strong>
        <p dir="auto">${escape(entry.value)}</p></div></article>`).join("")}
      <p><a href="/resumes/facts">View confirmed résumé facts</a></p>` : `
      ${!manual ? `<form method="post" action="${action}">${stamp}
        <button name="action" value="extract">${review ? "Retry extraction" : "Extract text"}</button>
      </form>` : ""}
      ${review?.state === "ready" ? `<p>Dates are uncertain. Check them in the excerpt. Skill levels and missing details remain unknown.</p>
        ${missing.length ? `<p>Unknown sections — ${missing.join(", ")}</p>` : ""}
        <form method="post" action="${action}" autocomplete="off" spellcheck="false">${stamp}
        <input type="hidden" name="profile" value="${profile?.revision ?? 0}">
        ${entries.map(control).join("")}
        <p>Saving finishes this review. Rejected suggestions and edits to them are discarded.</p>
        <button name="action" value="confirm">Save reviewed facts</button></form>` : ""}
      <h2>Enter text manually</h2>
      <form method="post" action="${action}" autocomplete="off" spellcheck="false">${stamp}
        <label for="text">Synthetic résumé text</label>
        <p id="help">Use one labelled line per entry, such as “Education: B.Tech”, “Projects: Library app”, “Skills: Java, SQL” or “Experience: Intern”. Paste up to 64 KiB, with at most 32 suggestions of 320 characters each. This replaces unconfirmed suggestions.</p>
        <textarea name="text" id="text" rows="6" maxlength="65536" aria-describedby="help" required></textarea>
        <button name="action" value="manual">Review pasted text</button>
      </form>`}`, styles);
}

export function confirmedPage(records: { id: string; review: Review }[]) {
  const facts = new Map<string, { entry: Entry; sources: string[] }>();
  for (const { id, review } of records) {
    for (const entry of review.entries) {
      const key = identity(entry);
      const fact = facts.get(key) ?? { entry, sources: [] };
      fact.sources.push(`<a href="/resumes/${id}/review">${review.source === "manual" ? "Pasted" : review.source.toUpperCase()} · Line ${entry.line}</a>`);
      facts.set(key, fact);
    }
  }
  return page("Confirmed résumé facts", `<a href="/resumes">← Your résumés</a>
    <p><a href="/resumes/editor">Edit résumé and view versions</a></p>
    <p>These facts are separate from <a href="/profile">your manual profile</a>. Follow a source to check the evidence.</p>
    ${facts.size ? `<ul>${[...facts.values()].map(({ entry, sources }) => `<li>
      <strong>${entry.section}</strong> · <bdi>${escape(entry.value)}</bdi><br>${sources.join(" · ")}</li>`).join("")}</ul>`
      : "<p>No résumé facts confirmed yet.</p>"}`, styles);
}
