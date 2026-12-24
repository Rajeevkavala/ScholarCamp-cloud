import express, { type ErrorRequestHandler } from "express";
import { page } from "../../shared/account-pages.ts";
import { reviewTerms, rubric, sourceOf } from "./coverage.ts";
import { reportPage, reviewPage } from "./coverage-page.ts";
import type { JobStore } from "../jobs/job-store.ts";
import type { VersionStore } from "../resumes/version-store.ts";

const fields = ["base", "required", "preferred", "version", "compare"];
const errorPage = (message: string) => page("Keyword coverage", `<p role="alert">${message}</p>
  <a href="/jobs/discover">Return to opportunities</a> · <a href="/resumes/editor">Open résumé editor</a>`);

export function coverageRoutes(jobs: JobStore, versions: VersionStore) {
  const router = express.Router({ mergeParams: true, strict: true, caseSensitive: true });
  router.use((req, res, next) => {
    if (typeof req.params.job !== "string") return res.sendStatus(404);
    const item = jobs.opportunity(res.locals.owner, req.params.job);
    if (!item) return res.sendStatus(404);
    res.locals.item = item;
    next();
  });

  router.get("/", (req, res) => {
    if (Object.keys(req.query).length) return res.sendStatus(400);
    const { owner, item } = res.locals;
    res.send(reviewPage(item, versions.list(owner), jobs.review(owner, item.id)));
  });

  router.post("/", express.urlencoded({ extended: false, inflate: false, limit: "32kb", parameterLimit: 6 }),
    (req, res) => {
      const { owner, item } = res.locals;
      const input = req.body;
      if (Object.keys(req.query).length || !input ||
          Object.entries(input).some(([key, value]) => !fields.includes(key) || typeof value !== "string") ||
          fields.some(key => key !== "compare" && typeof input[key] !== "string")) return res.sendStatus(400);
      const { base, required, preferred, version, compare = "" } = input;
      if ((base && !jobs.review(owner, item.id, base)) ||
          (version && !versions.read(owner, version)) || (compare && !versions.read(owner, compare))) {
        return res.sendStatus(404);
      }
      const terms = { required, preferred };
      const groups = reviewTerms(terms);
      if (typeof groups === "string" || !version || version === compare) {
        const message = typeof groups === "string" ? groups : !version
          ? "Choose a saved résumé version." : "Choose different versions for a comparison.";
        return res.status(422).send(reviewPage(item, versions.list(owner),
          base ? jobs.review(owner, item.id, base) : undefined, { terms, version, compare, message }));
      }
      const id = jobs.confirm(owner, item.id, base, { source: sourceOf(item.listing), terms, groups, rubric });
      if (!id) return res.status(409).send(page("Review changed", `
        <p role="alert">A newer job review exists. Copy any unsaved terms before reopening.</p>
        <a href="/jobs/${item.id}/coverage">Open latest review</a>`));
      const query = new URLSearchParams({ version });
      if (compare) query.set("compare", compare);
      res.redirect(303, `/jobs/${item.id}/coverage/${id}?${query}`);
    });

  router.get("/:review", (req, res) => {
    const { owner, item } = res.locals;
    const { version, compare = "" } = req.query;
    if (Object.keys(req.query).some(k => k !== "version" && k !== "compare") ||
        typeof version !== "string" || !version || typeof compare !== "string" || version === compare) {
      return res.status(400).send(errorPage("Choose one saved version or two different versions."));
    }
    const review = jobs.review(owner, item.id, req.params.review);
    const left = versions.read(owner, version);
    const right = compare ? versions.read(owner, compare) : undefined;
    if (!review || !left || (compare && !right)) return res.sendStatus(404);
    if (review.rubric !== rubric) return res.status(409).send(errorPage("This rubric is unavailable. Review the job again."));
    res.send(reportPage(item.id, review, versions.list(owner), left, right));
  });

  router.use((_req, res) => res.sendStatus(404));
  const unavailable: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent || (error.status >= 400 && error.status < 500)) return next(error);
    res.status(503).send(errorPage("Keyword coverage is unavailable. Please retry later."));
  };
  router.use(unavailable);
  return router;
}
