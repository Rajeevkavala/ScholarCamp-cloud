import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import { page } from "../../shared/account-pages.ts";
import { digest } from "../jobs/job.ts";
import { difficulties, indiaDay, questions, topics, views } from "./placement.ts";
import { keyFor } from "./placement-keys.ts";
import { answerPage, bankPage, basis, resultPage } from "./placement-page.ts";
import { initial, type Change } from "./placement-store.ts";
import { prepRoutes } from "./prep-routes.ts";
import type { StudyStore } from "../learning/study-store.ts";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

function parseChange(body: Record<string, string>): Change | undefined {
  if (!body || !uuid.test(body.request) || !/^(0|[1-9]\d{0,9})$/.test(body.revision) ||
      ["action", "revision", "request", "basis"].some(k => typeof body[k] !== "string")) return;
  const { action } = body;
  const count = Object.keys(body).length;
  if (count === 5 && (action === "answer" || action === "retry") && typeof body.response === "string") {
    return { action, response: body.response };
  }
  if (count === 5 && action === "schedule" && typeof body.due === "string") return { action, due: body.due };
  if (count === 4 && (action === "bookmark" || action === "unbookmark" || action === "clear")) return { action };
}

export function placementRoutes(study: StudyStore, now: () => number) {
  const store = study.placement;
  const router = express.Router({ strict: true, caseSensitive: true });
  router.use((_req, res, next) => {
    res.set({
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
    });
    next();
  });
  router.use("/track", prepRoutes(study, now));
  const parse = express.urlencoded({ extended: false, inflate: false, limit: "1kb", parameterLimit: 6 });

  router.get("/", (req, res) => {
    const { topic = "", difficulty = "", view = "all" } = req.query;
    if (Object.keys(req.query).some(k => !["topic", "difficulty", "view"].includes(k)) ||
        typeof topic !== "string" || (topic && !Object.hasOwn(topics, topic)) ||
        typeof difficulty !== "string" || (difficulty && !Object.hasOwn(difficulties, difficulty)) ||
        typeof view !== "string" || !Object.hasOwn(views, view)) return res.sendStatus(400);
    res.send(bankPage({ topic, difficulty, view: view as keyof typeof views }, store.list(res.locals.owner), indiaDay(now())));
  });

  const handle: RequestHandler = (req, res) => {
    const { owner } = res.locals;
    const identity = req.session.identity;
    if (!identity || identity.owner !== owner || identity.expiresAt <= now()) return res.sendStatus(401);
    if (Object.keys(req.query).length) return res.sendStatus(400);
    const q = questions.find(item => item.id === req.params.question);
    const attempt = req.params.attempt;
    if (!q || (attempt !== undefined && (typeof attempt !== "string" || !uuid.test(attempt)))) return res.sendStatus(404);
    const session = digest(["placement", owner, req.sessionID]);
    const item = store.list(owner).find(row => row.question === q.id) ?? initial(q.id);
    const view = { session, question: q.id, revision: item.revision };
    const path = "/placement/" + q.id;
    if (req.method === "POST") {
      const change = parseChange(req.body);
      if (!change) return res.sendStatus(400);
      const { request } = req.body;
      const revision = Number(req.body.revision);
      const stale = () => res.status(409).send(page("Question changed",
        `<p role="alert">Reopen this question in the current session before trying again.</p><a href="${path}">Open question</a>`));
      if (basis({ ...view, revision }, change.action, request) !== req.body.basis) return stale();
      const result = store.write(owner, q, { request, revision, change }, identity.expiresAt);
      if (result === 409) return stale();
      if (result === 401) return res.sendStatus(401);
      if (result === 422) {
        if ("response" in change) return res.status(422).send(answerPage(q, item, view, "Use the requested format. No attempt was recorded."));
        return res.status(422).send(page("Review unchanged",
          `<p role="alert">Use a real India date from today through 2099.</p><a href="${path}">Open question</a>`));
      }
      return res.redirect(303, result);
    }

    if (req.route.path === "/:question/retry") {
      if (!item.attempts) return res.sendStatus(404);
      return res.send(answerPage(q, item, view));
    }
    if (!attempt && !item.attempts) return res.send(answerPage(q, item, view));
    const history = store.history(owner, q.id, attempt);
    // No route serializes a key without the owner's matching saved attempt.
    if (!history.length) return res.sendStatus(404);
    return res.send(resultPage(q, item, view, history, keyFor(q), indiaDay(now())));
  };
  router.route("/:question").get(handle).post(parse, handle);
  router.get("/:question/retry", handle);
  router.get("/:question/attempt/:attempt", handle);
  router.use((_req, res) => res.sendStatus(404));
  const failure: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent || (error.status >= 400 && error.status < 500)) return next(error);
    res.status(503).send(page("Practice unavailable",
      '<p role="alert">Check your saved attempts before trying again.</p><a href="/placement">Open practice</a>'));
  };
  router.use(failure);
  return router;
}
