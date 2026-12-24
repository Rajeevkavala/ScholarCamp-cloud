import { escape, page } from "../../shared/account-pages.ts";
import type { Report } from "./progress.ts";

const styles = `
  body { width:min(92%,62rem); overflow-wrap:anywhere; font-variant-numeric:tabular-nums }
  main { padding:1.5rem 0 3rem }
  h2 { margin:.25rem 0 .7rem; font:normal 1.6rem Georgia,serif }
  h3, p { margin:.55rem 0 }
  nav, form { display:flex;flex-wrap:wrap;gap:.8rem 1.2rem;align-items:end }
  section, .panel { background:#fffefa; border:1px solid #c9d5cb; border-radius:.9rem;
    padding:clamp(.9rem,3vw,1.45rem); margin-top:1rem }
  main > .hint { text-wrap:balance }
  .hint { color:#455f55; font-size:.94rem }
  label { flex:1 1 11rem; min-width:0; margin:0 }
  input, button { display:block; width:100%; min-width:0; font:inherit; padding:.55rem; border-radius:.45rem; margin-top:.25rem }
  input { border:1px solid #49665c; background:white; color:inherit }
  button { flex:1 1 10rem }
  .pair { display:grid; gap:1.4rem; grid-template-columns:repeat(2,minmax(0,1fr)); align-items:center }
  figure { margin:0 }
  figcaption, caption { font-weight:bold; text-align:left; margin-bottom:.5rem }
  .bar { margin-top:.9rem }
  .bar strong { float:right }
  .track { background:#e2ebe5; height:.9rem; border-radius:.25rem; overflow:hidden; margin-top:.3rem }
  .track i { display:block; background:#165544; height:100% }
  .offer i { background:#9b4319 }
  table { width:100%; border-collapse:collapse; font-size:.96rem }
  th, td { text-align:right; padding:.55rem .12rem; border-bottom:1px solid #c9d5cb }
  th:first-child { text-align:left }
  .count { font:normal 2rem Georgia,serif; margin-bottom:.35rem }
  .next { border-left:.35rem solid #165544; background:#edf4ed }
  .next a { font-weight:bold }
  ul,ol { margin:.5rem 0; list-style:none; padding:0 }
  li { padding:.65rem 0; border-top:1px solid #dae3db }
  time { display:block; color:#455f55; font-size:.9rem }
  details { margin-top:1rem }
  summary { padding:.5rem 0; font-weight:bold; cursor:pointer }
  @media(max-width:48rem) { .pair { grid-template-columns:minmax(0,1fr) } }
`;

const percent = (rate: number | null) => rate === null ? "Unavailable" : Number(rate.toFixed(1)) + "%";
const instant = (at: string) => at.slice(0, 10) + " " + at.slice(11, -1) + " UTC";

function records(d: Report) {
  const rows = d.cohort.map(m => `<li>
    <a href="${m.href}">${escape(m.label)}</a>
    <div>Applied ${m.applied}${m.interview ? " · Interview " + m.interview : ""}${m.offer ? " · Offer " + m.offer : ""}</div>
  </li>`);
  return `<h3 id="applications" tabindex="-1">Applications in this group · ${rows.length}</h3>
    <ul>${rows.join("")}</ul>
    ${d.outcomes.map(o => `<h3 id="${o.key}" tabindex="-1">${o.name} records · ${o.members.length}</h3>
      ${o.members.length ? `<ul>${o.members.map(m => `<li><a href="${m.href}">${escape(m.label)}</a> · ${m[o.key]}</li>`).join("")}</ul>`
        : "<p>No matching stage recorded.</p>"}`).join("")}`;
}

function conversion(d: Report) {
  const total = d.cohort.length;
  if (!total) return `<p id="empty" role="status">No applications in this period. Conversion rates are unavailable.</p>
    <a href="/jobs/applications">Review your tracker</a>`;
  return `<div class="pair">
    <figure><figcaption>Share of ${total} ${total === 1 ? "application" : "applications"}</figcaption>
      ${d.outcomes.map(o => `<div class="bar ${o.key}" role="img"
          aria-label="${o.name} · ${o.members.length} of ${total} · ${percent(o.percent)}">
          ${o.name}<strong>${percent(o.percent)}</strong>
          <div class="track"><i style="width:${o.percent}%"></i></div>
        </div>`).join("")}
    </figure>
    <table><caption>Conversion by stage</caption>
      <thead><tr><th scope="col">Stage</th><th scope="col">Reached / applied</th><th scope="col">Rate</th></tr></thead>
      <tbody>${d.outcomes.map(o => `<tr><th scope="row"><a href="#${o.key}">${o.name}</a></th>
        <td>${o.members.length} / ${total}</td><td>${percent(o.percent)}</td></tr>`).join("")}</tbody>
    </table>
  </div>
  <p><a href="#applications">See all ${total} applications</a> · Select a stage above to see its records.</p>
  <p class="hint">Rate = attempts reaching the stage ÷ applications in the group × 100.
    Rounded to one decimal when needed. The stages can overlap. An offer alone does not imply an interview.</p>`;
}

