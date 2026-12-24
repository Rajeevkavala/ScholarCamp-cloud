import { randomUUID } from "node:crypto";
import express, { type ErrorRequestHandler } from "express";
import { page } from "../../shared/account-pages.ts";
import { calendarDay } from "../applications/attempt-notes.ts";
import { utcDay } from "../jobs/discovery.ts";
import type { JobStore } from "../jobs/job-store.ts";
import type { StudyStore } from "../learning/study-store.ts";
import { lastWeek, progress, type Range } from "./progress.ts";
import { progressPage } from "./progress-page.ts";

declare module "express-session" {
  interface SessionData {
    progressRanges?: { owner: string; id: string; range: Range }[];
  }
}

function failure(message: string) {
  return page("Weekly progress", `<p role="alert" tabindex="-1" autofocus>${message}</p>
    <a href="/progress">Open the last seven days</a>`);
}

export function progressRoutes(jobs: JobStore, study: StudyStore, now: () => number) {
  const router = express.Router({ strict: true, caseSensitive: true });
  router.use((_req, res, next) => {
    res.set({
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
    });
    next();
  });

  // Like the private tracker filters, keep values in the live session only.
  router.post("/", express.urlencoded({ extended: false, inflate: false, limit: "1kb", parameterLimit: 2 }), (req, res) => {
    const owner = res.locals.owner;
    const time = now();
    const identity = req.session.identity;
    if (!identity || identity.owner !== owner || identity.expiresAt <= time) return res.sendStatus(401);
    const { from, to } = req.body ?? {};
    if (Object.keys(req.query).length || typeof from !== "string" || typeof to !== "string") return res.sendStatus(400);
    if (!calendarDay(from) || !calendarDay(to) || from > to || to > utcDay(time)) {
      return res.status(422).send(failure("Choose two real UTC dates in order, ending no later than today."));
    }
    const id = randomUUID();
    const recent = req.session.progressRanges ?? [];
    req.session.progressRanges = [{ owner, id, range: { from, to } }, ...recent.slice(0, 7)];
    res.redirect(303, "/progress?filter=" + id);
  });

  router.get("/", (req, res) => {
    const { owner } = res.locals;
    const time = now();
    const { filter } = req.query;
    if (Object.keys(req.query).some(k => k !== "filter") ||
        (filter !== undefined && typeof filter !== "string")) return res.sendStatus(400);
    const range = filter === undefined ? lastWeek(utcDay(time)) :
      req.session.progressRanges?.find(f => f.owner === owner && f.id === filter)?.range;
    if (!range) return res.status(404).send(failure("This date selection is unavailable. Choose the dates again."));
    const report = progress(time, range, jobs.applications.histories(owner), jobs.bookmarks(owner),
      study.read(owner), study.placement.list(owner));
    res.send(progressPage(report));
  });
  router.use((_req, res) => res.sendStatus(404));
  const unavailable: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent || (error.status >= 400 && error.status < 500)) return next(error);
    res.status(503).send(failure("Progress data unavailable. Reopen the report to retry."));
  };
  router.use(unavailable);
  return router;
}
