import { randomUUID } from "node:crypto";
import { escape, page } from "../../shared/account-pages.ts";
import { followUp } from "../applications/attempt-notes.ts";
import { digest } from "../jobs/job.ts";
import type { JobSummary } from "../jobs/job-store.ts";
import { labels, limits, stage, template, transitions, types,
  type Change, type Contact, type Draft, type Kind, type Project, type Summary } from "./network.ts";

export type View = { session: string; path: string; revision: number };
type Action = Change["action"] | "preview";
export const css = `
  body { width:min(91%,46rem); overflow-wrap:anywhere }
  main { padding:1.5rem 0 }
  section { margin:1rem 0; padding:clamp(.8rem,3vw,1.4rem); background:#fffefa;
    border:1px solid #b5c5bf; border-radius:.75rem }
  h2 { font:normal 1.6rem Georgia,serif; margin:.4rem 0 }
  p { margin:.65rem 0 }
  input:not([type=checkbox]), textarea { display:block; width:100%; color:inherit; font:inherit;
    padding:.5rem; border:1px solid #49665c; border-radius:.45rem; background:white }
  input[type=checkbox] { width:1.15rem; height:1.15rem; vertical-align:middle }
  select, textarea { max-width:100%; min-width:0; resize:vertical }
  button:disabled { color:#163d34; background:#d8e2dc; cursor:default }
  ul, ol { padding-left:1.4rem }
  li { margin:.8rem 0 }
  summary { cursor:pointer; font-weight:bold }
  #preview { white-space:pre-wrap; border-left:.25rem solid #b5c5bf; padding-left:1rem }
  #feedback { min-height:1.6em }
`;
const intro = `<p><a href="/account">Dashboard</a> · <a href="/network">All contacts</a></p>
  <p>Use fictional details only. Everything stays local unless you copy text. ScholarCamp never sends messages or notifications.</p>`;

export function basis(view: View, action: string, request: string, kind = "", project = "") {
  return digest([view.session, view.path, view.revision, action, request, kind, project]);
}

function form(view: View, action: Action, content: string, button: string, draft?: Pick<Draft, "kind" | "project">) {
  const request = randomUUID();
  const key = basis(view, action, request, draft?.kind, draft?.project.key);
  return `<form method="post" autocomplete="off" action="${view.path}">
    <input type="hidden" name="action" value="${action}">
    <input type="hidden" name="request" value="${request}">
    <input type="hidden" name="revision" value="${view.revision}">
    <input type="hidden" name="basis" value="${key}">
    ${draft ? `<input type="hidden" name="kind" value="${draft.kind}">
      <input type="hidden" name="project" value="${draft.project.key}">` : ""}
    ${content}<button>${button}</button></form>`;
}

const confirm = (text: string) =>
  `<label><input type="checkbox" name="confirm" value="yes" required> ${text}</label>`;

function details(view: View, jobs: JobSummary[], c?: Contact) {
  return form(view, c ? "edit" : "add", `
    ${(Object.keys(labels) as (keyof typeof labels)[]).map(key => `<label for="${key}">${labels[key]}</label>
      <input id="${key}" name="${key}" required maxlength="${limits[key]}" value="${escape(c?.[key] ?? "")}">`).join("")}
    <label for="job">My manual job import (optional)</label>
    <select id="job" name="job"><option value="">No job linked</option>
    ${jobs.map(j => `<option value="${j.id}"${j.id === c?.job ? " selected" : ""}>${escape(j.title)} · ${escape(j.employer)} · ${j.id.slice(0,8)}</option>`).join("")}</select>
    <label for="code">Local contact code (optional)</label>
    <p id="hint">Start with a letter. Use 3–48 English letters, digits, underscores or hyphens.
    Only a confirmed matching code prevents duplicates. Case and outer spaces are ignored.</p>
    <input id="code" name="code" aria-describedby="hint" maxlength="48" value="${escape(c?.code ?? "")}">
    <label><input type="checkbox" name="confirmCode" value="yes"> I confirm this code identifies this contact.</label>
    <p>Check this each time you save a code. Leave both fields blank to skip matching.</p>`,
    c ? "Save contact changes" : "Add contact");
}

function due(c: Summary, today: string) {
  return c.due ? `${followUp(c, today)} · ${c.due} UTC${c.completed ? " · Completed at " + c.completed : ""}` : "No reminder";
}

export function indexPage(view: View, jobs: JobSummary[], entries: Summary[], today: string) {
  return page("Networking drafts", `${intro}
    <p><a href="/network/referrals">Company referrals</a> · Plan requests for your imported jobs.</p>
    <section><h2>Private contacts (${entries.length})</h2>
    ${entries.length ? `<ul>${entries.map(c => `<li><a href="/network/${c.id}">${escape(c.alias)} · ${escape(c.company)}</a>
      <br>${due(c, today)}</li>`).join("")}</ul>` : "<p>Add a synthetic contact to start a draft.</p>"}</section>
    <section><h2>New contact</h2>${details(view, jobs)}</section>`, css);
}

