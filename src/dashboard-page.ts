import { escape, page } from "./account-pages.ts";
import { nextStep, type Dashboard } from "./dashboard.ts";

const css = `
  body { width: min(92%, 68rem); overflow-wrap: anywhere; }
  header, .note, .next, .tools, .list li { display: flex; justify-content: space-between; align-items: center; gap: 1rem; }
  header { padding: .65rem 0; }
  main { padding: 1.35rem 0 2rem; }
  button { width: auto; margin: 0; padding: .6rem 1rem; min-height: 44px; }
  button.secondary { padding-right: .25rem; }
  h1 { margin: .25rem 0 1.2rem; }
  h2, p { margin: 0; }
  .next { background: radial-gradient(circle at 90% 100%, #276851, transparent 42%), #123f34;
    color: #fffefa; padding: 1.2rem 1.6rem; border-radius: 1rem; }
  .next small { color: #ffce9f; }
  .next h2, .list h2 { font: 1.65rem/1.3 Georgia, serif; margin: .15rem 0 .25rem; }
  .next p { color: #e0f0e7; max-width: 67ch; }
  .next a { display: block; flex-shrink: 0; padding: .7rem 1.15rem; border-radius: .5rem;
    background: #fff6df; color: #123f34; text-decoration: none; font-weight: bold; }
  .next a:hover { background: #ffdfad; }
  .next a:focus-visible { outline-color: #ffce9f; }
  .cards { display: grid; gap: 1rem; grid-template-columns: repeat(3,minmax(0,1fr)); margin: 1.25rem 0; }
  .cards article { display: flex; flex-direction: column; border: 1px solid #cfdacf; padding: 1.15rem 1.25rem .7rem;
    background: #fffefa; border-radius: .9rem; box-shadow: 0 2px 3px #163d3405; }
  .cards h2 { font-size: 1rem; display: flex; align-items: center; gap: .65rem; }
  svg { width: 2.15rem; flex: none; background: #e0f0e7; color: #185b46; padding: .4rem; border-radius: .65rem; }
  #deadlines svg, #saved svg { background: #fcecd9; color: #9b4319; }
  .value { font: 2.15rem/1.2 Georgia, serif; margin: .55rem 0 .35rem; }
  .hint { font-size: .94rem; line-height: 1.45; color: #496458; }
  .cards .hint { margin-bottom: .5rem; }
  .cards a, .tools a, .list li a { font-weight: 650; padding: .65rem 0; }
  .cards a { margin-top: auto; align-self: flex-start; }
  .cards a::after, .next a::after { content: " →" / ""; }
  .tools { flex-wrap: wrap; justify-content: start; gap: .2rem 1.5rem; }
  .note { margin-top: .85rem; border-top: 1px solid #cfdacf; padding-top: 1rem; flex-wrap: wrap; }
  .note h2 { font-size: 1rem; }
  .list { margin: 1.5rem 0; }
  .list ul { padding: 0; list-style: none; }
  .list li { padding: .9rem 0; border-top: 1px solid #ccd9ce; }
  .list li a { flex-shrink: 0; }
  .context { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .list h2 { margin-top: 1.5rem; }
  .list [role=status] { margin: 1rem 0; padding: 1rem; background: #e0f0e7; border-radius: .7rem; }
  @media(max-width: 58rem) {
    .cards { grid-template-columns: repeat(2,minmax(0,1fr)); }
    .next, .list li { flex-direction: column; align-items: flex-start; gap: .5rem; }
    .next a { margin-top: .4rem; }
  }
  @media(max-width: 38rem) {
    .cards { grid-template-columns: minmax(0,1fr); gap: .8rem; }
    .next { padding: 1rem; }
    .tools { flex-direction: column; align-items: flex-start; }
  }
`;

