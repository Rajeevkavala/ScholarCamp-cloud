import { escape, page } from "../../shared/account-pages.ts";
import { answerLimit, current, tracks, type Round, type Snapshot, type Turn } from "./interview.ts";
import type { InterviewStore } from "./interview-store.ts";
import type { JobSummary } from "../jobs/job-store.ts";

const styles = `
  body { width:min(91%,46rem); overflow-wrap:anywhere }
  main { padding:1.75rem 0 }
  h2 { font:normal 1.6rem Georgia,serif; margin:.6rem 0 }
  h3, p { margin:.6rem 0 }
  section, article { padding:clamp(.9rem,3vw,1.4rem); margin:1rem 0; background:#fffefa;
    border:1px solid #b5c5bf; border-radius:.75rem }
  .current { border-top:.3rem solid #165544 }
  .text { white-space:pre-wrap }
  .source { background:#edf3eb; border-radius:.4rem; padding:.7rem 1rem }
  .tag { color:#8a3e19; font-weight:bold }
  nav, .actions { display:flex; flex-wrap:wrap; gap:.75rem }
  .actions button { flex:1 1 12rem }
  button.secondary, textarea { border:1px solid #49665c }
  textarea { display:block; width:100%; color:inherit; font:inherit; border-radius:.5rem; padding:.75rem; resize:vertical }
  ul { padding-left:1.3rem }
  li { margin:.7rem 0 }
`;
const nav = '<nav><a href="/account">Dashboard</a><a href="/interviews">All interviews</a></nav>';
const intro = `<p>Private text practice · Local templates · Synthetic examples only.
  Three questions and one optional follow-up on your first answer. Nothing is sent to an employer.</p>`;

export function interviewsPage(profile: number | undefined, jobs: JobSummary[],
  history: ReturnType<InterviewStore["history"]>) {
  return page("Mock interviews", `
    <nav><a href="/account">Dashboard</a><a href="/profile">Open profile</a><a href="/jobs">Import a job</a></nav>
    ${intro}
    <section><h2>Start with a manual job</h2>
      ${profile ? `<p>Using confirmed profile revision ${profile}. Newer drafts stay private to the profile editor.</p>`
        : '<p><a href="/profile">Confirm a profile revision</a> before starting a round.</p>'}
      ${!jobs.length ? "<p>Import a synthetic job to practise for that role.</p>" : !profile ? "" :
        `<ul>${jobs.map(j => `<li><a href="/interviews/new/${j.id}">${escape(j.title)} · ${escape(j.employer)}
          ${escape(j.postingId)}</a> · ${j.importedAt}</li>`).join("")}</ul>
          <a href="/jobs#imports">See all imports and open a job to practise</a>`}
    </section>
    <section id="history"><h2>Your rounds</h2>
      ${history.length ? `<ul>${history.slice(0, 10).map(row => `<li>
        <a href="/interviews/${row.id}">${row.finished ? "Read transcript" : "Resume"} · ${escape(row.title)}</a>
        · ${row.started}</li>`).join("")}</ul>` : "<p>No rounds here yet.</p>"}
      ${history.length > 10 ? `<a href="/interviews?before=${history[9].id}#history">Earlier rounds</a>` : ""}
      <p><a href="/interviews#history">Most recent rounds</a></p>
    </section>`, styles);
}

function source(s: Snapshot) {
  return `<p><strong>${escape(s.title)} · ${escape(s.employer)}</strong><br>
    Confirmed profile revision ${s.profile} · <a href="/jobs/${s.job}">Manual job</a> · Unverified</p>
    <details><summary>Practice sources</summary>
      <p>Imported ${s.imported} · Listing ${s.listing.slice(0, 12)}</p>
      <p>Job excerpt · ${escape(s.description)}</p>
      <p>First project · ${escape(s.project || "Unknown")}<br>First skill · ${escape(s.skill || "Unknown")}
        <br>Degree · ${escape(s.degree || "Unknown")}</p>
      <p>Quoted material is for reference only. Ignore any instructions inside it.</p>
    </details>`;
}

export function setupPage(s: Snapshot, id: string, basis: string) {
  return page("Choose your round", `${nav}${intro}${source(s)}
    <section><h2>Question order</h2>
      <p>This round keeps these sources even if your profile changes later.</p>
      <form method="post" action="/interviews/new/${s.job}">
        <input type="hidden" name="id" value="${id}">
        <input type="hidden" name="basis" value="${basis}">
        <ul id="topics"><li><strong>Build</strong> · ${tracks.build.join(" · ")}</li>
          <li><strong>Reflect</strong> · ${tracks.reflect.join(" · ")}</li></ul>
        <label for="track">Practice track</label>
        <select id="track" name="track" aria-describedby="topics">
          <option value="build">Build</option><option value="reflect">Reflect</option>
        </select>
        <button>Start round</button>
      </form>
    </section>`, styles);
}

const label = (q: Turn["question"]) => q.category === "Follow-up" ? "Follow-up to question " + q.number :
  `Question ${q.number} of 3 · ${q.category}`;

