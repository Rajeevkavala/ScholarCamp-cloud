import { randomUUID } from "node:crypto";
import express, { type ErrorRequestHandler, type Request, type RequestHandler } from "express";
import { escape, page } from "../../shared/account-pages.ts";
import { closed, jobSnapshot, statuses, usesResume, type Attempt, type Command } from "./application.ts";
import { attemptPage, root, startPage, trackerPage } from "./application-page.ts";
import { utcDay } from "../jobs/discovery.ts";
import type { JobStore } from "../jobs/job-store.ts";
import type { VersionStore } from "../resumes/version-store.ts";
import type { ResumeStore } from "../resumes/resume-store.ts";
import { empty, limits, type Fields, type Reference } from "./attempt-notes.ts";
import { notesPage } from "./notes-page.ts";
import { clear, exportCsv, parseFilter, trackerEntries, type Filter } from "./tracker.ts";

declare module "express-session" {
  interface SessionData {
    trackerFilters?: { owner: string; id: string; filter: Filter }[];
  }
}

function selection(req: Request, owner: string) {
  const id = req.query.filter;
  if (id === undefined) return { filter: clear, suffix: "" };
  const saved = req.session.trackerFilters?.find(f => f.id === id && f.owner === owner);
  return saved && { filter: saved.filter, suffix: "?filter=" + saved.id };
}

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

export function applicationRoutes(jobs: JobStore, versions: VersionStore, resumes: ResumeStore, now: () => number) {
  const router = express.Router({ strict: true, caseSensitive: true });
  const store = jobs.applications;
  const form = express.urlencoded({ extended: false, inflate: false, limit: "5kb", parameterLimit: 10 });

  // Keep private search terms out of history, access logs and download URLs.
  router.post("/filter", form, (req, res) => {
    if (Object.keys(req.query).length) return res.sendStatus(400);
    const filter = parseFilter(req.body);
    if (!filter) return res.status(422).send(failure("Use a valid status, up to 100 search characters and an ordered date range."));
    const id = randomUUID();
    const prior = req.session.trackerFilters ?? [];
    req.session.trackerFilters = [{ owner: res.locals.owner, id, filter }, ...prior.slice(0, 7)];
    res.redirect(303, root + "?filter=" + id + (req.body.view === "board" ? "&view=board" : ""));
  });

  router.get(["/", "/export.csv"], (req, res) => {
    const { view = "table" } = req.query;
    if (Object.keys(req.query).some(k => k !== "view" && k !== "filter") ||
        (view !== "table" && view !== "board")) return res.sendStatus(400);
    const { owner } = res.locals;
    const selected = selection(req, owner);
    if (!selected) return res.status(404).send(failure("Filter unavailable. Reopen the tracker and apply the filters again."));
    const rows = trackerEntries(jobs, owner, selected.filter);
    const today = utcDay(now());
    if (req.path === "/export.csv") {
      const file = exportCsv(rows, today);
      if (!file) return res.status(413).send(failure("Narrow the export to 500 records and 4 MiB or less."));
      return res.set({
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": 'attachment; filename="scholarcamp-tracker.csv"',
        "X-Content-Type-Options": "nosniff",
      }).send(file);
    }
    const practice = selected.suffix ? [] : jobs.previews.events(owner);
    res.send(trackerPage(view, rows, selected.filter, selected.suffix, today, practice));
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

  const details: RequestHandler = (req, res) => {
    if (Object.keys(req.query).some(k => k !== "filter")) return res.sendStatus(400);
    const { owner } = res.locals;
    const selected = selection(req, owner);
    const attempt = typeof req.params.id === "string" && store.read(owner, req.params.id);
    if (!selected || !attempt) return res.sendStatus(404);
    const note = store.notes(owner, attempt.id).get(attempt.id);
    const latest = store.list(owner, attempt.job.id)[0]?.id === attempt.id;
    const choices: Reference[] = [
      ...versions.list(owner).filter(v => !v.tailoredJob || v.tailoredJob === attempt.job.id)
        .map(v => ({ key: "version:" + v.id, label: "Résumé V" + v.revision, href: "/resumes/editor/versions/" + v.id })),
      ...resumes.list(owner).map(r => ({ key: "upload:" + r.id, label: r.name, href: "/resumes/" + r.id })),
    ];
    const render = (fields?: Fields, message?: string) =>
      notesPage(attempt, selected.suffix, utcDay(now()), note, choices, latest, fields, message);
    if (req.method !== "POST") return res.send(render());
    const body = req.body;
    const names = Object.keys(limits);
    const keys = ["request", "revision", "edit", "action", "target", ...names];
    if (!body || Object.keys(body).length !== keys.length || keys.some(k => typeof body[k] !== "string") ||
        !requestId.test(body.request) || body.target !== attempt.id || !number.test(body.revision) || !number.test(body.edit) ||
        !["save", "reschedule", "complete"].includes(body.action)) return res.sendStatus(400);
    const reference = choices.find(c => c.key === body.document) ?? null;
    if (body.document && !reference) return res.sendStatus(404);
    const fields = Object.fromEntries(names.map(k => [k, body[k]])) as Fields;
    const result = store.updateNotes(owner, attempt.id, {
      request: body.request, revision: Number(body.revision), edit: Number(body.edit),
      fields, action: body.action, reference,
    });
    const path = root + "/" + attempt.id + "/notes" + selected.suffix;
    if ("error" in result) {
      if (result.error === 422) return res.status(422).send(render(fields, result.message));
      return res.status(result.error).send(failure(result.message, path));
    }
    res.redirect(303, path);
  };
  router.route("/:id/notes").get(details).post(
    express.urlencoded({ extended: false, inflate: false, limit: "48kb", parameterLimit: 16 }), details);

  router.get("/:id", (req, res) => {
    if (Object.keys(req.query).some(k => k !== "filter")) return res.sendStatus(400);
    const { owner } = res.locals;
    const selected = selection(req, owner);
    const attempt = store.read(owner, req.params.id);
    if (!attempt || !selected) return res.sendStatus(404);
    const related = store.list(owner, attempt.job.id);
    const choices = versions.list(owner).filter(v => !v.tailoredJob || v.tailoredJob === attempt.job.id);
    const link = jobs.letters.link(owner, attempt.id);
    const letter = link && jobs.letters.read(owner, attempt.job.id, link.letter);
    const note = store.notes(owner, attempt.id).get(attempt.id);
    res.send(attemptPage(attempt, related, choices, utcDay(now()), note?.data ?? empty, selected.suffix, letter));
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
