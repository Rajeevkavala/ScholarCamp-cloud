import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import { page } from "../../shared/account-pages.ts";
import { digest } from "../jobs/job.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import { catalog, comparison, detailPage, formBasis, newPage } from "./scholarship-page.ts";
import { checklist, emptyQuery, fields, kinds, levels, path, statuses, validate, views,
  type Fields, type Progress } from "./scholarship.ts";
import type { Change, ScholarshipStore } from "./scholarship-store.ts";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const validId = (id: unknown): id is string => typeof id === "string" && (uuid.test(id) || /^sample-[a-z]{1,20}$/.test(id));

export function scholarshipRoutes(store: ScholarshipStore, profiles: ProfileStore, now: () => number) {
  const router = express.Router({ strict: true, caseSensitive: true });
  router.use((req, res, next) => {
    res.set({
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "same-origin", "X-DNS-Prefetch-Control": "off", "X-Content-Type-Options": "nosniff",
    });
    res.locals.view = digest(["scholarships", res.locals.owner, req.sessionID]);
    next();
  });
  router.get("/", (req, res) => {
    if (Object.entries(req.query).some(([k, v]) => !Object.hasOwn(emptyQuery, k) || typeof v !== "string")) {
      return res.sendStatus(400);
    }
    const query = { ...emptyQuery, ...req.query };
    if (query.q.length > 80 || /\p{Cc}/u.test(query.q) || !Object.hasOwn(views, query.view) ||
        (query.level && !Object.hasOwn(levels, query.level)) || (query.kind && !Object.hasOwn(kinds, query.kind))) {
      return res.sendStatus(400);
    }
    const { owner } = res.locals;
    res.send(catalog(store.list(owner), query, profiles.confirmed(owner), now()));
  });

  router.get("/compare", (req, res) => {
    const { left, right } = req.query;
    if (Object.keys(req.query).length !== 2 || !validId(left) || !validId(right) || left === right) {
      return res.status(400).send(page("Choose two different listings",
        `<p role="alert">Both choices are required.</p><a href="${path}#compare">Return to comparison choices</a>`));
    }
    const { owner } = res.locals;
    const all = store.list(owner);
    const a = all.find(e => e.listing.id === left), b = all.find(e => e.listing.id === right);
    if (!a || !b) return res.sendStatus(404);
    res.send(comparison([a, b], profiles.confirmed(owner), now()));
  });

  const handle: RequestHandler = (req, res) => {
    const { owner, view } = res.locals;
    const identity = req.session.identity;
    if (!identity || identity.owner !== owner || identity.expiresAt <= now()) return res.sendStatus(401);
    if (Object.keys(req.query).length) return res.sendStatus(400);
    const id = req.params.id === "new" ? "" : req.params.id;
    if (id !== "" && !validId(id)) return res.sendStatus(404);
    const entry = id ? store.read(owner, id) : undefined;
    if (id && !entry) return res.sendStatus(404);
    if (req.method !== "POST") {
      return res.send(entry ? detailPage(entry, profiles.confirmed(owner), now(), view) : newPage(view));
    }

    const body: Record<string, string> = req.body;
    const common = ["action", "basis", "request", "revision"];
    if (!body || common.some(k => typeof body[k] !== "string") || !uuid.test(body.request) ||
        !/^(0|[1-9]\d{0,9})$/.test(body.revision)) return res.sendStatus(400);
    const { action, basis, request } = body;
    const revision = Number(body.revision);
    const stale = () => res.status(409).send(page("Reopen this listing",
      `<p role="alert">The listing, form or session changed. No update was made.</p><a href="${path}">View listings</a>`));
    if (basis !== formBasis(view, action, id, revision, request)) return stale();
    function exact(keys: string[]) {
      return Object.keys(body).length === common.length + keys.length && keys.every(k => typeof body[k] === "string");
    }
    let change: Change;
    if (!id && action === "create" && revision === 0 && exact(fields)) {
      const input = Object.fromEntries(fields.map(k => [k, body[k].trim()])) as Fields;
      const errors = validate(input, now());
      if (Object.keys(errors).length) return res.status(422).send(newPage(view, input, errors));
      change = { action, fields: input };
    } else if (id && (action === "save" || action === "remove") && exact([])) {
      change = { action, id, revision };
    } else if (id && action === "update") {
      const done = checklist.filter(k => body[k] === "yes");
      if (!exact(["notes", "status", ...done]) || !Object.hasOwn(statuses, body.status) ||
          body.notes.length > 300 || /\p{Cc}/u.test(body.notes.replace(/[\r\n\t]/g, ""))) return res.sendStatus(400);
      change = { action, id, revision, progress: {
        done, status: body.status as Progress["status"], notes: body.notes.replace(/\r\n?/g, "\n"),
      } };
    } else return res.sendStatus(400);
    const result = store.change(owner, request, change, identity.expiresAt);
    if (result === 409) return stale();
    if (result === 422) return res.status(422).send(page("Manual listing limit",
      `<p role="alert">This demo allows 50 manual listings per student.</p><a href="${path}">View listings</a>`));
    if (typeof result === "number") return res.sendStatus(result);
    res.redirect(303, path + "/" + result);
  };
  const parse = express.urlencoded({ extended: false, inflate: false, limit: "16kb", parameterLimit: 18 });
  router.route("/:id").get(handle).post(parse, handle);
  router.use((_req, res) => res.sendStatus(404));
  const fail: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent || (error.status >= 400 && error.status < 500)) return next(error);
    res.status(503).send(page("Listings unavailable",
      `<p role="alert">Reopen your saved listings before retrying.</p><a href="${path}">Reopen listings</a>`));
  };
  router.use(fail);
  return router;
}