export function progressPage(d: Report) {
  const { learning, range, next } = d;
  return page("Weekly progress", `
    <nav><a href="/account">Dashboard</a><a href="/jobs/applications">Application tracker</a>
      <a href="#learning">Learning</a><a href="#activity">Activity</a><a href="#deadlines">Deadlines</a></nav>
    <p class="hint">Self-reported activity · Data through ${instant(d.through)}</p>
    <section><h2>Application conversion</h2>
      <form method="post" action="/progress" aria-label="Application dates">
        <label>Applied from<input type="date" name="from" required max="${d.today}" value="${range.from}"></label>
        <label>Applied through<input type="date" name="to" required max="${d.today}" value="${range.to}"></label>
        <button>Update dates</button>
      </form>
      <p><a href="/progress">Last seven days</a> · Both dates included, UTC. The end date also sets the activity week.</p>
      <h3 id="period">${range.from} to ${range.to} · UTC</h3>
      <p>Each attempt counts once by its first effective Applied date. Interview and Offer count once each
        through the data timestamp, even after this period or a later rejection.</p>
      ${d.missingDates ? `<p role="status">Excluded due to incomplete tracker dates or history · ${d.missingDates}</p>` : ""}
      ${conversion(d)}
      <details><summary>What counts?</summary>
        <p>Only explicit tracker stages count. Corrections replace earlier entries and reversals remove them.
          A separately submitted repeat attempt counts again. Saved jobs, preparation, scheduled appointments,
          offer notes, local receipts and mock interviews cannot add a conversion.</p>
        <p>Recent submissions have had less time to progress. These are personal records with no hiring prediction.</p>
      </details>
    </section>
    <aside class="panel next" aria-label="Next action"><a href="${escape(next.href)}">${escape(next.action)}</a>
      <p>${escape(next.why)}</p></aside>
    <section id="learning"><h2>Weekly learning</h2>
      <p>${d.week.from} to ${d.week.to} · UTC</p>
      <p class="count">${learning.count} ${learning.count === 1 ? "task" : "tasks"} marked complete</p>
      <p>${learning.days} of 7 days with completions · ${learning.minutes} estimated minutes</p>
      <p class="hint">One mark per distinct study task across plans. Estimates reflect task sizes.
        The marks cannot establish time spent or skills mastery.</p>
      ${learning.version ? `<a href="/study/${learning.version}#history">See completion evidence</a>` :
        '<p>No plan saved yet. <a href="/study">Open weekly study plan</a></p>'}
    </section>
    <section id="activity"><h2>Activity this week</h2>
      <p>Changes logged from ${d.week.from} to ${d.week.to} UTC across all attempts and study tasks.
        The status date can differ from the recording time.</p>
      ${d.chronology.length ? `<ol>${d.chronology.map(item => `<li>
        <time datetime="${item.at}">${instant(item.at)}</time>
        <a href="${item.href}">${escape(item.label)}</a> · ${escape(item.detail)}</li>`).join("")}</ol>`
        : "<p>No changes recorded this week.</p>"}
    </section>
    <section id="deadlines"><h2>Upcoming opening deadlines</h2>
      <p>From today, ${d.today} UTC, regardless of the selected period. Tracked openings take precedence over
        bookmarks. Only pending Saved or Preparing attempts and untracked bookmarks are eligible.</p>
      ${d.deadlines.length ? `<ul>${d.deadlines.map(({ href, job }) => `<li>${job.deadline} ·
        <a href="${escape(href)}">${escape(job.title)} · ${escape(job.employer)}</a></li>`).join("")}</ul>`
        : "<p>No known upcoming deadlines.</p>"}
      <p class="hint">Excluded · ${d.unknown} unknown · ${d.past} expired</p>
    </section>
    <section id="india"><h2>Practice reviews in India</h2>
      <p>Today ${d.india} IST · Asia/Kolkata · ${d.due} due or overdue. Separate from the UTC activity week.</p>
      <a href="/study#practice-reviews">See India-local reviews</a>
    </section>
    ${d.cohort.length ? `<section><h2>Tracker evidence</h2>${records(d)}</section>` : ""}
    <script src="/account/refresh.js" defer></script>`, styles);
}
