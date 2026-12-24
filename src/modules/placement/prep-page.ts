import { randomUUID } from "node:crypto";
import { escape, page } from "../../shared/account-pages.ts";
import { digest } from "../jobs/job.ts";
import { bookmark, css, dateLabel, options } from "./placement-page.ts";
import { difficulties, questions, source, topics, type Question } from "./placement.ts";
import { areaKeys, areaOf, areas, costs, path, progressions, sourceId,
  type calendar, type Item, type progress, type Track } from "./prep-track.ts";

const styles = css + `
  textarea { font:inherit; width:100%; resize:vertical; padding:.65rem; color:inherit; border:1px solid #49665c; border-radius:.45rem }
  .weights { display:grid; gap:.75rem; grid-template-columns:repeat(auto-fit,minmax(min(100%,11rem),1fr)) }
  .weights label { margin-top:.6rem }
  .weights input { margin-top:.35rem }
  .provenance { border-left:.25rem solid #165544; padding-left:1rem }
  progress { width:100%; accent-color:#165544 }
  h3 { margin:.6rem 0 }
`;
const intro = `<nav><a href="/placement">Placement practice</a><a href="/study">Weekly study plan</a></nav>
  <p class="provenance"><strong>Illustrative track · Fictional employer</strong><br>
    ${source} · ${sourceId}. No actual employer questions or hiring criteria.</p>`;
const url = (item: Item) => "/placement/" + item.q.id;
const practice = (item: Item) => url(item) + (item.score.attempts ? "/retry" : "");
const title = (item: Item) => escape(item.q.title);
export const views = { all: "All active exercises", bookmarks: "Bookmarks", ready: "Next eligible" };
export type Filter = { difficulty: string; view: keyof typeof views };
const attemptsLabel = (n: number) => n === 1 ? "1 attempt" : n + " attempts";

const retryTips: Record<Question["topic"], string> = {
  dsa: "Draw the stack after each operation and check which entries remain.",
  aptitude: "List the price after each change and check the order of operations.",
  reasoning: "Sketch four positions and check each condition against your arrangement.",
  verbal: "Identify the subject before choosing the verb form.",
  dbms: "Record the attributes available after each pass over the dependencies.",
  os: "Trace the ready queue and remaining times at each turn.",
  networks: "Write the units beside each conversion before doing the division.",
  oop: "Compare the method declarations and identify what the subclass changes.",
  sql: "Work out each count separately before adding them.",
  cs: "Draw eight bit positions and follow each shift in turn.",
};

function evidence(item: Item) {
  const { attempts, correct, lastRight } = item.score;
  if (!attempts) return "No attempts yet. No evidence to assess.";
  const missed = attempts - correct;
  const next = !lastRight ? "Latest attempt missed. " + retryTips[item.q.topic]
    : missed ? "Latest attempt correct after earlier mistakes." : "Latest attempt correct.";
  return `${missed} missed in ${attemptsLabel(attempts)}. ${next}`;
}

function schedule({ week, waiting }: ReturnType<typeof calendar>) {
  return `<section id="calendar"><h2>Spare minutes · UTC</h2>
    <p>Suggestions use the approved week's remaining time after marked tasks, open tasks and today's
      practice estimates. Allow 10 minutes per Foundation attempt and 15 per Intermediate attempt.
      Today's time includes retries and items later retired from the track.
      These suggestions do not change your saved plan.</p>
    ${week.length ? `<ol>${week.map(day => `<li><strong>${day.date} · ${day.limit} min limit</strong>
      <br>${day.marked} marked · ${day.reserved} on plan · ${day.used} practice · ${day.minutes} suggested
      ${day.items.length ? `<ul>${day.items.map(i => `<li><a href="${practice(i)}">${title(i)}</a>
        · ${i.score.due ? "Review" : "Practice"} · ${costs[i.q.difficulty]} min</li>`).join("")}</ul>` : ""}
    </li>`).join("")}</ol>` : '<p><a href="/study">Approve a week</a> to see suggested dates.</p>'}
    ${waiting.length ? `<p>Waiting for time · ${waiting.map(title).join(", ")}. Adjust limits or replan in
      <a href="/study">your weekly plan</a>.</p>` : ""}
    <p>India review dates stay fixed. Future reviews wait until the first UTC day starting after they open.
      Reviews already due can use remaining time today. Each exercise appears at most once in this schedule.</p></section>`;
}

