import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import express, { type ErrorRequestHandler, type Request, type Response } from "express";
import session from "express-session";
import { signInPage } from "./account-pages.ts";
import { dashboard } from "./dashboard.ts";
import { accountPage, listPage, unavailable } from "./dashboard-page.ts";
import { destination, sessions } from "./session.ts";
import { profileHandlers } from "./profile-routes.ts";
import type { ProfileStore } from "./profile-store.ts";
import type { ResumeStore } from "./resume-store.ts";
import { resumeRoutes } from "./resume-routes.ts";
import { editorRoutes } from "./editor-routes.ts";
import type { VersionStore } from "./version-store.ts";
import { jobRoutes } from "./job-routes.ts";
import type { JobStore } from "./job-store.ts";
import type { TipSelector } from "./interview.ts";
import type { DraftAdapter } from "./drafting.ts";
import type { SocialStore } from "./social-store.ts";
import { socialRoutes } from "./social-routes.ts";
import { networkRoutes } from "./network-routes.ts";
import { scholarshipRoutes } from "./scholarship-routes.ts";
import { offerRoutes } from "./offer-routes.ts";
import { progressRoutes } from "./progress-routes.ts";
import { interviewRoutes } from "./interview-routes.ts";
import { studyRoutes } from "./study-routes.ts";
import { placementRoutes } from "./placement-routes.ts";
import type { StudyStore } from "./study-store.ts";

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

  router.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    const host = req.headers.host;
    const port = req.socket.localPort;
    if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
      return res.sendStatus(403);
    }
    if (req.method === "POST") {
      if (req.headers.origin !== `http://${host}`) return res.sendStatus(403);
      if (req.path !== "/resumes" && !req.is("application/x-www-form-urlencoded")) return res.sendStatus(415);
    }
    next();
  });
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

  const refresh = readFileSync(new URL("./dashboard-refresh.js", import.meta.url), "utf8");
  router.get("/account/refresh.js", auth.requireOwner, (_req, res) =>
    res.set("X-Content-Type-Options", "nosniff").type("js").send(refresh));
  router.route("/account").get(auth.requireOwner, account).post(auth.requireOwner, account);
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
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'",
      "Referrer-Policy": "same-origin",
    });
    try {
      const data = dashboard(owner, now(), { profiles, resumes, versions, jobs });
      res.send(list ? listPage(list, data) : accountPage(student, data));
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
