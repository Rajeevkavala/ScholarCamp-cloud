import express from "express";
import { page } from "../../shared/account-pages.ts";
import { utcDay } from "../jobs/discovery.ts";
import { digest } from "../jobs/job.ts";
import { difficulties, indiaDay } from "./placement.ts";
import { areaKeys, calendar, definition, path, progress } from "./prep-track.ts";
import { editBasis, editPage, prepPage, views } from "./prep-page.ts";
import type { StudyStore } from "../learning/study-store.ts";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const keys = ["action", "revision", "request", "basis", "source", "edition", "order", "progression", ...areaKeys];

export function prepRoutes(study: StudyStore, now: () => number) {
  const router = express.Router({ strict: true, caseSensitive: true });
  router.get("/", (req, res) => {
    const { difficulty = "", view = "all" } = req.query;
    if (Object.keys(req.query).some(k => k !== "difficulty" && k !== "view") ||
        typeof difficulty !== "string" || (difficulty && !Object.hasOwn(difficulties, difficulty)) ||
        typeof view !== "string" || !Object.hasOwn(views, view)) return res.sendStatus(400);
    const { owner } = res.locals;
    const time = now();
    const track = study.prep.read(owner);
    const report = progress(track, study.placement.list(owner), indiaDay(time));
    const week = calendar(track, report, study.read(owner)?.plan, study.placement.countsOn(owner, utcDay(time)), time);
    res.send(prepPage(track, report, week, { difficulty, view: view as keyof typeof views },
      digest(["placement", owner, req.sessionID]), indiaDay(time)));
  });

  router.get("/edit", (req, res) => {
    if (Object.keys(req.query).length) return res.sendStatus(400);
    const { owner } = res.locals;
    res.send(editPage(study.prep.read(owner), digest(["prep", owner, req.sessionID])));
  });

  const parse = express.urlencoded({ extended: false, inflate: false, limit: "2kb", parameterLimit: 12 });
  router.post("/edit", parse, (req, res) => {
    const { owner } = res.locals;
    const identity = req.session.identity;
    if (!identity || identity.owner !== owner || identity.expiresAt <= now()) return res.sendStatus(401);
    const body: Record<string, string> = req.body;
    if (Object.keys(req.query).length || body?.action !== "edit" || Object.keys(body).length !== keys.length ||
        keys.some(k => typeof body[k] !== "string") || !uuid.test(body.request) ||
        !/^(0|[1-9]\d{0,9})$/.test(body.revision)) return res.sendStatus(400);
    const session = digest(["prep", owner, req.sessionID]);
    const revision = Number(body.revision);
    const stale = () => res.status(409).send(page("Track unchanged",
      `<p role="alert">The track or session changed. Reopen the current version.</p><a href="${path}">Open track</a>`));
    if (body.basis !== editBasis(session, revision, body.request)) return stale();
    const next = definition(body);
    if (typeof next === "string") {
      const current = study.prep.read(owner);
      if (current.revision !== revision) return stale();
      return res.status(422).send(editPage(current, session, next, body));
    }
    const result = study.prep.save(owner, { revision, request: body.request, definition: next }, identity.expiresAt);
    if (result === 409) return stale();
    if (result === 401) return res.sendStatus(401);
    res.redirect(303, path);
  });
  router.use((_req, res) => res.sendStatus(404));
  return router;
}
