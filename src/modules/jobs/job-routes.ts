import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import { isDeepStrictEqual } from "node:util";
import { rubric as termsRubric, sourceOf } from "../ats/coverage.ts";
import { evaluateFit, fitBasis } from "../candidate-fit/fit.ts";
import { fitPage } from "../candidate-fit/fit-page.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import { page } from "../../shared/account-pages.ts";
import type { JobStore } from "./job-store.ts";
import { digest, fields, validate, type Listing } from "./job.ts";
import { jobForm, jobPage } from "./job-page.ts";
import { discoveryRoutes } from "./discovery-routes.ts";
import { utcDay } from "./discovery.ts";
import { coverageRoutes } from "../ats/coverage-routes.ts";
import type { VersionStore } from "../resumes/version-store.ts";
import type { ResumeStore } from "../resumes/resume-store.ts";
import { tailoringHandler } from "../tailoring/tailoring-route.ts";
import type { DraftAdapter } from "../../integrations/drafting/drafting.ts";
import { applicationRoutes } from "../applications/application-routes.ts";
import { letterRoutes, letterScript } from "../cover-letters/letter-routes.ts";
import { searchRoutes } from "./search-routes.ts";
import { feedRoutes } from "../../integrations/job-feeds/feed-routes.ts";
import { previewRoutes } from "../application-practice/preview-routes.ts";

export function jobRoutes(store: JobStore, versions: VersionStore, profiles: ProfileStore,
  resumes: ResumeStore, now: () => number, testDraft?: DraftAdapter) {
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
  router.use("/feed", feedRoutes(store.feed, now));
  router.use("/lever", feedRoutes(store.lever, now, true));
  router.use("/searches", searchRoutes(store.searches));
  router.use("/applications", applicationRoutes(store, versions, resumes, now));
  router.get("/letter-editor.js", (_req, res) => res.set("X-Content-Type-Options", "nosniff").type("js").send(letterScript));
  router.use("/:job/letters", letterRoutes(store, versions, profiles, resumes));
  router.use("/:job/preview", previewRoutes(store, versions, profiles, now));
  const tailor = tailoringHandler(store, versions, profiles, resumes, now, testDraft);
  const path = "/:job/coverage/:review/tailor/:version";
  const parse = (parameterLimit: number) => express.urlencoded({ extended: false, inflate: false, limit: "2kb", parameterLimit });
  router.route(path).get(tailor.review).post(parse(4), tailor.review);
  const choices = parse(19); // 16 visible checkboxes plus the review, state and intent
  router.post(path + "/draft", choices, tailor.draft);
  router.post(path + "/draft/local", choices, tailor.local);
  router.use("/:job/coverage", coverageRoutes(store, versions));
  const fit: RequestHandler = (req, res) => {
    const { owner } = res.locals;
    const job = req.params.job;
    const record = req.method === "POST";
    if (typeof job !== "string") return res.sendStatus(404);
    if (record && (Object.keys(req.query).length || !req.body || Object.keys(req.body).length !== 1 ||
        typeof req.body.basis !== "string" || !/^[a-f0-9]{64}$/.test(req.body.basis))) return res.sendStatus(400);
    const { review, basis } = req.query;
    if (Object.keys(req.query).some(k => k !== "review" && k !== "basis") ||
        (review !== undefined && (typeof review !== "string" || !review)) ||
        (basis !== undefined && (typeof basis !== "string" || !/^[a-f0-9]{64}$/.test(basis)))) {
      return res.sendStatus(400);
    }
    const item = store.opportunity(owner, job);
    if (!item || (record && !item.importedAt) || (review && !store.review(owner, item.id, review))) return res.sendStatus(404);
    const latest = store.review(owner, item.id);
    if (latest && (latest.rubric !== termsRubric || !isDeepStrictEqual(latest.source, sourceOf(item.listing)))) {
      return res.status(409).send(page("Check the job terms", `<p role="alert">The terms no longer match this listing or rubric.</p>
        <a href="/jobs/${item.id}/coverage">Review latest terms</a>`));
    }
    const profile = profiles.confirmed(owner);
    const revision = digest(item.listing);
    // A freshness check only. Identity and every source come from the session and stores.
    const current = fitBasis(owner, item.id, revision, latest?.id, profile?.revision);
    if ((review && review !== latest?.id) || (basis && basis !== current) || (record && req.body.basis !== current)) {
      return res.status(409).send(page("Fit inputs changed", `<p role="alert">These revisions are no longer current.</p>
        <a href="/jobs/${item.id}/fit">Recalculate with latest details</a>`));
    }
    if (record) {
      if (evaluateFit(item.listing, profile?.facts, latest?.groups).percentage === null) {
        return res.status(422).send(page("Insufficient evidence", `<p role="alert">This check needs more confirmed evidence.</p>
          <a href="/jobs/${item.id}/fit">Review fit inputs</a>`));
      }
      if (!store.recordFit(owner, item.id, current)) return res.sendStatus(404);
      return res.redirect(303, "/account/assessed");
    }
    res.send(fitPage(item, revision, profile, latest, current));
  };
  router.get("/:job/fit", fit);
  router.post("/:job/fit/record", express.urlencoded({ extended: false, inflate: false, limit: "1kb", parameterLimit: 2 }), fit);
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