export function contactPage(view: View, jobs: JobSummary[], c: Contact, options: Project[], today: string) {
  const job = jobs.find(j => j.id === c.job);
  return page(escape(c.alias), `${intro}
    <p>${escape(c.role)} · ${escape(c.company)}<br>Source · ${escape(c.source)}<br>Confirmed code · ${escape(c.code || "None")}</p>
    ${job ? `<p><a href="/jobs/${job.id}">${escape(job.title)} · ${escape(job.employer)}</a></p>` : ""}
    <section><h2>Outreach history</h2>${c.drafts.length ? `<ol>${c.drafts.map(d =>
      `<li><a href="${view.path}/${d.id}">${types[d.kind].title} · ${stage(d)}</a><br>${d.history.at(-1)!.at}</li>`).join("")}</ol>` : "<p>No entries yet.</p>"}
    <h2>New draft</h2>${options.length ? form(view, "preview", `
      <label for="kind">Draft type</label><select id="kind" name="kind">
      ${Object.entries(types).map(([key, t]) => `<option value="${key}">${t.title}</option>`).join("")}</select>
      <label for="project">Choose one confirmed project</label><select id="project" name="project" required>
      <option value="">Select a project</option>${options.map(p =>
        `<option value="${p.key}">P${p.revision} · ${p.item} · ${escape(p.value)}</option>`).join("")}</select>`,
      "Preview local draft") : `<p><a href="/profile">Confirm a project in your profile</a> first.
      Use a plain project line up to 160 characters without links or contact information.</p>`}</section>
    <section><h2>One private reminder</h2><p id="reminder">${due(c, today)}</p>
      ${form(view, "schedule", `<label for="due">Follow-up date (UTC)</label>
        <input id="due" name="due" type="date" required value="${c.due}">`, c.due ? "Reschedule reminder" : "Set reminder")}
      ${c.due && !c.completed ? form(view, "complete", "", "Complete reminder") : ""}
      ${c.due ? form(view, "clear", "", "Clear reminder") : ""}</section>
    <section><details><summary>Edit contact</summary>${details(view, jobs, c)}</details></section>
    <p>Separate company referral records keep their pinned details after contact removal.</p>
    <section>${form(view, "delete", confirm("Remove this contact, all its drafts, history and reminder."), "Remove contact")}</section>`, css);
}

function history(view: View, draft: Draft) {
  const allowed = transitions[stage(draft)];
  return `<section id="history"><h2>Local history</h2><ol>${draft.history.map(event =>
    `<li>${event.stage} · ${event.at}</li>`).join("")}</ol>
    <p>Changes apply to the saved wording only. Save any edits first.</p>
    ${allowed.sent ? form(view, "sent", confirm("I am recording a simulated send outside ScholarCamp."), "Mark as sent manually") : ""}
    ${allowed.reply ? form(view, "reply", confirm("I am recording a simulated reply."), "Record reply") : ""}
    ${allowed.close ? form(view, "close", "", "Close entry") : ""}
    ${form(view, "remove", confirm("Remove this entry and its history."), "Remove entry")}</section>`;
}

export function draftPage(view: View, contact: Contact, kind: Kind, project: Project, draft?: Draft, stale = false) {
  const { title, max } = types[kind];
  const original = template(kind, project);
  const text = draft?.text ?? original;
  const edit = !draft || (stage(draft) === "Draft" && !stale);
  const area = `<label for="words">${edit ? "Draft wording" : "Saved wording"}</label>
    <textarea rows="9" id="words" name="text" maxlength="${max}" aria-describedby="length" required${edit ? "" : " readonly"}>
${escape(text)}</textarea>
    <p id="length" role="status">${text.length} / ${max} characters</p>`;
  return page(`${title} · ${draft ? stage(draft) : "Unsaved preview"}`, `${intro}
    <p><a href="/network/${contact.id}">Back to ${escape(contact.alias)}</a></p>
    <section><h2>Source</h2><p>Confirmed profile P${project.revision} · Projects · item ${project.item}</p>
      <p>${escape(project.value)}</p>
      <p>Only the quoted project comes from the profile. Check any manual edits yourself.</p>
      ${stale ? "<p>Profile confirmation changed. Start a new draft to use current evidence.</p>" : ""}
      ${edit ? form(view, "save", area, draft ? "Save wording" : "Save draft", { kind, project }) : area}
    </section>
    <section><h2>Preview</h2><p id="mode">${text === original ? "Local template" : "Manual wording · unverified"}</p>
      <div id="preview">${escape(text)}</div>
      <button hidden type="button" id="copy">Copy preview</button>
      <p id="feedback" role="status">You can also select and copy the wording manually.</p></section>
    ${draft ? history(view, draft) : "<p>Preview only. Nothing saved or sent.</p>"}
    <script defer src="/network/editor.js"></script>`, css);
}
