import { randomUUID } from "node:crypto";
import { escape, page } from "../../shared/account-pages.ts";
import { digest } from "../jobs/job.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import { catalog, roles, topics, type Lesson, type Role } from "./study-catalog.ts";
import { available, budgetKeys, choices, evidenceFor, summary, type Plan } from "./study.ts";
import type { StudyStore, Version } from "./study-store.ts";
import type { Progress } from "../placement/placement-store.ts";
import { reviewPanel } from "../placement/placement-page.ts";

const css = `
  body { width:min(91%,52rem); overflow-wrap:anywhere }
  main { padding:1.75rem 0 }
  h2 { font:normal 1.6rem Georgia,serif; margin:.6rem 0 }
  h3, p { margin:.55rem 0 }
  section, fieldset { min-width:0; margin:1rem 0; padding:clamp(.85rem,3vw,1.4rem);
    border:1px solid #b5c5bf; border-radius:.75rem; background:#fffefa }
  legend, summary { font-weight:bold }
  summary { cursor:pointer }
  nav, .actions, .days { display:flex; flex-wrap:wrap; gap:.75rem; align-items:end }
  .days label { flex:1 1 7rem; min-width:0 }
  .actions form { flex:1 1 12rem }
  button.secondary { border:1px solid #49665c }
  label { margin:.8rem 0 .3rem }
  input:not([type=checkbox]) { width:100%; min-width:0; color:inherit; background:white; font:inherit;
    border:1px solid #49665c; border-radius:.45rem; padding:.6rem }
  input[type=checkbox] { width:1.15rem; height:1.15rem; vertical-align:middle }
  .task, li { margin-top:.85rem; border-top:1px solid #cfd8cb; padding-top:.75rem }
  .tag { color:#8a3e19; font-weight:bold }
  ol { padding-left:1.4rem }
`;
type Action = "approve" | "complete" | "skip" | "replan";
export type Form = { session: string; base: string; today: string; profile: number; role: Role };
export function basis(view: Form, request: string, action: Action, task: string) {
  return digest([catalog, view.session, view.base, view.today, view.profile, view.role, request, action, task]);
}

function form(view: Form, action: Action, button: string, task = "", content = "") {
  const request = randomUUID();
  const hidden = { role: view.role, request, action, task, basis: basis(view, request, action, task) };
  return `<form method="post" action="/study${view.base ? "/" + view.base : ""}">
    ${Object.entries(hidden).map(([key, value]) => `<input type="hidden" name="${key}" value="${value}">`).join("")}
    ${content}<button${action === "skip" ? ' class="secondary"' : ""}>${button}</button></form>`;
}

function setup(view: Form, profile: ReturnType<ProfileStore["confirmed"]>, prior?: Plan) {
  const role = roles[view.role];
  const keep = prior?.profile === view.profile && prior.role === view.role;
  const inputs = evidenceFor(view.role, profile).map(item => {
    const key = item.skill;
    const current = keep ? prior?.evidence.find(e => e.skill === key)?.choice : "unknown";
    return `<fieldset><legend>${topics[key].name}</legend>
      <p>${topics[key].why}</p><p id="source_${key}">${item.source}</p>
      <label for="skill_${key}">My assessment · ${topics[key].name}</label>
      <select id="skill_${key}" name="skill_${key}" aria-describedby="source_${key}">
      ${Object.entries(choices).map(([value, text]) =>
        `<option value="${value}"${current === value ? " selected" : ""}>${text}</option>`).join("")}</select></fieldset>`;
  }).join("");
  const start = prior?.start && prior.start >= view.today ? prior.start : view.today;
  return `<section id="settings"><h2>Choose a target</h2>
    <form method="get" action="/study">
      <label for="role">Role</label><select id="role" name="role">${Object.entries(roles).map(([value, r]) =>
        `<option value="${value}"${view.role === value ? " selected" : ""}>${r.title}</option>`).join("")}</select>
      <button>Review target</button></form>
    <h2>${role.title} · check three skills</h2>
    <p>${profile ? "Confirmed profile P" + profile.revision : "No confirmed profile"} · ${catalog}</p>
    <p>Only a gap you confirm adds tasks. A missing entry leaves ability unknown. A listed level is self-reported.
      Correct your choices here or <a href="/profile">update your profile</a>. Planner choices stay separate.</p>
    ${form(view, "approve", "Approve seven-day plan", "", `${inputs}
      <h3>Time available</h3>
      <label for="start">First date (UTC)</label>
      <input id="start" name="start" type="date" value="${start}" min="2000-01-01" max="2099-12-31" required>
      <p>Day 1 is the first date. Use 0–480 minutes per day. Set all seven to zero to pause.</p>
      <div class="days">${budgetKeys.map((key, i) => `<label>Day ${i + 1} (min)
        <input id="${key}" name="${key}" type="number" min="0" max="480" step="1" required value="${prior?.minutes[i] ?? 45}"></label>`).join("")}</div>
      <label><input type="checkbox" name="approve" value="yes" required> I approve these gaps and time limits for ${role.title}.</label>`)}
    </section>`;
}

