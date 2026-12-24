import { randomUUID } from "node:crypto";
import { page, escape } from "../../shared/account-pages.ts";
import { digest } from "../jobs/job.ts";
import { difficulties, questions, source, topics, views, type Question } from "./placement.ts";
import { initial, type Attempt, type Change, type Progress } from "./placement-store.ts";

export const css = `
  body { width:min(91%,46rem); overflow-wrap:anywhere }
  main { padding:1.75rem 0 }
  h2 { font:normal 1.55rem Georgia,serif; margin:.6rem 0 }
  p { margin:.6rem 0 }
  nav, .filters { display:flex; flex-wrap:wrap; align-items:end; gap:.85rem }
  .filters label { min-width:0; flex:1 1 10rem; margin:.25rem 0 }
  section, article { margin:1rem 0; padding:clamp(.85rem,3vw,1.3rem); border-radius:.75rem;
    border:1px solid #b5c5bf; background:#fffefa }
  input { display:block; width:100%; min-width:0; border:1px solid #49665c; border-radius:.45rem;
    background:white; color:inherit; padding:.6rem; font:inherit }
  .tag { font-weight:bold; color:#8a3e19 }
  ol, ul { padding-left:1.4rem }
  li { margin:.65rem 0 }
  .prompt { font-size:1.15rem }
  .result { border-left:.3rem solid #165544 }
  button.secondary { border:1px solid #49665c }
`;
const home = "/placement";
const url = (id: string) => home + "/" + id;
const nav = `<nav><a href="/account">Dashboard</a><a href="/study#practice-reviews">Weekly study plan</a>
  <a href="/placement/track">Company prep track</a></nav>`;
const tag = (q: Question) => `${topics[q.topic]} · ${difficulties[q.difficulty]}`;

export function reviewPanel(items: Progress[], today: string) {
  const dates = items.filter(item => item.due).sort((a, b) => a.due.localeCompare(b.due));
  return `<section id="practice-reviews"><h2>Placement reviews</h2>
    <p>India dates · Asia/Kolkata · Today ${today}. These reviews are separate from UTC tasks and minute limits.</p>
    ${dates.length ? `<ul>${dates.map(item => {
      const q = questions.find(q => q.id === item.question);
      return q ? `<li><a href="${url(q.id)}">${escape(q.title)}</a> · ${dateLabel(item.due, today)}</li>` : "";
    }).join("")}</ul>` : "<p>No placement reviews scheduled.</p>"}
    <a href="/placement">Placement practice</a> · <a href="/placement?view=due">Review due questions</a>
    <p><a href="/placement/track#calendar">Company prep in spare minutes</a> · View suggestions alongside these reviews.</p>
    </section>`;
}

export function dateLabel(date: string, today: string) {
  if (!date) return "No review scheduled";
  return `${date < today ? "Overdue" : date === today ? "Due today" : "Review on"} · ${date} IST`;
}

type Filters = { topic: string; difficulty: string; view: keyof typeof views };
export function options(values: Record<string, string>, current: string) {
  return Object.entries(values).map(([key, text]) =>
    `<option value="${key}"${key === current ? " selected" : ""}>${text}</option>`).join("");
}

function status(item: Progress) {
  const wrong = item.attempts - item.correct;
  const label = !item.attempts ? "Unanswered" : item.lastRight ? "Latest correct" : "Needs revision";
  return `${label} · Attempts ${item.attempts} · Mistakes ${wrong}${item.bookmark ? " · Bookmarked" : ""}`;
}

export function bankPage(filters: Filters, scores: Progress[], today: string) {
  const items = questions.map(q => ({ q, item: scores.find(s => s.question === q.id) ?? initial(q.id) }));
  const matches = items.filter(({ q, item }) => {
    if ((filters.topic && filters.topic !== q.topic) || (filters.difficulty && filters.difficulty !== q.difficulty)) return false;
    switch (filters.view) {
      case "bookmarks": return !!item.bookmark;
      case "mistakes": return item.correct < item.attempts;
      case "revision": return !!item.due;
      case "due": return !!item.due && item.due <= today;
      case "all": return true;
    }
  });
  const attempted = items.filter(i => i.item.attempts).length;
  const completed = items.filter(i => i.item.correct).length;
  const total = items.reduce((n, i) => n + i.item.attempts, 0);
  return page("Placement practice", `${nav}
    <p>${source}. Short answers only. No code is run.</p>
    <section id="totals"><h2>All topics</h2><strong>${completed} of ${items.length} completed</strong>
      <p>Distinct questions answered · ${attempted} · Total attempts · ${total}</p>
      <p>One correct answer completes a question once. The Mistakes view keeps every question you have missed,
        even after a correct retry. These totals cover the whole set.</p>
      <p>Review dates · Asia/Kolkata (IST) · Today ${today}</p></section>
    <form method="get" action="/placement"><div class="filters">
      <label>Topic<select id="topic" name="topic">${options({ "": "All topics", ...topics }, filters.topic)}</select></label>
      <label>Difficulty<select id="difficulty" name="difficulty">${options({ "": "All levels", ...difficulties }, filters.difficulty)}</select></label>
      <label>View<select id="view" name="view">${options(views, filters.view)}</select></label>
    </div><button>Filter questions</button></form>
    <h2>Questions (${matches.length})</h2>
    ${matches.length ? "" : '<p role="status">No questions match these filters.</p>'}
    <a href="/placement">Clear filters</a>
    ${matches.map(({ q, item }) => `<article><span class="tag">${tag(q)}</span>
      <h2><a href="${url(q.id)}">${escape(q.title)}</a></h2>
      <p>${status(item)}</p><p>${dateLabel(item.due, today)}</p></article>`).join("")}`, css);
}

