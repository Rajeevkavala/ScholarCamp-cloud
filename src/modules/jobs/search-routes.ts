import express from "express";
import { escape, page } from "../../shared/account-pages.ts";
import { criteria, description, pageSize, parseFilters, queryString, root } from "./discovery.ts";
import { styles } from "./job-page.ts";
import type { SearchStore } from "./search-store.ts";

const path = "/jobs/searches";
const intro = `<nav><a href="${root}">Find opportunities</a> · <a href="/jobs/feed">Synthetic Greenhouse feed</a>
  · <a href="/jobs/lever">Synthetic Lever feed</a></nav>
  <p>Private demo only. Matches appear here when you save an active search, import a new job or run a
    successful sample check. No background checks or notifications.</p>`;
const form = express.urlencoded({ extended: false, inflate: false, limit: "8kb", parameterLimit: 16 });

export function searchRoutes(store: SearchStore) {
  const router = express.Router({ strict: true, caseSensitive: true });
  router.get("/", (req, res) => {
    if (Object.keys(req.query).length) return res.sendStatus(400);
    const searches = store.list(res.locals.owner);
    res.send(page("Saved searches", `${intro}
      ${searches.length ? `<ul class="jobs">${searches.map(s => `<li>
        <a href="${path}/${s.id}">${escape(description(s.filters))}</a>
        <p>${s.count} to review · ${s.dismissed} dismissed</p></li>`).join("")}</ul>`
        : '<p role="status">No searches saved. Apply filters in Active jobs and choose Save this search.</p>'}`, styles));
  });
  router.post("/", form, (req, res) => {
    if (!req.body || Object.keys(req.query).length) return res.sendStatus(400);
    const filters = parseFilters(req.body);
    if (!filters || filters.page || filters.view || !Object.keys(criteria(filters)).length) return res.sendStatus(422);
    const id = store.save(res.locals.owner, filters);
    if (!id) return res.status(409).send(page("Search limit reached",
      `<p role="alert">This demo holds ten searches per account.</p><a href="${path}">Saved searches</a>`));
    res.redirect(303, path + "/" + id);
  });
  router.get("/:id", (req, res) => {
    const n = req.query.page ?? "1";
    if (Object.keys(req.query).some(k => k !== "page") || typeof n !== "string" || !/^[1-9]\d{0,5}$/.test(n)) {
      return res.sendStatus(400);
    }
    const result = store.read(res.locals.owner, req.params.id, Number(n));
    if (!result) return res.sendStatus(404);
    const { search, hits } = result;
    const here = path + "/" + search.id;
    res.send(page("Search matches", `${intro}
      <a href="${path}">Saved searches</a>
      <section class="panel"><h2>${escape(description(search.filters))}</h2>
        <p role="status">${search.count} to review · ${search.dismissed} dismissed</p>
        <a href="${root}${escape(queryString(search.filters))}#results">Run this search</a>
      </section>
      <p>Each opening appears once per search. These are first matches and may be out of date.
        Run the search for current results. Dismissing hides the opening for this search, including revisions.</p>
      ${hits.map(hit => `<article>
        <h2><a href="${root}/${hit.snapshot}">${escape(hit.title)} · ${escape(hit.employer)}</a></h2>
        <p id="source-${hit.id}">${escape(hit.provenance)}</p>
        <p>Matched on ${escape(hit.found)}</p>
        <p>Why it matched<br>${escape(hit.reason)}</p>
        <form method="post" action="${here}/dismiss">
          <button name="match" value="${hit.id}" aria-label="Dismiss ${escape(hit.title)}"
            aria-describedby="source-${hit.id}">Dismiss</button>
        </form></article>`).join("") || "<p>No matches to review on this page.</p>"}
      <nav>${Number(n) > 1 ? `<a href="${here}?page=${Number(n) - 1}">Previous matches</a>` : ""}
        ${Number(n) * pageSize < search.count ? `<a href="${here}?page=${Number(n) + 1}">Next matches</a>` : ""}</nav>`, styles));
  });
  router.post("/:id/dismiss", form, (req, res) => {
    const match = req.body?.match;
    if (Object.keys(req.query).length || typeof match !== "string" || match.length !== 36 ||
        Object.keys(req.body).length !== 1) return res.sendStatus(400);
    if (!store.dismiss(res.locals.owner, req.params.id, match)) return res.sendStatus(404);
    res.redirect(303, path + "/" + req.params.id);
  });
  router.use((_req, res) => res.sendStatus(404));
  return router;
}
