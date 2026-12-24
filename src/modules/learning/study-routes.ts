import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import { escape, page } from "../../shared/account-pages.ts";
import { utcDay } from "../jobs/discovery.ts";
import { indiaDay } from "../placement/placement.ts";
import { digest } from "../jobs/job.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import { roles, type Role } from "./study-catalog.ts";
import { budgetKeys, record, replan, schedule, settings, type Update } from "./study.ts";
import { basis, studyPage } from "./study-page.ts";
import type { StudyStore } from "./study-store.ts";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const isRole = (value: unknown): value is Role => typeof value === "string" && Object.hasOwn(roles, value);

export function studyRoutes(store: StudyStore, profiles: ProfileStore, now: () => number) {
  const router = express.Router({ strict: true, caseSensitive: true });
  const parse = express.urlencoded({ extended: false, inflate: false, limit: "2kb", parameterLimit: 17 });
  router.use((_req, res, next) => {
    res.set({
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
    });
    next();
  });

  const handle: RequestHandler = (req, res) => {
    const { owner } = res.locals;
    const identity = req.session.identity;
    const time = now();
    if (!identity || identity.owner !== owner || identity.expiresAt <= time) return res.sendStatus(401);
    const id = req.params.id;
    if (id !== undefined && (typeof id !== "string" || !uuid.test(id))) return res.sendStatus(404);
    const post = req.method === "POST";
    if (Object.keys(req.query).some(k => post || id || k !== "role" || !isRole(req.query.role))) return res.sendStatus(400);
    const version = post && !id ? undefined : store.read(owner, id);
    if (id && !version) return res.sendStatus(404);
    const profile = profiles.confirmed(owner);
    const today = utcDay(time);
    const common = { base: version?.id ?? "", session: digest(["study", owner, req.sessionID]),
      today, profile: profile?.revision ?? 0 };
    if (!post) {
      const role = isRole(req.query.role) ? req.query.role : version?.plan.role ?? "java";
      return res.send(studyPage({ ...common, role }, profile, version, store.recent(owner), !!req.query.role,
        store.placement.list(owner), indiaDay(time)));
    }

    const body: Record<string, string> = req.body;
    const { action, role, task, request } = body ?? {};
    if (!isRole(role) || (action !== "approve" && action !== "complete" && action !== "skip" && action !== "replan")) {
      return res.sendStatus(400);
    }
    const keys = ["action", "role", "request", "task", "basis"];
    if (action === "approve") keys.push("start", "approve", ...budgetKeys, ...roles[role].skills.map(key => "skill_" + key));
    if (Object.keys(body).length !== keys.length || keys.some(k => typeof body[k] !== "string") ||
        !uuid.test(request) || (action === "complete" || action === "skip" ? !task : !!task)) return res.sendStatus(400);
    const failure = (message: string, status = 409) => res.status(status).send(page("Plan unchanged",
      `<p role="alert" tabindex="-1" autofocus>${escape(message)}</p><a href="/study">Review current plan</a>`));
    const stale = () => failure("The plan, profile, session or UTC day changed. Review the current week.");
    if (basis({ ...common, role }, request, action, task) !== body.basis) return stale();

    let update: Update | undefined;
    if (action === "approve") {
      const input = settings(role, profile, body);
      if (typeof input === "string") return failure(input, 422);
      update = schedule(input, today, version?.plan);
    } else {
      if (!version || role !== version.plan.role || common.profile !== version.plan.profile) return stale();
      update = action === "replan" ? replan(version.plan, today)
        : record(version.plan, action, task, new Date(time).toISOString());
      if (!update) return failure("Choose the next open task for today.");
    }
    const key = store.save(owner, { ...update, today, base: common.base, request,
      fingerprint: digest(keys.map(k => body[k])) }, identity.expiresAt);
    if (!key) return stale();
    return res.redirect(303, "/study/" + key);
  };

  for (const path of ["/", "/:id"]) router.route(path).get(handle).post(parse, handle);
  router.use((_req, res) => res.sendStatus(404));
  const failure: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent || (error.status >= 400 && error.status < 500)) return next(error);
    res.status(503).send(page("Study plan unavailable", '<p role="alert">Reopen your saved week.</p><a href="/study">Retry</a>'));
  };
  router.use(failure);
  return router;
}
