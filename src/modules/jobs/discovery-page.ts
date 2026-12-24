import { escape, page } from "../../shared/account-pages.ts";
import {
  ageDays, criteria as activeCriteria, expired, names, options, pageSize, queryString, root, views,
  type Filters, type Input, type Opportunity, type Results,
} from "./discovery.ts";
import { leverSource, opening } from "../../integrations/job-feeds/lever.ts";
import { styles } from "./job-page.ts";

const css = styles + `
  body { width: min(92%, 72rem); }
  main { padding-top: 1.2rem; }
  nav, .tools, .tabs { display: flex; align-items: center; flex-wrap: wrap; gap: .6rem 1rem; }
  .tabs { margin: 1rem 0; border-bottom: 1px solid #bfd1c7; }
  .tabs a { text-decoration: none; padding: .6rem .1rem; }
  [aria-current] { box-shadow: inset 0 -3px #165544; font-weight: 700; }
  .layout { grid-template-columns: minmax(17rem, 1fr) minmax(0, 2fr); }
  .panel { background: #eff5ee; }
  input, select { padding: .55rem; }
  select { min-width: 0; }
  summary { margin-top: .7rem; }
  .tools { justify-content: space-between; margin-top: 1rem; }
  article .tools:first-child, #results .tools:first-child { margin-top: 0; }
  button { width: auto; padding: .65rem 1.1rem; }
  h2 { font-size: 1.7rem; }
  h3 { font: 1.5rem/1.25 Georgia, serif; margin: .6rem 0 .2rem; }
  h3 a { text-decoration-thickness: 1px; text-underline-offset: .2em; }
  article p { margin: .35rem 0; }
  .facts { display: grid; gap: .5rem 1rem; grid-template-columns: repeat(2, minmax(0, 1fr)); }
  dt { margin: 0; font-size: .9rem; color: #456256; }
  dd { margin: 0; }
  .source { font-size: .9rem; border-top: 1px solid #d2dfd5; padding-top: .7rem; }
  .source span { white-space: pre-wrap; }
  .saved { color: #165544; font-weight: 700; }
  #bookmark { padding: .25rem .6rem; margin: 0; border-radius: .3rem; }
  #bookmark:not(.saved) { background: #ecefe9; }
  .expired { font-weight: 700; color: #91280f; }
  .detail { margin: 1.2rem 0; max-width: 49rem; }
  #results { min-width: 0; scroll-margin-top: .7rem; }
  #loading { position: fixed; inset: auto 4% .5rem; border: 1px solid #165544; border-radius: .6rem; }
  @media (max-width: 48rem) {
    .layout { grid-template-columns: minmax(0, 1fr); gap: .2rem; }
    .tabs { gap: 1rem; font-size: .95rem; }
    .facts { gap: .5rem; }
    h1 { font-size: 2rem; }
  }
`;

const loading = `<p id="loading" role="status" hidden></p><script src="${root}/status.js" defer></script>`;
const url = (f: Filters) => escape(root + queryString(f));

function filterForm(f: Filters) {
  function field(key: Input, attrs = "") {
    const value = f[key] ?? "";
    const values = options[key];
    const any = key === "currency" || key === "period" ? "" : '<option value="">Any</option>';
    const control = values
      ? `<select name="${key}" id="${key}">${any}${values.map(v =>
        `<option value="${v}"${v === value ? " selected" : ""}>${key === "age" ? (v === "1" ? "Today" : v + " days") : v}</option>`).join("")}</select>`
      : `<input name="${key}" id="${key}" value="${escape(value)}" maxlength="100" ${attrs}>`;
    return `<label for="${key}">${names[key]}</label>${control}`;
  }
  const view = f.view ?? "active";
  const expanded = f.commitment || f.internship || f.experience || f.salary || f.age;
  return `<form class="panel" id="filters" tabindex="-1" role="search" method="get" action="${root}#results" autocomplete="off">
    <h2>Filters</h2>
    <input type="hidden" name="view" value="${view}">
    ${field("keyword")}${field("company")}${field("technology")}${field("location")}
    ${field("workMode")}${field("fresher")}${field("gradYear", 'inputmode="numeric" pattern="[1-9][0-9]{3}" title="Use a four-digit year"')}
    <details${expanded ? " open" : ""}><summary>More filters</summary>
      ${field("commitment")}${field("internship")}${field("experience", 'type="number" min="0" max="99"')}
      <span class="hint">Shows jobs with a stated minimum at or below your experience.</span>
      ${field("salary", 'type="number" min="0" step="0.01" max="999999999999.99"')}
      <div class="pair"><div>${field("currency")}</div><div>${field("period")}</div></div>
      <span class="hint">Only a minimum amount filters pay. It requires known pay in the same currency and period.</span>
      ${field("age")}
    </details>
    <div class="tools"><button>Search jobs</button><a href="${url({ view })}">Clear filters</a></div>
    <p class="hint">Filters combine. Missing facts cannot match a requirement. Graduation year uses the stated year only.</p>
  </form>`;
}

