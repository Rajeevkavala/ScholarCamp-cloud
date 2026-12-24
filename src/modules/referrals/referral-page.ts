import { randomUUID } from "node:crypto";
import { escape, page } from "../../shared/account-pages.ts";
import { followUp } from "../applications/attempt-notes.ts";
import { digest } from "../jobs/job.ts";
import type { JobSummary } from "../jobs/job-store.ts";
import { basis, css, type View } from "../networking/network-page.ts";
import type { Project, Summary } from "../networking/network.ts";
import { limits, root, stage, template, transitions, type JobPin, type Referral, type Sources } from "./referral.ts";

const intro = `<p><a href="/network">All contacts</a> · <a href="${root}">Referral history</a></p>
  <p>Use fictional details only. Stages are private practice notes. Nothing is sent or scheduled for delivery.</p>`;

function form(view: View, action: string, fields: string, button: string, sources?: Sources) {
  const request = randomUUID();
  const key = basis(view, action, request, sources ? digest(sources) : "");
  return `<form method="post" autocomplete="off" action="${view.path}">
    <input type="hidden" name="action" value="${action}">
    <input type="hidden" name="request" value="${request}">
    <input type="hidden" name="revision" value="${view.revision}">
    <input type="hidden" name="basis" value="${key}">
    ${sources ? `<input type="hidden" name="contact" value="${sources.contact.id}">
      <input type="hidden" name="project" value="${sources.project.key}">` : ""}
    ${fields}<button>${button}</button></form>`;
}

function reminder({ reminder }: Referral, today: string) {
  if (!reminder) return "No active reminder";
  const { next, due } = reminder;
  return `${followUp({ due, completed: "" }, today)} · ${due} UTC · ${escape(next)}`;
}

export function referralIndex(jobs: JobSummary[], records: Referral[], today: string) {
  return page("Company referrals", `${intro}
    <section><h2>Your requests</h2>${records.length ? `<ul>${records.map(r => `<li>
      <a href="${root}/${r.id}">${escape(r.job.title)} · ${escape(r.contact.alias)} · ${stage(r)}</a>
      <br>${escape(r.job.employer)} · ${r.id.slice(0, 8)}<br>${reminder(r, today)}</li>`).join("")}</ul>` :
      "<p>No plans yet. Choose a job to start.</p>"}</section>
    <section><h2>Choose a manual import</h2>
      <p>Check the company and role yourself. These jobs are unverified.</p>
      <ul>${jobs.map(j => `<li><a href="${root}/job/${j.id}">${escape(j.title)} · ${escape(j.employer)}</a>
        <br>${escape(j.location || "Location unknown")} · ${j.id.slice(0, 8)}</li>`).join("")}</ul>
      <a href="/jobs">Import a job</a></section>`, css);
}

function reference(job: JobPin) {
  return `<p><a href="/jobs/${job.id}">${escape(job.title)} · ${escape(job.employer)}</a>
    <br>Manual import · Unverified · ${job.importedAt} · ${job.id.slice(0, 8)}</p>
    <p>${job.sourceUrl ? `Pinned job link<br><span id="job-url">${escape(job.sourceUrl)}</span>` : "No job link supplied."}</p>`;
}

export function choices(view: View, job: JobPin, contacts: Summary[], projects: Project[]) {
  return page("Plan a referral", `${intro}<section><h2>Selected job</h2>${reference(job)}</section>
    <section><h2>Choose your sources</h2>
      <p>${contacts.length} ${contacts.length === 1 ? "contact has" : "contacts have"} the same company name as this job, ignoring letter case and extra spaces.
        Check their details before confirming. A name match alone cannot establish a relationship.</p>
      ${!contacts.length ? '<p><a href="/network">Add a fictional contact</a> for this company.</p>' : ""}
      ${!projects.length ? '<p><a href="/profile">Confirm a project</a> first. Use a plain project line up to 160 characters without links or contact information.</p>' : ""}
      ${contacts.length && projects.length ? form(view, "preview", `
        <label for="contact">Contact at ${escape(job.employer)}</label>
        <select required id="contact" name="contact"><option value="">Choose a contact</option>
          ${contacts.map(c => `<option value="${c.id}">${escape(c.alias)} · ${escape(c.company)} · ${c.id.slice(0, 8)}</option>`).join("")}</select>
        <label for="project">One confirmed project</label>
        <select required id="project" name="project"><option value="">Choose a project</option>
          ${projects.map(p => `<option value="${p.key}">P${p.revision} · ${p.item} · ${escape(p.value)}</option>`).join("")}</select>`,
        "Preview referral") : ""}</section>`, css);
}

