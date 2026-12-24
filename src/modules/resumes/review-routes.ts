import express, { type ErrorRequestHandler } from "express";
import type { ProfileStore } from "../profile/profile-store.ts";
import type { ResumeStore } from "./resume-store.ts";
import { inspectResume } from "../../workers/resume-worker.ts";
import { confirm, maxEntries, suggest, type Review } from "./resume-facts.ts";
import { confirmedPage, reviewPage } from "./review-page.ts";

export function reviewRoutes(store: ResumeStore, profiles: ProfileStore) {
  const router = express.Router({ strict: true, caseSensitive: true });
  const form = express.urlencoded({ extended: false, limit: "224kb", inflate: false,
    parameterLimit: 3 + 2 * maxEntries });
  router.get("/facts", (_req, res) => {
    res.send(confirmedPage(store.confirmedReviews(res.locals.owner)));
  });

  router.route("/:id/review").get((req, res) => {
    const owner = res.locals.owner;
    const doc = store.review(owner, req.params.id);
    if (!doc) return res.sendStatus(404);
    res.send(reviewPage(req.params.id, doc, profiles.confirmed(owner)));
  }).post(form, async (req, res) => {
    const owner = res.locals.owner;
    const id = req.params.id;
    const doc = store.review(owner, id);
    if (!doc) return res.sendStatus(404);
    const input = req.body;
    const keys = new Set(["action", "version"]);
    if (input?.action === "manual") keys.add("text");
    if (input?.action === "confirm") {
      keys.add("profile");
      // A replay may contain fields that were discarded during confirmation.
      const count = doc.review?.state === "confirmed" ? maxEntries : doc.review?.entries.length ?? 0;
      for (let i = 0; i < count; i++) { keys.add("choice" + i); keys.add("value" + i); }
    }
    if (!input || Object.entries(input).some(([k, v]) => !keys.has(k) || typeof v !== "string")
        || !["manual", "extract", "confirm"].includes(input.action)) return res.sendStatus(400);
    const url = `/resumes/${id}/review`;
    const stale = () => res.status(409).type("text").send("Review or profile changed. Reload the review before saving.");
    if (doc.review?.state === "confirmed") return res.redirect(303, url);
    if (input.version !== String(doc.version)) return stale();
    let next: Review;
    if (input.action === "confirm") {
      if (doc.review?.state !== "ready") return res.sendStatus(400);
      const profile = profiles.confirmed(owner);
      if (input.profile !== String(profile?.revision ?? 0)) return stale();
      const accepted = confirm(doc.review, profile, input);
      if (!accepted) return res.status(422).send(reviewPage(id, doc, profile,
        "Choose a decision for each suggestion and enter a single line of 1–320 characters for each accepted value.", input));
      next = accepted;
    } else if (input.action === "manual") {
      if (typeof input.text !== "string") return res.sendStatus(400);
      next = suggest("manual", input.text);
    } else {
      const file = store.download(owner, id);
      if (!file) return res.sendStatus(404);
      const result = await inspectResume(file.format, file.bytes, "extract");
      next = result.result === "ok" ? suggest(file.format, result.text)
        : { source: file.format, state: result.result, entries: [] };
    }
    if (JSON.stringify(next) === JSON.stringify(doc.review)) return res.redirect(303, url);
    const target = store.writeReview(owner, id, doc.version, next);
    if (!target) return stale();
    res.redirect(303, `/resumes/${target}/review`);
  });

  const handleLimit: ErrorRequestHandler = (error, req, res, next) => {
    if (error.status !== 413) return next(error);
    const owner = res.locals.owner;
    const id = req.path.split("/")[1];
    const doc = store.review(owner, id);
    if (!doc) return res.sendStatus(404);
    res.status(413).send(reviewPage(id, doc, profiles.confirmed(owner), "Shorten the input and try again."));
  };
  router.use(handleLimit);
  return router;
}