function card(item: Opportunity, f: Filters, today: string, detail: boolean) {
  const { listing: job, originalUrl, savedAt, importedAt, id, feed } = item;
  const query = escape(queryString(f));
  const path = root + "/" + encodeURIComponent(id);
  const title = escape(job.title);
  const lever = feed?.source === leverSource;
  const source = feed ? (lever ? "Synthetic Lever · Unverified" : "Synthetic Greenhouse · Unverified")
    : importedAt ? "Manual · Unverified" : "Synthetic example";
  const other = feed?.bookmark && feed.bookmark !== id ? feed.bookmark : null;
  const age = job.postedOn ? ageDays(today, job.postedOn) : null;
  const freshness = age === null ? "Unknown" : age === 0 ? "Today" : age === 1 ? "1 day ago" : age + " days ago";
  const closed = expired(job, today);
  const pay = job.salary && job.currency && job.period ? `${job.salary} ${job.currency} · ${job.period}` : "";
  function fact(label: string, value: string) {
    return `<div><dt>${label}</dt><dd>${escape(value || "Unknown")}</dd></div>`;
  }
  return `<article aria-labelledby="title-${id}"${detail ? ' class="detail"' : ""}>
    <div class="tools"><span class="badge">${source}</span>
      ${detail ? `<span id="bookmark" tabindex="-1" role="status" class="${savedAt ? "saved" : ""}">
        ${savedAt ? "Saved · " + escape(savedAt.slice(0, 10)) : other ? "Another snapshot saved" : "Not saved"}</span>`
        : savedAt ? `<span class="saved">Saved · ${escape(savedAt.slice(0, 10))}</span>` : ""}</div>
    ${detail ? `<h2 id="title-${id}">${title}</h2>` :
      `<h3 id="title-${id}"><a href="${path}${query}">${title}</a></h3>`}
    <p><strong>${escape(job.employer)}</strong> · ${escape(job.location || "Location unknown")} · ${escape(job.workMode || "Work mode unknown")}</p>
    <p class="hint">Posted · ${freshness}${job.postedOn ? " (" + escape(job.postedOn) + ")" : ""}
      ${importedAt ? " · Imported " + escape(importedAt.slice(0, 10)) : ""}</p>
    ${feed ? `<p class="hint">Post ${escape(job.postingId)} · Snapshot ${feed.revision}
      · <a href="/jobs/${lever ? "lever" : "feed"}">Source status</a><br>Updated by source · ${escape(feed.updatedAt || "Unknown")}
      <br>Snapshot retrieved · ${escape(feed.retrieved)}</p>
      ${feed.peer ? `<p>Shared demo opening · ${opening.reference} ·
        <a href="${root}/${feed.peer}${query}">View ${lever ? "Greenhouse" : "Lever"} source</a></p>` : ""}
      ${feed.uncertain ? `<p>Same title, company and location without a verified shared ID. Kept separate.
        <a href="${root}/${feed.uncertain}${query}">Review similar post</a></p>` : ""}
      ${!feed.listed ? '<p class="expired">No longer in the latest list</p>' : ""}
      ${feed.latest !== id ? `<p>Historical snapshot · <a href="${root}/${feed.latest}">View latest snapshot</a></p>` : ""}
      ${detail && feed.previous ? `<a href="${root}/${feed.previous}">View previous snapshot</a>` : ""}` : ""}
    <p class="${closed ? "expired" : ""}">${closed ? "Expired" : "Deadline"} · ${escape(job.deadline || "Unknown")}</p>
    <dl class="facts">
      ${lever ? fact("Commitment", feed.commitment) : ""}
      ${fact("Pay", pay)}${fact("Graduation rules", job.graduation)}
      ${fact("Eligible year", job.gradYear)}${fact("Minimum experience",
        job.experience ? job.experience + (job.experience === "1" ? " year" : " years") : "")}
      ${fact("Open to freshers", job.fresher)}${fact("Internship", job.internship)}
      ${fact("Required skills", job.requiredSkills)}${fact("Preferred skills", job.preferredSkills)}
    </dl>
    ${detail ? `<dl>${fact("Description", job.description)}${fact("Posting ID", job.postingId)}
      ${job.sourceUrl !== originalUrl ? fact("Normalized URL", job.sourceUrl) : ""}</dl>` : ""}
    <p class="source">${lever ? "Hosted URL (hostedUrl)" : "Original URL"} · <span dir="auto">${escape(originalUrl || "Unknown")}</span>
      ${lever ? `<br>Application URL (applyUrl) · <span dir="auto">${escape(feed.applyUrl || "Unknown")}</span>` : ""}</p>
    <form method="post" class="tools" action="${path}/saved${query}" aria-label="Save settings for ${title}">
      <input type="hidden" name="back" value="${detail ? "detail" : "results"}">
      ${other ? `<a href="${root}/${other}">Open saved snapshot to unsave</a>` :
        `<button name="action" value="${savedAt ? "unsave" : "save"}"${savedAt ? ' class="secondary"' : ""}>
          ${savedAt ? "Unsave job" : "Save job"}</button>`}
      ${detail && importedAt ? `<a href="/jobs/${id}">Review original submissions</a>` : ""}
    </form>
  </article>`;
}