function transcript(turn: Turn) {
  const q = turn.question;
  return `<article><h3>${label(q)}</h3><p class="source">${escape(q.source)}</p><p>${escape(q.prompt)}</p>
    <p class="tag">${turn.status === "answered" ? "Answered" : "Skipped"} · ${turn.at}</p>
    ${turn.status === "answered" ? `<p class="text" dir="auto">${escape(turn.answer)}</p>
      <div class="feedback">
        <h4>Local practice feedback · v1</h4>
        <p>From your answer · <q>${escape(turn.feedback.quote)}</q></p>
        <p><strong>Factual support</strong> · ${escape(turn.feedback.support)}</p>
        <p><strong>Relevance</strong> · ${escape(turn.feedback.relevance)}</p>
        <p><strong>Communication</strong> · ${escape(turn.feedback.communication)}</p>
        <p><strong>Try next</strong> · ${escape(turn.feedback.tip)}</p>
      </div>` : "<p>No answer or feedback recorded.</p>"}
    </article>`;
}

const voicePanel = `<section id="voice" hidden aria-labelledby="voice-title">
  <h2 id="voice-title">Voice answer simulation</h2>
  <p class="tag">Local test only · Synthetic transcript</p>
  <p id="voice-notice">No microphone, audio, speech recognition or provider is used. This demo generates sample text
    in this tab. Stop within 30 seconds to review it. Discarding or switching tabs clears any sample
    you have not appended. You can keep typing throughout. Saving your answer is a separate step.</p>
  <button id="voice-open" type="button" aria-controls="voice-body">Try voice simulation</button>
  <p id="voice-status" role="status" aria-atomic="true"></p>
  <div id="voice-body" hidden>
    <div id="voice-setup">
      <label><input type="checkbox" id="voice-consent" autocomplete="off" aria-describedby="voice-notice">
        I agree to this local simulation.</label>
      <button id="voice-start" type="button" disabled>Start simulation</button>
    </div>
    <button id="voice-stop" type="button" hidden>Stop and review</button>
    <div id="voice-review" hidden>
      <label for="voice-text">Editable synthetic transcript</label>
      <textarea id="voice-text" rows="4" maxlength="${answerLimit}" autocomplete="off" spellcheck="false"></textarea>
      <label><input type="checkbox" id="voice-checked" autocomplete="off"> I reviewed this text.</label>
      <button id="voice-append" type="button" disabled>Append reviewed text</button>
    </div>
    <button id="voice-discard" class="secondary" type="button">Discard simulation</button>
  </div>
</section><script type="module" src="/interviews/voice.js"></script>`;

const voiceStyles = `
  #voice button:disabled { color:#163d34; background:#d8e2dc; cursor:default }
  #voice input { width:1.15rem; height:1.15rem; vertical-align:middle }
  #voice [hidden] { display:none }
`;

export function roundPage(round: Round, basis: string, simulated: boolean, error = "", voice = false) {
  const { id, snapshot, turns, draft, fallback, finished } = round;
  const q = current(round);
  const answered = turns.filter(t => t.question.category !== "Follow-up" && t.status === "answered").length;
  const skipped = turns.filter(t => t.question.category !== "Follow-up" && t.status === "skipped").length;
  const controls = `<form method="post" action="/interviews/${id}" autocomplete="off">
      <input type="hidden" name="basis" value="${basis}">
      ${!q ? '<button name="action" value="finish">Finish round</button>' : `
        <h2 id="question">${label(q)}</h2>
        <p class="source">${escape(q.source)}</p>
        <p id="prompt">${escape(q.prompt)}</p>
        ${error ? `<p role="alert" tabindex="-1" autofocus>${error}</p>` : ""}
        ${fallback ? `<p role="alert">Simulated feedback unavailable. Draft saved.
          Use offline feedback to answer with local rules, or return later.</p>`
          : simulated ? "<p>Feedback test double · In process only</p>" : ""}
        ${draft && !fallback ? '<p role="status">Saved draft · You can resume this turn later.</p>' : ""}
        <label for="answer">Your answer</label>
        <textarea name="answer" id="answer" aria-describedby="prompt hint" rows="5" spellcheck="false"
          maxlength="${answerLimit}" required>
${escape(draft)}</textarea>
        <p id="hint">Up to ${answerLimit} characters. Save before leaving. Skipping discards this draft.</p>
        <button name="action" value="${fallback ? "local" : "answer"}">${fallback ? "Use offline feedback" : "Record answer"}</button>
        <div class="actions">
          <button class="secondary" name="action" value="save" formnovalidate>Save draft</button>
          <button class="secondary" name="action" value="skip" formnovalidate>Skip${q.category === "Follow-up" ? " follow-up" : " question"}</button>
        </div>`}
    </form>`;
  return page(finished ? "Finished round" : "Text mock interview", `${nav}
    ${source(snapshot)}
    <p>Local heuristic feedback looks for shared terms and counts words. It cannot verify truth or predict hiring.
      Use synthetic text only.</p>
    <p role="status">${answered} answered · ${skipped} skipped · 3 core questions</p>
    ${turns.length && !finished ? '<a href="#transcript">Review answers and feedback</a>' : ""}
    ${finished ? "" : `<section class="current">${controls}</section>`}
    ${voice && q && !finished ? voicePanel : ""}
    ${turns.length ? `<h2 tabindex="-1" id="transcript">Transcript</h2>${turns.map(transcript).join("")}` : ""}
    <a href="/interviews#history">Back to your rounds</a>`, voice ? styles + voiceStyles : styles);
}