function schedule(record?: Referral) {
  return `<label for="next">Next action</label>
    <input id="next" name="next" required maxlength="${limits.next}" value="${escape(record?.reminder?.next ?? "")}">
    <label for="due">Reminder date (UTC)</label>
    <input id="due" name="due" type="date" required value="${record?.reminder?.due ?? ""}">`;
}

function history(view: View, record: Referral, stale: boolean, today: string) {
  const allowed = transitions[stage(record)].filter(target => !stale || target !== "Requested");
  return `<section id="history"><h2>Local history</h2>
    <ol>${record.history.map(e => `<li>${e.stage} · ${e.at}</li>`).join("")}</ol>
    <p id="reminder">${reminder(record, today)}</p>
    ${record.reminder ? form(view, "schedule", schedule(record), "Update next action") : ""}
    ${allowed.length ? `<h2>Record a practice stage</h2>
      <p>Save edits first. Declined and Closed end this request and clear its reminder.</p>
      ${allowed.map(target => form(view, target, "", "Record " + target)).join("")}` : ""}
    </section>`;
}

export function referralPage(view: View, sources: Sources, today: string, record?: Referral, stale = false) {
  const { job, project, contact } = sources;
  const original = template(sources);
  const text = record?.text ?? original;
  const editable = !record || (!stale && stage(record) === "Planned");
  const area = `<label for="words">Referral wording</label>
    <textarea rows="7" id="words" name="text" maxlength="${limits.text}" required aria-describedby="length"${editable ? "" : " readonly"}>
${escape(text)}</textarea><p id="length" role="status">${text.length} / ${limits.text} characters</p>`;
  const output = text + (job.sourceUrl ? "\n\n" + job.sourceUrl : "");
  return page(`Referral · ${record ? stage(record) : "Unsaved preview"}`, `${intro}
    <section><h2>Pinned sources</h2>${reference(job)}
      <p>${escape(contact.alias)} · ${escape(contact.role)} · ${escape(contact.company)}
        <br>Source · ${escape(contact.source)} · ${contact.id.slice(0, 8)}
        ${stale ? "" : `<br><a href="/network/${contact.id}">Open contact details</a>`}</p>
      <p>Confirmed profile P${project.revision} · Projects · item ${project.item}<br>${escape(project.value)}</p>
      <p>These details stay with the plan even if you remove the contact.</p>
      ${stale ? "<p role=\"status\">Contact or confirmed project changed. This is a saved snapshot. Close any active request for this pair before starting a new plan.</p>" : ""}
    </section>
    <section><h2>Draft</h2><p>Check all edits. Saving or copying never changes the outreach stage.</p>
      ${!record ? form(view, "plan", `${area}${schedule()}
        <label><input name="confirm" type="checkbox" required value="yes">
        I confirm ${escape(contact.alias)} is the intended contact at ${escape(job.employer)} for this role.</label>`,
        "Save as planned", sources) : editable ? form(view, "edit", area, "Save wording") : area}
    </section>
    <section><h2>Copy preview</h2><p id="mode">${text === original ? "Local template" : "Manual wording · unverified"}</p>
      <label for="preview">Full text${job.sourceUrl ? " including the pinned job link" : ""}</label>
      <textarea id="preview" rows="9" readonly>
${escape(output)}</textarea>
      <button hidden type="button" id="copy">Copy preview</button>
      <p id="feedback" role="status">Select the full text to copy manually.</p></section>
    ${record ? history(view, record, stale, today) : "<p>Preview only. Nothing saved or sent.</p>"}
    <script defer src="/network/editor.js"></script>`, css);
}
