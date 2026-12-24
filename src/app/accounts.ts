import { localRequest } from "../core/local-request.ts";
import { randomBytes, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import express, { type ErrorRequestHandler, type Request, type Response } from "express";
import session from "express-session";
import { signInPage } from "../modules/accounts/sign-in.ts";
import { applicationSummary, dashboard } from "../modules/dashboard/dashboard.ts";
import { calendarDay } from "../modules/applications/attempt-notes.ts";
import { utcDay } from "../modules/jobs/discovery.ts";
import { onboarding, panel } from "../modules/recommendations/next-action.ts";
import { dayAt } from "../modules/learning/study.ts";
import { accountPage, listPage, unavailable, choiceError } from "../modules/dashboard/dashboard-page.ts";
import { destination, sessions } from "../core/auth/session.ts";
import { profileHandlers } from "../modules/profile/profile-routes.ts";
import type { ProfileStore } from "../modules/profile/profile-store.ts";
import type { ResumeStore } from "../modules/resumes/resume-store.ts";
import { resumeRoutes } from "../modules/resumes/resume-routes.ts";
import { editorRoutes } from "../modules/resumes/editor-routes.ts";
import type { VersionStore } from "../modules/resumes/version-store.ts";
import { jobRoutes } from "../modules/jobs/job-routes.ts";
import type { JobStore } from "../modules/jobs/job-store.ts";
import type { TipSelector } from "../modules/interviews/interview.ts";
import type { DraftAdapter } from "../integrations/drafting/drafting.ts";
import type { SocialStore } from "../modules/social/social-store.ts";
import { socialRoutes } from "../modules/social/social-routes.ts";
import { networkRoutes } from "../modules/networking/network-routes.ts";
import { scholarshipRoutes } from "../modules/scholarships/scholarship-routes.ts";
import { offerRoutes } from "../modules/offers/offer-routes.ts";
import { progressRoutes } from "../modules/analytics/progress-routes.ts";
import { interviewRoutes } from "../modules/interviews/interview-routes.ts";
import { studyRoutes } from "../modules/learning/study-routes.ts";
import { placementRoutes } from "../modules/placement/placement-routes.ts";
import type { StudyStore } from "../modules/learning/study-store.ts";

// A single local, synthetic identity provider. Every app gets its own records,
// session store and signing secret. None of these are a production data store.
export function demoAccounts(now: () => number, profiles: ProfileStore, resumes: ResumeStore,
  versions: VersionStore, jobs: JobStore, social: SocialStore, study: StudyStore, testDraft?: DraftAdapter,
  testInterview?: TipSelector, voiceMock = false) {
  const router = express.Router({ strict: true, caseSensitive: true });
  const auth = sessions({ secret: randomBytes(32), store: new session.MemoryStore() }, now);
  const students = new Map([
    ["student-a", { label: "Student A", record: "note-a", read: false }],
    ["student-b", { label: "Student B", record: "note-b", read: false }],
  ]);

  router.use(localRequest);
  router.use(auth.middleware);
  router.use("/scholarships", auth.requireOwner, scholarshipRoutes(jobs.scholarships, profiles, now));
  router.use("/offers", auth.requireOwner, offerRoutes(jobs.offers, now));
  router.use("/progress", auth.requireOwner, progressRoutes(jobs, study, now));
  router.use("/interviews", auth.requireOwner, interviewRoutes(jobs, profiles, now, testInterview, voiceMock));
  router.use("/placement", auth.requireOwner, placementRoutes(study, now));
  router.use("/study", auth.requireOwner, studyRoutes(study, profiles, now));
  router.use("/network", auth.requireOwner, networkRoutes(jobs, profiles, now));
  router.use("/social", auth.requireOwner, socialRoutes(profiles, social, now));
  router.use("/jobs", auth.requireOwner, jobRoutes(jobs, versions, profiles, resumes, now, testDraft));
  router.use("/resumes/editor", auth.requireOwner, editorRoutes(versions, profiles, resumes));
  router.use("/resumes", auth.requireOwner, resumeRoutes(resumes, profiles));
  const profile = profileHandlers(profiles);
  router.route("/profile")
    .get(auth.requireOwner, profile.read)
    .post(auth.requireOwner, express.urlencoded({ extended: false, limit: "96kb", parameterLimit: 32 }), profile.save);

  router.use(express.urlencoded({ extended: false, limit: "1kb", parameterLimit: 5 }));
  router.get("/sign-in", (req, res) => res.send(signInPage(destination(req.query.returnTo))));
  router.post("/sign-in", (req, res, next) => {
    const target = destination(req.body?.returnTo);
    const owner = req.body?.account;
    if (typeof owner !== "string" || !students.has(owner)) {
      return res.status(401).send(signInPage(target, "Unable to sign in. Choose a demo account."));
    }
    auth.start(req, owner, (error) => error ? next(error) : res.redirect(303, target));
  });
  router.post("/recover", (req, res) => {
    res.send(signInPage(destination(req.body?.returnTo), "Recovery is unavailable in this demo. No email was sent."));
  });
  router.post("/sign-out", auth.end);

  const refresh = readFileSync(new URL("../modules/dashboard/dashboard-refresh.js", import.meta.url), "utf8");
  router.get("/account/refresh.js", auth.requireOwner, (_req, res) =>
    res.set("X-Content-Type-Options", "nosniff").type("js").send(refresh));
  router.route("/account").get(auth.requireOwner, account).post(auth.requireOwner, account);
  router.post("/account/next", auth.requireOwner, (req, res) => {
    res.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    const { owner } = res.locals;
    const { request, basis, action, untilDay } = req.body ?? {};
    if (Object.keys(req.query).length || Object.keys(req.body ?? {}).length !== 4 ||
        typeof request !== "string" || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(request) ||
        typeof basis !== "string" || !/^[a-f0-9]{64}$/.test(basis) || typeof untilDay !== "string" ||
        (action !== "dismiss" && action !== "reschedule") || (action === "dismiss" && untilDay !== "")) {
      return res.sendStatus(400);
    }
    if (action === "reschedule" && !calendarDay(untilDay)) return res.status(422).send(choiceError(422));
    const session = req.sessionID;
    try {
      const status = study.next.record(owner, session, req.session.identity!.expiresAt, { request, basis, untilDay },
        (time, choices) => {
          const today = utcDay(time);
          if (untilDay && (untilDay <= today || untilDay > dayAt(today, 30))) return;
          const version = study.read(owner);
          if (!version) return;
          const { deadlines } = applicationSummary(jobs.applications.list(owner), [], today);
          const profile = profiles.confirmed(owner)?.revision;
          const current = panel(owner, session, request, time, { today, deadlines, profile }, version, study, choices);
          const { work, title } = current.step;
          if (work && current.form?.basis === basis) return { title, source: work.source, minutes: work.minutes };
        });
      if (status === 303) return res.redirect(303, "/account#step");
      if (status === 401) return res.sendStatus(401);
      res.status(409).send(choiceError(409));
    } catch {
      res.status(503).send(unavailable("/account"));
    }
  });
  router.get("/account/:list", auth.requireOwner, account);
  function account(req: Request, res: Response) {
    // Resolve by session owner first. A supplied ID can only narrow that lookup.
    const { owner } = res.locals;
    const student = students.get(owner);
    const record = req.query.record;
    const list = req.params.list;
    if (list !== undefined && list !== "applications" && list !== "assessed" && list !== "deadlines") return res.sendStatus(404);
    if (!student || Object.keys(req.query).some(k => k !== "record" || list !== undefined) ||
        (record !== undefined && record !== student.record)) {
      return res.sendStatus(404);
    }
    if (req.method === "POST") {
      const status = req.body?.status;
      if (Object.keys(req.body ?? {}).length !== 1 || (status !== "read" && status !== "unread")) {
        return res.sendStatus(400);
      }
      student.read = status === "read";
      return res.redirect(303, `/account?record=${student.record}`);
    }
    res.set({
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "same-origin",
    });
    try {
      const time = now();
      const data = dashboard(owner, time, { profiles, resumes, versions, jobs });
      if (list) return res.send(listPage(list, data));
      const version = study.read(owner);
      const choices = study.next.choices(owner, data.today);
      const next = version ? panel(owner, req.sessionID, randomUUID(), time, data, version, study, choices)
        : { step: onboarding(data), choices };
      res.send(accountPage(student, data, next, !version));
    } catch {
      res.status(503).send(unavailable(list ? "/account/" + list : "/account"));
    }
  }

  const onError: ErrorRequestHandler = (error, _req, res, _next) => {
    res.sendStatus(error.status >= 400 && error.status < 500 ? error.status : 500);
  };
  router.use(onError);
  return router;
}