export function resultsPage(results: Results, filters: Filters, today: string) {
  const { items, total, page: number } = results;
  const { page: _page, ...criteria } = filters;
  const view = filters.view ?? "active";
  const tabs = Object.entries(views).map(([key, label]) =>
    `<a href="${url({ ...criteria, view: key })}#results"${key === view ? ' aria-current="page"' : ""}>${label}</a>`);
  const saveFields = Object.entries(activeCriteria(filters));
  const pages = Math.ceil(total / pageSize);
  const empty = number > 1 ? "This page has no more jobs." : view === "saved"
    ? "No saved jobs match. Save a job or clear your filters." : "No jobs match. Try removing a filter.";
  return page("Find opportunities", `
    <nav aria-label="Opportunities"><a href="/account">← Back to account</a><a href="/jobs">Import a job</a><a href="#results">Skip to results</a></nav>
    <p>Browse your private imports and synthetic examples. Source addresses are shown as text only.
      <a href="/jobs/feed">Synthetic Greenhouse feed</a> · <a href="/jobs/lever">Synthetic Lever feed</a>
      · <a href="/jobs/searches">Saved searches</a></p>
    <nav class="tabs" aria-label="Job lists">${tabs.join("")}</nav>
    <div class="layout">${filterForm(filters)}
      <section id="results" tabindex="-1" aria-labelledby="matches">
        <div class="tools">
          <h2 id="matches">${!total && number > 1 ? "End of results" :
            `${total} ${total === 1 ? "opportunity" : "opportunities"}`}</h2>
          <a href="#filters">Edit filters</a>
        </div>
        <p class="hint">${view === "active" ? "Expired jobs are hidden. Unknown deadlines stay visible." :
          "Includes expired jobs."} Deadlines include the full UTC date.</p>
        ${view === "active" && saveFields.length ? `<form method="post" action="/jobs/searches" class="tools">
          ${saveFields.map(([key, value]) => `<input type="hidden" name="${key}" value="${escape(value)}">`).join("")}
          <button>Save this search</button><span class="hint">Applied filters only · In-app matches</span>
        </form>` : ""}
        ${items.length ? items.map(item => card(item, filters, today, false)).join("") :
          `<p role="status">${empty}</p><a href="${url({ view })}">Reset this list</a>`}
        <nav class="tools" aria-label="Result pages">
          ${number > 1 ? `<a href="${url({ ...criteria, page: String(number - 1) })}#results">Previous page</a>` : ""}
          ${pages > 1 ? `<span>Page ${number} of ${pages}</span>` : ""}
          ${number < pages ? `<a href="${url({ ...criteria, page: String(number + 1) })}#results">Next page</a>` : ""}
        </nav>
      </section>
    </div>${loading}`, css);
}

export function opportunityPage(item: Opportunity, filters: Filters, today: string, cancelled: boolean) {
  return page("Opportunity details", `
    ${cancelled ? '<p role="status">Local practice cancelled · Nothing was sent.</p>' : ""}
    <a href="${url(filters)}#results">← Back to results</a>
    · <a href="/jobs/${item.id}/coverage">Check ATS keyword coverage</a>
    · <a href="/jobs/${item.id}/fit">Check candidate fit</a>
    · <a href="/jobs/applications/job/${item.id}">Track application</a>
    · <a href="/jobs/${item.id}/letters">Cover letters</a>
    · <a href="/jobs/${item.id}/preview">Prepare local preview</a>
    ${card(item, filters, today, true)}
    <p class="hint">Addresses are plain text. Source information is unverified. Dates use UTC.</p>
    ${loading}`, css);
}
