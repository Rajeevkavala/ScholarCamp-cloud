import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import express, { type ErrorRequestHandler, type Request, type RequestHandler } from "express";
import { page } from "../../shared/account-pages.ts";
import { digest } from "../jobs/job.ts";
import type { JobStore } from "../jobs/job-store.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import { answerLimit, current, snapshot, tracks, type TipSelector, type Track } from "./interview.ts";
import { interviewsPage, roundPage, setupPage } from "./interview-page.ts";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
function exact(body: Record<string, unknown>, ...keys: string[]) {
  return !!body && Object.keys(body).length === keys.length &&
    keys.every(k => Object.hasOwn(body, k) && typeof body[k] === "string");
}

const policy = "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

export function interviewRoutes(jobs: JobStore, profiles: ProfileStore, now: () => number,
  double?: TipSelector, voiceMock = false) {
  // In addition to the demo's exact Host check, require the direct local listener.
  const localVoice = (req: Request) => voiceMock &&
    req.socket.localAddress === "127.0.0.1" && req.socket.remoteAddress === "127.0.0.1" &&
    !Object.keys(req.headers).some(k => k === "forwarded" || k === "via" || k.startsWith("x-forwarded-"));
  const store = jobs.interviews;
  const router = express.Router({ strict: true, caseSensitive: true });
  router.use((_req, res, next) => {
    res.set({
      "Content-Security-Policy": policy, "Permissions-Policy": "microphone=(), camera=()",
      "Referrer-Policy": "same-origin", "X-DNS-Prefetch-Control": "off", "X-Content-Type-Options": "nosniff",
    });
    next();
  });

  if (voiceMock) {
    for (const file of ["voice.js", "voice-session.js"]) {
      const script = readFileSync(new URL("./" + file, import.meta.url), "utf8");
      router.get("/" + file, (req, res) => {
        if (!localVoice(req) || Object.keys(req.query).length) return res.sendStatus(404);
        res.type("js").send(script);
      });
    }
  }

  router.get("/", (req, res) => {
    const { before } = req.query;
    if (Object.keys(req.query).some(k => k !== "before") ||
        (before !== undefined && (typeof before !== "string" || !uuid.test(before)))) return res.sendStatus(400);
    const owner = res.locals.owner;
    res.send(interviewsPage(profiles.confirmed(owner)?.revision, jobs.list(owner).slice(0, 10), store.history(owner, before)));
  });

  const handle: RequestHandler = (req, res) => {
    const owner = res.locals.owner;
    const identity = req.session.identity;
    if (!identity || identity.owner !== owner || identity.expiresAt <= now()) return res.sendStatus(401);
    if (Object.keys(req.query).length) return res.sendStatus(400);
    const key = req.params.job ?? req.params.id;
    if (typeof key !== "string" || !uuid.test(key)) return res.sendStatus(404);
    const view = digest(["interviews", owner, req.sessionID]);
    const stale = () => res.status(409).send(page("Reopen this round",
      '<p role="alert">The form or its sources changed. Reopen your latest saved work before continuing.</p>' +
      '<a href="/interviews">All interviews</a>'));
    const done = (result: 303 | 409 | 401, id: string) => result === 409 ? stale() :
      result === 401 ? res.sendStatus(401) : res.redirect(303, "/interviews/" + id);
    const post = req.method === "POST";
    const body = req.body;
    if (req.params.job) {
      const job = jobs.read(owner, key);
      if (!job) return res.sendStatus(404);
      const profile = profiles.confirmed(owner);
      if (!profile) return res.status(409).send(page("Confirm a profile first",
        '<p role="alert">This round needs a confirmed profile revision.</p><a href="/profile">Open profile</a>'));
      const source = snapshot(profile, job);
      if (post && (!exact(body, "basis", "id", "track") || !uuid.test(body.id) ||
          !Object.hasOwn(tracks, body.track))) return res.sendStatus(400);
      const id = post ? body.id : randomUUID();
      const basis = digest([view, "start", source, id]);
      if (!post) return res.send(setupPage(source, id, basis));
      if (basis !== body.basis) return stale();
      return done(store.start(owner, id, source, body.track as Track, identity.expiresAt), id);
    }

    const round = store.read(owner, key);
    if (!round) return res.sendStatus(404);
    const basis = digest([view, key, round.revision]);
    const active = current(round);
    const showRound = (error = "") => {
      const voice = !!active && !round.finished && localVoice(req);
      if (voice) res.set("Content-Security-Policy", policy + "; script-src 'self'");
      return res.send(roundPage(round, basis, !!double, error, voice));
    };
    if (!post) return showRound();
    if (!body || typeof body.basis !== "string") return res.sendStatus(400);
    if (basis !== body.basis || round.finished) return stale();
    const { action } = body;
    if (active) {
      if (!exact(body, "action", "basis", "answer") || !["save", "answer", "local", "skip"].includes(action)) {
        return res.sendStatus(400);
      }
    } else if (!exact(body, "action", "basis") || action !== "finish") return res.sendStatus(400);
    const answer = active ? body.answer.replace(/\r\n?/g, "\n") : "";
    if (answer.length > answerLimit || /\p{Cc}/u.test(answer.replace(/[\t\n]/g, "")) ||
        (action === "answer" || action === "local") && !answer.trim()) {
      res.status(422);
      return showRound("Use a non-empty plain text answer within the limit. Any previously saved draft is unchanged.");
    }
    return done(store.update(owner, key, round.revision, action, answer, identity.expiresAt, double), key);
  };
  const parse = express.urlencoded({ extended: false, inflate: false, limit: "24kb", parameterLimit: 3 });
  router.route("/new/:job").get(handle).post(parse, handle);
  router.route("/:id").get(handle).post(parse, handle);
  router.use((_req, res) => res.sendStatus(404));
  const failure: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent || (error.status >= 400 && error.status < 500)) return next(error);
    res.status(503).send(page("Interviews unavailable",
      '<p role="alert">Check your last saved round before retrying.</p><a href="/interviews">Open interviews</a>'));
  };
  router.use(failure);
  return router;
}