function taskCard(unit: Lesson, plan: Plan, view?: Form) {
  const topic = topics[unit.skill];
  const label = topic.name + " · " + unit.step;
  const active = view && available(plan, unit, view.today);
  return `<article class="task" id="lesson-${unit.skill}-${unit.step}"><h3>${label}</h3>
    <p class="tag">${unit.minutes} min · ${unit.level}</p><p>${unit.objective}</p>
    <p>Confirmed gap · ${topic.why}</p>
    ${plan.skipped.includes(unit.id) ? "<strong>Skipped · waiting for replan</strong>" : ""}
    ${active ? `<div class="actions">${form(view, "complete", "Complete " + label, unit.id)}
      ${form(view, "skip", "Skip " + label, unit.id)}</div>` : ""}</article>`;
}

function week(version: Version, today: string, view?: Form) {
  const { plan, revision, at, reason } = version;
  const { week, backlog, done, total } = summary(plan);
  const paused = !plan.minutes.some(Boolean);
  const missed = plan.slots.filter(slot => slot.date < today).length;
  const upcoming = week.filter(d => d.date >= today).flatMap(d => d.scheduled);
  const milestone = upcoming.find(t => t.step === "Build") ?? upcoming[0];
  const reviews = upcoming.filter(t => t.step === "Review").length;
  const goal = !total ? "No confirmed gaps. Review the three skills below."
    : paused ? "Paused · your completion history is retained."
    : done === total ? "All approved tasks marked complete."
    : milestone ? `${topics[milestone.skill].name} · ${milestone.objective}`
    : "No tasks fit the remaining days. Adjust your limits or replan.";
  return `<section id="progress"><h2>${roles[plan.role].title} · ${plan.start} to ${week[6].date}</h2>
    <p>Plan V${revision} · ${at} · ${plan.catalog}</p><p>${escape(reason)}</p>
    <h3>Weekly milestone</h3><p>${goal}</p>
    <p>Remaining on the calendar · ${upcoming.length} tasks · ${reviews} reviews included</p>
    <p><strong>${done} of ${total} approved tasks complete</strong> across all dates, including backlog in the total.
      This counts your marks only. It measures neither mastery nor hiring readiness.</p>
    <p>${plan.profile ? "Confirmed profile P" + plan.profile : "No confirmed profile"} · student decisions</p>
    ${plan.evidence.map(e => `<p>${topics[e.skill].name} · ${e.source} · ${choices[e.choice]}</p>`).join("")}
    <p>Role order sets priority. Work through each skill in order. Review starts on a later UTC day after Build.
      Today's next task for each skill has controls. Skipping puts dependent tasks on hold.</p>
    <p>${missed} missed · ${backlog.length} in backlog. Replanning reconsiders skipped and missed tasks,
      rolls an earlier start to today and keeps weekday limits.</p>
    ${view ? form(view, "replan", "Replan unfinished tasks") : ""}
    </section>
    <h2>Seven days · UTC</h2>
    <p>Today is ${today}. Previously marked tasks use their original estimated minutes.
      Lower limits apply to remaining work only.</p>
    ${week.map(d => `<section class="day"><h2>${d.date}${d.date === today ? " · Today" : d.date < today ? " · Elapsed" : ""}</h2>
      <p>${d.minutes} min ${d.date < today ? "missed" : "scheduled"} · ${d.limit} min limit · ${d.spent} min previously marked across targets</p>
      ${d.scheduled.map(unit => taskCard(unit, plan, view)).join("")}</section>`).join("")}
    <section><h2>Backlog (${backlog.length})</h2>
      <p>Unscheduled tasks wait for enough time, an earlier step or a replan. Review time counts in full.</p>
      ${backlog.map(unit => taskCard(unit, plan)).join("")}</section>
    <section id="history"><h2>Completion history (${plan.completed.length})</h2>
      <p>Completed exercises stay complete across targets when the task is identical.</p>
      <ol>${[...plan.completed].reverse().map(c => `<li><strong>${topics[c.lesson.skill].name} · ${c.lesson.step}</strong>
        · ${c.lesson.minutes} min · ${c.at}<p>${c.lesson.objective}</p>
        ${roles[c.role].title} · ${c.profile ? "P" + c.profile : "No confirmed profile"} · ${c.evidence.source} · Confirmed gap</li>`).join("")}</ol>
    </section>`;
}

export function studyPage(view: Form, profile: ReturnType<ProfileStore["confirmed"]>,
  version: Version | undefined, recent: ReturnType<StudyStore["recent"]>, reviewing: boolean,
  practice: Progress[], localDay: string) {
  const old = version && version.id !== recent[0]?.id;
  const stale = version && version.plan.profile !== view.profile;
  return page("Weekly study plan", `<nav><a href="/account">Dashboard</a><a href="/study">Current plan</a>
      ${old ? "" : '<a href="#settings">Change target or minutes</a>'}
      ${version && !reviewing ? '<a href="#history">Completion history</a>' : ""}</nav>
    ${old ? '<p role="status">Earlier plan · read only. Dates reflect the saved revision.</p>'
      : stale ? '<p role="alert">Confirmed profile changed. Review your gaps and approve a fresh week before continuing.</p>'
      : reviewing ? '<p role="status">Review only. Your saved week stays unchanged until approval.</p>' : ""}
    ${version && !reviewing ? week(version, old ? version.at.slice(0, 10) : view.today, old || stale ? undefined : view) : ""}
    ${old ? "" : reviewPanel(practice, localDay)}
    ${old ? "" : setup(view, profile, version?.plan)}
    ${recent.length ? `<section><h2>Recent changes</h2><ol>${recent.map(e => `<li>
      <a href="/study/${e.id}">Open plan V${e.revision}</a> · ${e.at}<p>${escape(e.reason)}</p></li>`).join("")}</ol></section>` : ""}`, css);
}
