import express, { type ErrorRequestHandler } from "express";
import { page } from "./account-pages.ts";
import type { JobStore } from "./job-store.ts";
import { fields, validate, type Listing } from "./job.ts";
import { jobForm, jobPage } from "./job-page.ts";
import { discoveryRoutes } from "./discovery-routes.ts";
import { utcDay } from "./discovery.ts";
import { coverageRoutes } from "./coverage-routes.ts";
import type { VersionStore } from "./version-store.ts";

export function jobRoutes(store: JobStore, versions: VersionStore, now: () => number) {
  const router = express.Router({ strict: true, caseSensitive: true });
  const keys = new Set<string>(fields);
  router.use((_req, res, next) => {
    res.set({
      "Referrer-Policy": "same-origin",
      "X-DNS-Prefetch-Control": "off",
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
    });
    next();
  });
  router.use("/discover", discoveryRoutes(store, now));
  router.use("/:job/coverage", coverageRoutes(store, versions));
  router.get("/", (req, res) => {
    if (Object.keys(req.query).length) return res.sendStatus(404);
    res.send(jobForm(store.list(res.locals.owner)));
  });
  router.post("/", express.urlencoded({ extended: false, inflate: false, limit: "224kb", parameterLimit: fields.length }),
    (req, res) => {
      const owner = res.locals.owner;
      const input = req.body;
      if (Object.keys(req.query).length || !input || Object.entries(input)
        .some(([key, value]) => !keys.has(key) || typeof value !== "string")) return res.sendStatus(400);
      const raw = Object.fromEntries(fields.map(key => [key, input[key] ?? ""])) as Listing;
      const { job, errors } = validate(raw, utcDay(now()));
      if (Object.keys(errors).length) {
        // Never echo a rejected address that might contain credentials.
        if (errors.sourceUrl) raw.sourceUrl = "";
        return res.status(422).send(jobForm(store.list(owner), raw, errors));
      }
      const result = store.import(owner, job, raw);
      res.redirect(303, `/jobs/${result.id}?result=${result.duplicate ? "duplicate" : "imported"}`);
    });
  router.get("/:id", (req, res) => {
    const outcome = req.query.result;
    if (Object.keys(req.query).some(key => key !== "result")
        || (outcome !== undefined && outcome !== "imported" && outcome !== "duplicate")) return res.sendStatus(404);
    const job = store.read(res.locals.owner, req.params.id);
    if (!job) return res.sendStatus(404);
    res.send(jobPage(job, outcome));
  });
  // No mutation by listing ID. Keep unsupported requests out of the account form parser.
  router.use((_req, res) => res.sendStatus(404));
  const onError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent || error.status === 400 || error.status === 415) return next(error);
    const large = error.status === 413;
    const message = large ? "Form too large. Go back and shorten the listing." : "Job storage is unavailable. Please retry.";
    res.status(large ? 413 : 503).send(page("Job import", `<p role="alert">${message}</p><a href="/jobs">Return to jobs</a>`));
  };
  router.use(onError);
  return router;
}