const icons = {
  profile: "M16 8a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21a8 6 0 0 1 16 0",
  resume: "M5 2h9l5 5v15H5zM14 2v6h5M9 12h6M9 16h5",
  saved: "M5 3h14v18l-7-5-7 5z",
  assessed: "M21 12a9 9 0 1 1-9-9M8 12l3 3L21 4",
  applications: "M3 7h18v14H3zM8 7V3h8v4M3 12h18M10 12v3h4v-3",
  deadlines: "M3 5h18v16H3zM7 3v4M17 3v4M3 10h18M7 15h2M13 15h3",
};

function card(id: keyof typeof icons, title: string, value: string | number, hint: string, href: string, label: string) {
  return `<article id="${id}" aria-labelledby="${id}-title">
    <h2 id="${id}-title"><svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[id]}"/></svg>${title}</h2>
    <p class="value">${escape(String(value))}</p><p class="hint">${escape(hint)}</p>
    <a href="${escape(href)}">${escape(label)}</a></article>`;
}

const signOut = `<form method="post" action="/sign-out"><button class="secondary">Sign out</button></form>`;
const refresh = `<script src="/account/refresh.js" defer></script>`;
const back = `<a href="/account">← Back to dashboard</a>`;

export function accountPage(student: { label: string; record: string; read: boolean }, d: Dashboard) {
  const next = nextStep(d);
  const { latest, version, total, missing, unreviewed } = d;
  const state = !latest ? "No details saved yet." : latest.confirmed ? `Revision ${latest.revision} confirmed.`
    : `Draft ${latest.revision} saved. ${d.profile ? "Fit uses confirmed revision " + d.profile + "." : "No confirmed revision yet."}`;
  const readiness = version ? "Ready for export. Review the wording before sharing."
    : unreviewed ? "An uploaded original still needs review." : d.originals ? "Originals reviewed. Save a version in the editor."
    : "Save an editor version to enable A4 export.";
  const due = d.deadlines[0]?.job.deadline;
  const timing = due ? `Next due ${due === d.today ? "today" : due} (UTC).` : "No known dates ahead.";
  return page(`Welcome, ${student.label}`, `
    <section class="next" aria-labelledby="step">
      <div><small>Next step</small><h2 id="step">${escape(next.title)}</h2>
        <p>${escape(next.reason)}</p></div><a href="${escape(next.href)}">${escape(next.label)}</a>
    </section>
    <section class="cards" aria-label="Student dashboard">
      ${card("profile", "Profile completion", `${total - missing.length} of ${total}`, state,
        "/profile", "Open or resume your profile")}
      ${card("resume", "Résumé readiness", version ? "Version " + version.revision : "No version", readiness,
        version ? "/resumes/editor/versions/" + version.id : unreviewed ? "/resumes/" + unreviewed.id + "/review" : "/resumes/editor",
        version ? "Review latest version" : unreviewed ? "Review upload" : "Open résumé editor")}
      ${card("saved", "Saved jobs", d.saved, d.saved ? `All bookmarks, including ${d.expired} expired.` : "Save an opening to find it here.",
        "/jobs/discover?view=saved#results", "View saved jobs")}
      ${card("assessed", "Assessed matches", d.assessed.length, d.stale.length
        ? `Current assessments only. Needs review · ${d.stale.length}.` : "Fit checks you recorded for imported jobs, at any score.",
        "/account/assessed", "View assessments")}
      ${card("applications", "Applications", d.submitted.length, d.submitted.length
        ? "Each recorded submission counts once, including closed attempts." : "Only Record Applied counts as a submission.",
        "/account/applications", "View submissions")}
      ${card("deadlines", "Upcoming deadlines", d.deadlines.length, timing + (d.unknown ? ` ${d.unknown} without a date.` : " Saved or preparing jobs only."),
        "/account/deadlines", "View deadlines")}
    </section>
    <nav class="tools" aria-label="Student tools">
      <a href="/resumes">Upload or download a résumé</a><a href="/jobs">Import a job</a>
      <a href="/jobs/discover">Find opportunities</a><a href="/jobs/applications">Application tracker</a>
      <a href="/social/java">Social profile audit</a>
      <a href="/network">Networking drafts</a>
      <a href="/study">Weekly study plan</a>
      <a href="/placement">Placement practice</a>
      <a href="/interviews">Mock interviews</a>
      <a href="/progress">Weekly progress</a>
      <a href="/offers">Compare offers</a>
      <a href="/scholarships">Scholarships and fellowships</a>
    </nav>
    <section class="note"><div><h2>Your welcome note</h2>
      <p>Status <strong>${student.read ? "Read" : "Unread"}</strong></p>
      <p class="hint">This note resets on restart. Your saved work stays on this computer.</p></div>
      <form method="post" action="/account?record=${student.record}">
        <button name="status" value="${student.read ? "unread" : "read"}">Mark as ${student.read ? "unread" : "read"}</button>
      </form>
    </section>${refresh}`, css, signOut);
}

