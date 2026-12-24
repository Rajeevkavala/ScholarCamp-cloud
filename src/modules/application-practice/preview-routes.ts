import { randomUUID } from "node:crypto";
import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import { page } from "../../shared/account-pages.ts";
import { digest } from "../jobs/job.ts";
import type { JobStore } from "../jobs/job-store.ts";
import { editPage, previewPage, resultPage, reviewPage } from "./preview-page.ts";
import { attemptKey, snapshot } from "./practice.ts";
import { mapped, permitted, validGroup } from "./preview.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import type { VersionStore } from "../resumes/version-store.ts";

declare module "express-session" {
  interface SessionData {
    practiceReviews?: { ticket: string; key: string; fingerprint: string }[];
    cancelledPractice?: string;
  }
}

// Mounted only inside the authenticated development demo. This fixed local
// form has no browser driver, upload, destination parameter or submit action.
export function previewRoutes(jobs: JobStore, versions: VersionStore, profiles: ProfileStore, now: () => number) {
  const router = express.Router({ mergeParams: true, strict: true, caseSensitive: true });
  const parse = express.urlencoded({ extended: false, inflate: false, parameterLimit: 3, limit: "1kb" });
  const store = jobs.previews;
  router.use((req, res, next) => {
    res.set({
      "Content-Security-Policy": res.get("Content-Security-Policy") + "; frame-ancestors 'none'; connect-src 'none'",
      "X-Content-Type-Options": "nosniff",
    });
    if (Object.keys(req.query).length) return res.sendStatus(400);
    next();
  });

  const handle = (mode: "start" | "view" | "edit" | "cancel" | "review" | "confirm"): RequestHandler => (req, res) => {
    const { job, id } = req.params;
    const { owner } = res.locals;
    const post = req.method === "POST";
    // A slow form body must not extend the session past the absolute deadline.
    const identity = req.session.identity;
    if (!identity || identity.expiresAt <= now() || identity.owner !== owner) return res.sendStatus(401);
    if (typeof job !== "string" || job.length > 64 || (id && id.length > 36)) return res.sendStatus(404);
    const item = jobs.opportunity(owner, job);
    if (!item) return res.sendStatus(404);
    const saved = store.read(owner, item.id);
    if (mode !== "start" && (!saved || id !== saved.id)) return res.sendStatus(404);
    const root = "/jobs/" + item.id + "/preview";
    const conflict = () => res.status(409).send(page("Preview changed", `
      <p role="alert">The draft or source changed. Nothing was sent.</p>
      <a href="${root}">Reopen local preview</a>`));
    if (mode === "start" && saved) {
      if (post) return conflict();
      return res.redirect(303, root + "/" + saved.id);
    }

    const path = saved ? root + "/" + saved.id : root;
    const key = saved && attemptKey(owner, item.id, saved.id, saved.edit);
    const grants = req.session.practiceReviews ?? [];
    const grant = grants.find(g => g.key === key && g.ticket === req.body?.review);
    if (mode === "confirm") {
      if (!req.body || Object.keys(req.body).length !== 2 || typeof req.body.review !== "string" ||
          req.body.acknowledge !== "local") return res.sendStatus(400);
      if (!grant) return conflict();
    }
    if (saved) {
      const outcome = store.outcome(owner, item.id, saved);
      if (outcome) {
        // Retries only reconcile the existing attempt, including after a lost
        // response. Never run the paired writes again, even for a pending key.
        if (mode === "view") return res.send(resultPage(path, outcome));
        if (mode === "review" || mode === "confirm") return res.redirect(303, path);
        return conflict();
      }
    }
    const data = mapped(item, profiles.confirmed(owner));
    const basis = digest(["practice-v1", owner, item.id, data.listing, data.profile, saved?.id, saved?.edit]);
    if (post && mode !== "confirm") {
      const keys = mode === "cancel" ? ["basis"] : ["basis", "group", "version"];
      if (!req.body || Object.keys(req.body).length !== keys.length ||
          keys.some(key => typeof req.body[key] !== "string") || !/^[a-f0-9]{64}$/.test(req.body.basis)) {
        return res.sendStatus(400);
      }
      if (req.body.basis !== basis) return conflict();
      if (mode === "cancel") {
        if (!saved || !store.cancel(owner, item.id, saved)) return conflict();
        req.session.cancelledPractice = item.id;
        return res.redirect(303, "/jobs/discover/" + item.id);
      }
    }

    if (saved && saved.data.listing !== data.listing) return conflict();
    const choices = permitted(versions.list(owner), item.id, data.listing);
    const previous = saved?.data.document;
    if (previous && !choices.some(v => v.id === previous.id && v.revision === previous.revision)) {
      return res.sendStatus(404);
    }
    const context = { job: item.id, employer: item.listing.employer, basis, saved,
      changed: !!saved && saved.data.profile !== data.profile };
    if (mode === "review" || mode === "confirm") {
      if (!saved || !key) return res.sendStatus(404);
      const review = snapshot(item, saved, data, choices);
      if (!review) return conflict();
      const fingerprint = digest(review);
      if (mode === "review") {
        const ticket = randomUUID();
        req.session.practiceReviews = [{ ticket, key, fingerprint }, ...grants.slice(0, 7)];
        return res.send(reviewPage(context, review, ticket));
      }
      if (grant?.fingerprint !== fingerprint) return conflict();
      if (store.confirm(owner, saved, review, identity.expiresAt) === "conflict") return conflict();
      return res.redirect(303, path);
    }
    if (mode === "edit" && grants.some(g => g.key === key)) {
      req.session.practiceReviews = grants.filter(g => g.key !== key);
    }
    if (post) {
      const { version, group } = req.body;
      if (!validGroup(group)) return res.sendStatus(422);
      const document = choices.find(v => v.id === version) ?? null;
      if (version && !document) return res.sendStatus(404);
      const draftId = store.save(owner, item.id, saved, { ...data, document, group });
      if (!draftId) return conflict();
      return res.redirect(303, root + "/" + draftId);
    }
    if (mode === "view" && saved) return res.send(previewPage(context, saved));
    res.send(editPage({ ...data, document: previous ?? null, group: saved?.data.group ?? "" }, context, choices));
  };

  router.route("/").get(handle("start")).post(parse, handle("start"));
  router.get("/:id", handle("view"));
  router.get("/:id/review", handle("review"));
  router.post("/:id/confirm", parse, handle("confirm"));
  router.route("/:id/edit").get(handle("edit")).post(parse, handle("edit"));
  router.post("/:id/cancel", parse, handle("cancel"));
  router.use((_req, res) => res.sendStatus(404));
  const failure: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent || (error.status >= 400 && error.status < 500)) return next(error);
    res.status(503).send(page("Preview unavailable", `<p role="alert">Local storage unavailable.
      Nothing was sent.</p><a href="/jobs/discover">Return to opportunities</a>`));
  };
  router.use(failure);
  return router;
}
