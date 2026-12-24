import { randomUUID } from "node:crypto";
import { escape, page } from "../../shared/account-pages.ts";
import type { Attempt } from "./application.ts";
import { empty, followUp, interviewUTC, limits, type Fields, type Note, type Reference } from "./attempt-notes.ts";
import { styles } from "../jobs/job-page.ts";

const css = styles + `
  body { width:min(91%,46rem) }
  .pair > * { min-width:0 }
  textarea { resize:vertical }
  fieldset { margin-top:1.25rem }
  button + button { margin-top:.7rem; background:#36564e }
  dt, dd { margin-top:.3rem }
  .late { color:#91280f; font-weight:700 }
`;

export function notesPage(attempt: Attempt, suffix: string, today: string, note: Note | undefined,
  choices: Reference[], editable: boolean, submitted?: Fields, message?: string) {
  const stored = note?.data ?? empty;
  const value = submitted ?? stored;
  const state = followUp(stored, today);
  const utc = interviewUTC(stored);
  const doc = stored.reference;
  const local = stored.interviewDate && `${stored.interviewDate} ${stored.interviewTime || "· Time unknown"}
    ${stored.offset ? "UTC" + stored.offset : "· Offset unknown"}`;
  const text = (key: "notes" | "compensation" | "offer", label: string, rows: number) => `
    <label for="${key}">${label}</label>
    <textarea id="${key}" name="${key}" rows="${rows}" maxlength="${limits[key]}">
${escape(value[key])}</textarea>`;
  const path = "/jobs/applications/" + attempt.id + suffix;
  return page("Private details", `
    <a href="${path}">← Attempt ${attempt.attempt}</a>
    <h2>${escape(attempt.job.title)} · ${escape(attempt.job.employer)}</h2>
    <p>Use synthetic examples only. Leave unknowns blank. Nothing here changes application status, contacts anyone or books a meeting.</p>
    ${message ? `<p role="alert" tabindex="-1" autofocus>${escape(message)}</p>`
      : note ? `<p role="status">Private details saved · Revision ${note.edit}</p>` : ""}
    <section class="panel" aria-label="Saved details"><h2>Saved details</h2>
      <dl><dt>Interview in local time</dt><dd>${escape(local || "Unknown")}</dd>
        <dt>Interview in UTC</dt><dd>${utc ? utc.slice(0, -8).replace("T", " ") + " UTC" : "Unknown"}</dd>
        <dt>Follow-up</dt><dd class="${state === "Overdue" ? "late" : ""}">${state} ${stored.due}
          ${stored.completed ? " · Completed " + stored.completed : ""}</dd>
        <dt>Document</dt><dd>${doc ? `<a href="${doc.href}">${escape(doc.label)}</a>` : "None linked"}</dd></dl>
    </section>
    ${editable ? "" : "<p>This earlier attempt is read-only.</p>"}
    <form method="post" action="/jobs/applications/${attempt.id}/notes${suffix}" autocomplete="off" spellcheck="false">
      <input type="hidden" name="request" value="${randomUUID()}">
      <input type="hidden" name="target" value="${attempt.id}">
      <input type="hidden" name="revision" value="${attempt.revision}">
      <input type="hidden" name="edit" value="${note?.edit ?? 0}">
      <fieldset ${editable ? "" : "disabled"}><legend>Recruiter and contact notes</legend>
        <label for="contact">Recruiter or contact label</label>
        <input id="contact" name="contact" maxlength="${limits.contact}" value="${escape(value.contact)}">
        ${text("notes", "Private notes", 5)}
      </fieldset>
      <fieldset ${editable ? "" : "disabled"}><legend>Interview</legend>
        <div class="pair"><div><label for="interviewDate">Interview date</label>
          <input id="interviewDate" name="interviewDate" type="date" value="${escape(value.interviewDate)}"></div>
          <div><label for="interviewTime">Local time</label>
          <input id="interviewTime" name="interviewTime" type="time" value="${escape(value.interviewTime)}"></div></div>
        <label for="offset">UTC offset</label>
        <input id="offset" name="offset" maxlength="6" value="${escape(value.offset)}" aria-describedby="zone">
        <p id="zone" class="hint">Use +05:30 for India or +00:00 for UTC. Leave blank if unknown. Confirm the offset for the interview date.</p>
      </fieldset>
      <fieldset ${editable ? "" : "disabled"}><legend>Follow-up</legend>
        <label for="due">Follow-up due date</label>
        <input id="due" name="due" type="date" value="${escape(value.due)}" aria-describedby="dueHelp">
        <p class="hint" id="dueHelp">Compared with today in UTC (${today}). Save a first date, change it with Reschedule follow-up,
          or clear it and save to remove it. No reminders are sent.</p>
      </fieldset>
      <fieldset ${editable ? "" : "disabled"}><legend>Compensation and offer</legend>
        ${text("compensation", "Compensation, currency and pay period", 2)}
        ${text("offer", "Offer details in the original wording", 4)}
        <label for="document">Additional document reference</label>
        <select name="document" id="document"><option value="">None</option>
          ${choices.map(c => `<option value="${c.key}"${value.document === c.key ? " selected" : ""}>${escape(c.label)}</option>`).join("")}
        </select>
        <p class="hint">Choose an existing upload or compatible résumé version. The tracked résumé and approved letter stay unchanged.</p>
      </fieldset>
      ${editable ? `<p>Each action saves the entire form. No autosave.</p>
        <button name="action" value="save">Save private details</button>
        ${stored.due ? `<button name="action" value="reschedule">Reschedule follow-up</button>
          ${stored.completed ? "" : '<button name="action" value="complete">Complete follow-up</button>'}` : ""}` : ""}
    </form>`, css);
}