export type Form = { session: string; question: string; revision: number };
export function basis(view: Form, action: string, request: string) {
  return digest(["placement", view.session, view.question, view.revision, action, request]);
}

function form(view: Form, action: Change["action"], label: string, content = "") {
  const request = randomUUID();
  return `<form method="post" action="${url(view.question)}" autocomplete="off">
    <input type="hidden" name="action" value="${action}">
    <input type="hidden" name="revision" value="${view.revision}">
    <input type="hidden" name="request" value="${request}">
    <input type="hidden" name="basis" value="${basis(view, action, request)}">
    ${content}<button${content ? "" : ' class="secondary"'}>${label}</button></form>`;
}

function prompt(q: Question) {
  return `${nav}<p><a href="/placement">All practice questions</a></p>
    <p class="tag">${tag(q)}</p><p>${source}</p><p class="prompt">${escape(q.prompt)}</p>`;
}

export function answerPage(q: Question, item: Progress, view: Form, error = "") {
  const retry = item.attempts > 0;
  const numeric = q.format === "number";
  return page(escape(q.title), `${prompt(q)}
    ${error ? `<p role="alert" tabindex="-1" autofocus>${escape(error)}</p>` : ""}
    <section><h2>${retry ? "New attempt" : "Try this question"}</h2>
      ${form(view, retry ? "retry" : "answer", retry ? "Submit another attempt" : "Submit answer", `
        <label for="response">Your answer</label>
        <p id="format">${numeric ? "Use 1–8 digits without units." : "Use 1–20 English letters without spaces. Case is ignored."}
        Enter a fictional exercise answer only.</p>
        <input id="response" name="response" required aria-describedby="format" maxlength="${numeric ? 8 : 20}"
          ${numeric ? 'inputmode="numeric" pattern="[0-9]{1,8}"' : 'pattern="[A-Za-z]{1,20}"'}>`)}
      <p>Each submitted answer is saved. A mistake sets a review for tomorrow in India.
        A correct answer clears the date. No alerts are sent.</p></section>
    ${retry ? `<a href="${url(q.id)}">Cancel retry</a>` : bookmark(view, item)}`, css);
}

export function bookmark(view: Form, item: Progress, title = "") {
  return item.bookmark ? form(view, "unbookmark", "Remove bookmark" + title)
    : form(view, "bookmark", title ? "Bookmark" + title : "Bookmark question");
}

export function resultPage(q: Question, item: Progress, view: Form, history: Attempt[],
  solution: { answer: string; explanation: string }, today: string) {
  const selected = history[0];
  return page(escape(q.title), `${prompt(q)}
    <section class="result" id="result"><h2>Attempt ${selected.ordinal} · ${selected.right ? "Correct" : "Incorrect"}</h2>
      <p>Your answer · ${escape(selected.response)}</p>
      <p>Correct answer · <strong>${escape(solution.answer)}</strong></p>
      <p>${escape(solution.explanation)}</p>
      <a href="${url(q.id)}/retry">Try again</a></section>
    <section><h2>Current question status</h2><p>${status(item)}</p>
      <p id="date">${dateLabel(item.due, today)}</p>
      <p>Dates use Asia/Kolkata (IST). Today is ${today}. No notifications or changes to your UTC plan.</p>
      ${form(view, "schedule", item.due ? "Reschedule review" : "Schedule review", `
        <label for="due">Review date in India</label>
        <input type="date" id="due" name="due" required min="${today}" max="2099-12-31"
          value="${item.due && item.due >= today ? item.due : today}">`)}
      ${item.due ? form(view, "clear", "Clear review date") : ""}
      ${bookmark(view, item)}</section>
    <section id="attempts"><h2>Attempt history</h2>
      <p>Showing this attempt and up to ten earlier ones. Times are UTC.</p>
      <ol>${history.map(a => `<li><a href="${url(q.id)}/attempt/${a.id}">Attempt ${a.ordinal} · ${a.right ? "Correct" : "Incorrect"}</a>
        · ${escape(a.response)} · ${a.at}</li>`).join("")}</ol>
      <a href="${url(q.id)}">Open latest attempt</a></section>`, css);
}
