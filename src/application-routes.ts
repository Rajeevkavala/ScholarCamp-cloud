import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import { escape, page } from "./account-pages.ts";
import { closed, jobSnapshot, statuses, usesResume, type Attempt, type Command } from "./application.ts";
import { attemptPage, root, startPage, trackerPage } from "./application-page.ts";
import { utcDay } from "./discovery.ts";
import type { JobStore } from "./job-store.ts";
import type { VersionStore } from "./version-store.ts";

const requestId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const number = /^(0|[1-9]\d{0,9})$/;

function valid(body: Record<string, string>, attempt?: Attempt) {
  if (!body || !requestId.test(body.request) || !number.test(body.revision)) return false;
  const keys = ["request", "revision", "action"];
  const action = body.action;
  if (!attempt) {
    if (action !== "start" && action !== "retry") return false;
    keys.push("previous", "date");
  } else if (action === "correct" || action === "undo") {
    if (!number.test(body.target)) return false;
    keys.push("target", "reason");
    if (action === "correct") {
      keys.push("date");
      const step = attempt.events[Number(body.target) - 1]?.step;
      if (step && usesResume(step.status)) keys.push("version");
    }
  } else {
    keys.push("date");
    if (action === "record-applied" || action === "Preparing") keys.push("version");
    else if (!statuses.some(s => s === action)) return false;
  }
  return Object.keys(body).length === keys.length && keys.every(k => typeof body[k] === "string");
}

function failure(message: string, path = root) {
  return page("Application tracker", `<p role="alert" tabindex="-1" autofocus>${escape(message)}</p>
    <a href="${path}">Reopen current details</a> · <a href="${root}">All applications</a>`);
}

export function applicationRoutes(jobs: JobStore, versions: VersionStore, now: () => number) {
  const router = express.Router({ strict: true, caseSensitive: true });
  const store = jobs.applications;
  const form = express.urlencoded({ extended: false, inflate: false, limit: "5kb", parameterLimit: 10 });

  router.get("/", (req, res) => {
    const { view = "table" } = req.query;
    if (Object.keys(req.query).some(k => k !== "view") || (view !== "table" && view !== "board")) return res.sendStatus(400);
    const { owner } = res.locals;
    const rows = store.list(owner);
    const tracked = new Set(rows.map(r => r.job.feedPost ?? r.job.id));
    const bookmarks = jobs.bookmarks(owner).filter(item => !tracked.has(item.feed?.post ?? item.id)).map(jobSnapshot);
    res.send(trackerPage(view, rows, bookmarks));
  });

  router.get("/job/:job", (req, res) => {
    if (Object.keys(req.query).length) return res.sendStatus(400);
    const item = jobs.opportunity(res.locals.owner, req.params.job);
    if (!item) return res.sendStatus(404);
    const latest = store.list(res.locals.owner, item.id)[0];
    const post = item.feed?.post;
    if (post) {
      const active = store.list(res.locals.owner).find(row => row.job.feedPost === post && !closed(row.current.status));
      if (active) return res.redirect(303, root + "/" + active.id);
    }
    if (latest && !closed(latest.current.status)) return res.redirect(303, root + "/" + latest.id);
    res.send(startPage(jobSnapshot(item), latest, utcDay(now())));
  });

  router.get("/:id", (req, res) => {
    if (Object.keys(req.query).length) return res.sendStatus(400);
    const { owner } = res.locals;
    const attempt = store.read(owner, req.params.id);
    if (!attempt) return res.sendStatus(404);
    const related = store.list(owner, attempt.job.id);
    const choices = versions.list(owner).filter(v => !v.tailoredJob || v.tailoredJob === attempt.job.id);
    const link = jobs.letters.link(owner, attempt.id);
    const letter = link && jobs.letters.read(owner, attempt.job.id, link.letter);
    res.send(attemptPage(attempt, related, choices, utcDay(now()), letter));
  });

  const write: RequestHandler = (req, res) => {
    if (Object.keys(req.query).length) return res.sendStatus(400);
    const { owner } = res.locals;
    const attempt = typeof req.params.id === "string" ? store.read(owner, req.params.id) : undefined;
    const job = attempt?.job.id ?? req.params.job;
    if (typeof job !== "string") return res.sendStatus(404);
    const item = jobs.opportunity(owner, job);
    if (!item) return res.sendStatus(404);
    const input = req.body;
    if (!valid(input, attempt)) return res.sendStatus(400);
    const version = input.version ? versions.read(owner, input.version) : undefined;
    if (input.version && (!version || (version.tailoring && version.tailoring.job !== job))) return res.sendStatus(404);
    const command: Command = {
      request: input.request, revision: Number(input.revision), action: input.action, date: input.date ?? "",
      resume: version ? { id: version.id, revision: version.revision } : null,
      reason: input.reason ?? "", target: Number(input.target ?? 0),
    };
    const dest = attempt ? { id: attempt.id } : { job: jobSnapshot(item), previous: input.previous };
    const result = store.write(owner, dest, command);
    if ("error" in result) {
      const link = attempt ? root + "/" + attempt.id : root + "/job/" + item.id;
      return res.status(result.error).send(failure(result.message, link));
    }
    res.redirect(303, root + "/" + result.id);
  };
  router.post("/job/:job", form, write);
  router.post("/:id", form, write);
  router.use((_req, res) => res.sendStatus(404));
  const unavailable: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent || (error.status >= 400 && error.status < 500)) return next(error);
    res.status(503).send(failure("Application history is unavailable. Check your tracker before retrying."));
  };
  router.use(unavailable);
  return router;
}