export function prepPage(track: Track, report: ReturnType<typeof progress>, week: ReturnType<typeof calendar>,
  filter: Filter, session: string, todayIST: string) {
  const { active, retired, ready, reviews, resume, done, weighted } = report;
  const { edition, progression } = track.definition;
  const shown = active.filter(i => (!filter.difficulty || filter.difficulty === i.q.difficulty) &&
    (filter.view === "all" || (filter.view === "bookmarks" ? i.score.bookmark : ready.includes(i) || (i.score.due && i.score.due <= todayIST))));
  return page("Fernbridge Works · Graduate engineer", `${intro}
    <p>Prepare for a fictional graduate role supporting a dispatch system. Practise ordering tasks, tracing programs and reasoning about stored data.</p>
    <nav><a href="#exercises">Exercises</a><a href="#reviews">Revision queue</a>
      <a href="#calendar">Spare minutes</a><a href="${path}/edit">Edit track</a></nav>
    <section id="completion"><h2>${done} of ${active.length} completed</h2>
      <p>Local edition ${edition} · Revision ${track.revision} · ${progressions[progression]}</p>
      <p>One correct attempt on an active ID counts once, including earlier placement practice.
        A later miss can still need review. This measures practice only.</p>
      ${resume ? `<a href="${practice(resume)}">Resume · ${title(resume)}</a>`
        : done === active.length ? "<strong>Current track complete.</strong>" : "<p>Next up after your scheduled review.</p>"}
      <p>The sequence guides new work. Due reviews come first. You can still practise independently.
        See spare minutes for dates within your budget.</p>
    </section>
    <section id="topics"><h2>Weighted completion · ${weighted.toFixed(1)}%</h2>
      <p>Multiply each topic’s weight by the fraction completed, then add the results. Misses describe these attempts only.</p>
      ${report.topics.map(t => `<h3>${areas[t.area]} · ${t.weight}% weight</h3>
        <progress aria-label="${areas[t.area]} completed" value="${t.done}" max="${t.total}"></progress>
        <p>${t.done} of ${t.total} complete · ${t.attempts ? `${t.misses} missed in ${attemptsLabel(t.attempts)}` : "No attempts yet"}</p>`).join("")}
    </section>
    <section id="reviews"><h2>Revision queue (${reviews.length})</h2>
      <p>Today ${todayIST} · Asia/Kolkata (IST). These are your existing placement reviews for active questions.
        A miss sets tomorrow's date. A correct retry clears it.</p>
      ${reviews.length ? `<ol>${reviews.map(i => `<li><strong>${dateLabel(i.score.due, todayIST)}</strong><br>
        <a href="${practice(i)}">Review · ${title(i)}</a> · <a href="${url(i)}#date">Manage date</a>
        <p>${evidence(i)}</p></li>`).join("")}</ol>` : "<p>No active reviews.</p>"}
    </section>
    <section id="exercises"><h2>Exercises in track order</h2>
      <p>Reviews take priority when due. Filters affect this list only.</p>
      <form action="${path}" method="get"><div class="filters">
        <label>Difficulty<select id="difficulty" name="difficulty">${options({ "": "All levels", ...difficulties }, filter.difficulty)}</select></label>
        <label>Show<select id="view" name="view">${options(views, filter.view)}</select></label>
      </div><button>Filter exercises</button></form><a href="${path}">Clear filters</a>
      ${!shown.length ? '<p role="status">No exercises match these filters.</p>' : ""}
      ${shown.map(i => {
        const { q, score } = i;
        const state = score.correct ? "Complete" : score.due ? "In revision queue" : ready.includes(i) ? "Next eligible" : "Later in track";
        return `<article><span class="tag">${state} · ${topics[q.topic]} · ${difficulties[q.difficulty]}</span>
          <h3><a href="${url(i)}">${title(i)}</a></h3>
          <p>${areas[areaOf(q)]} · ${costs[q.difficulty]} min</p>
          <p>${evidence(i)}</p>
          ${score.attempts ? `<a href="${url(i)}#date">Set or change review</a> · <a href="${url(i)}#attempts">Attempt history</a>` : ""}
          ${bookmark({ session, question: q.id, revision: score.revision }, score, " · " + title(i))}</article>`;
      }).join("")}</section>
    ${schedule(week)}
    ${retired.length ? `<section id="retired"><h2>Retired from this track</h2>
      <p>Earlier attempts and reviews stay in placement practice. These items no longer count toward completion.</p>
      <ul>${retired.map(i => `<li>${title(i)} · ${attemptsLabel(i.score.attempts)}
        ${i.score.attempts ? `· <a href="${url(i)}#attempts">View history</a>` : ""}</li>`).join("")}</ul></section>` : ""}`,
    styles);
}

export function editBasis(session: string, revision: number, request: string) {
  return digest([path, session, revision, request, sourceId]);
}

export function editPage(track: Track, session: string, error?: string, input?: Record<string, string>) {
  const { definition: def, revision } = track;
  const request = randomUUID();
  const hidden = { action: "edit", request, revision, basis: editBasis(session, revision, request), source: sourceId };
  return page("Edit Fernbridge Works prep", `${intro}<p><a href="${path}">Return to track</a> · Revision ${revision}</p>
    ${error ? `<p role="alert" tabindex="-1" autofocus>${escape(error)}</p>` : ""}
    <section><h2>Exercise directory</h2>
      <ul>${questions.map(q => `<li><strong>${q.id}</strong> · ${escape(q.title)}<br>${areas[areaOf(q)]} · ${difficulties[q.difficulty]}</li>`).join("")}</ul>
    </section>
    <section><h2>Your private sequence</h2>
      <form method="post" action="${path}/edit" autocomplete="off">
        ${Object.entries(hidden).map(([key, value]) => `<input type="hidden" name="${key}" value="${value}">`).join("")}
        <label for="order">Exercise IDs in order</label>
        <p id="hint">Separate IDs with spaces. Put Foundation first. Omit an ID to retire it without deleting its history.</p>
        <textarea rows="4" id="order" name="order" required maxlength="160" aria-describedby="hint">${escape(input?.order ?? def.order.join(" "))}</textarea>
        <label for="progression">Progression</label>
        <select id="progression" name="progression">${options(progressions, input?.progression ?? def.progression)}</select>
        <h3>Topic weights</h3><p>Whole percentages must total 100. Use zero only for topics with no exercises.</p>
        <div class="weights">${areaKeys.map(key => `<label>${areas[key]} (%)
          <input id="${key}" name="${key}" type="number" min="0" max="100" required value="${escape(input?.[key] ?? String(def.weights[key]))}"></label>`).join("")}</div>
        <label for="edition">Local edition (two digits)</label>
        <p>Changing this label keeps the original exercise credits and fictional employer notice.</p>
        <input id="edition" name="edition" inputmode="numeric" pattern="[0-9]{2}" maxlength="2" required value="${escape(input?.edition ?? def.edition)}">
        <button>Save track</button>
      </form></section>`, styles);
}