const names = { assessed: "Assessed matches", applications: "Recorded applications", deadlines: "Upcoming deadlines" };
export type List = keyof typeof names;

function item(job: { title: string; employer: string }, detail: string, href: string, action: string) {
  return `<li><div><strong>${escape(job.title)}</strong> · ${escape(job.employer)}
    <p class="hint">${escape(detail)}</p></div>
    <a href="${escape(href)}">${escape(action)}<span class="context"> · ${escape(job.title)}</span></a></li>`;
}

export function listPage(list: List, data: Dashboard) {
  const { assessed, stale, submitted, deadlines } = data;
  function rows(content: string[], empty: string) {
    return content.length ? `<ul>${content.join("")}</ul>` : `<p role="status">${empty}</p>`;
  }
  function body() {
    if (list === "assessed") return `<p>Each imported job counts once after you record a fit assessment.
      The score never determines whether it counts. Changed inputs need a fresh check.</p>
      <h2>Current assessments (${assessed.length})</h2>
      ${rows(assessed.map(f => item(f, "Current inputs", "/jobs/" + f.id + "/fit?basis=" + f.basis, "Open fit")),
        "No current assessments. Open a manual import, check candidate fit and record the assessment when enough evidence is available.")}
      ${stale.length ? `<h2>Needs review (${stale.length})</h2>${rows(stale.map(f => item(f, "Inputs changed · excluded from total",
          "/jobs/" + f.id + "/fit", "Recheck fit")), "")}` : ""}
      <a href="/jobs">Review or import jobs</a>`;
    if (list === "applications") return `<p>One entry per attempt with an effective Applied date.
      Reversing an incorrect submission removes it from this list. Closing an attempt keeps it here.</p>
      <h2>Submitted attempts (${submitted.length})</h2>
      ${rows(submitted.map(r => item(r.job, `Applied ${r.current.appliedOn} · ${r.current.status}`,
        "/jobs/applications/" + r.id, "Open attempt " + r.attempt)), "No submissions recorded. Saving or preparing a job does not count.")}
      <a href="/jobs/applications">Open application tracker</a>`;
    return `<p>Saved and preparing openings through the end of each deadline day (UTC). Each opening appears once.
      Submitted and closed attempts are excluded.</p>
      <h2>Due today or later (${deadlines.length})</h2>
      ${rows(deadlines.map(p => item(p.job, `${p.job.deadline}${p.job.deadline === data.today ? " · Today" : ""} · ${p.status}`,
        p.href, p.status === "Bookmark" ? "View job" : "View timeline")), "No known upcoming deadlines.")}
      <p class="hint">Excluded · ${data.unknown} unknown dates · ${data.past} past deadlines</p>
      <a href="/jobs/discover?view=saved#results">View saved jobs</a> · <a href="/jobs/applications">Open application tracker</a>`;
  }
  return page(names[list], `${back}<div class="list">${body()}</div>${refresh}`, css, signOut);
}

export function unavailable(path: string) {
  return page("Dashboard unavailable", `<p role="alert">Your records could not be loaded. No totals are shown.</p>
    <p><a href="${path}">Try again</a></p>${refresh}`, css, signOut);
}
