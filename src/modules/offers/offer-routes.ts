import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import { page } from "../../shared/account-pages.ts";
import { digest } from "../jobs/job.ts";
import { comparisonPage, editBasis, editPage } from "./offer-page.ts";
import type { OfferStore } from "./offer-store.ts";
import { defaults, validate, type Offer } from "./offers.ts";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;

export function offerRoutes(store: OfferStore, now: () => number) {
  const router = express.Router({ strict: true, caseSensitive: true });
  router.use((req, res, next) => {
    res.set({
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
    });
    if (Object.keys(req.query).length) return res.sendStatus(400);
    next();
  });
  router.get("/", (_req, res) => res.send(comparisonPage(store.read(res.locals.owner))));

  const edit: RequestHandler = (req, res) => {
    const { slot, section } = req.params;
    if ((slot !== "a" && slot !== "b") || (section !== "terms" && section !== "assumptions")) return res.sendStatus(404);
    const { owner } = res.locals;
    const identity = req.session.identity;
    if (!identity || identity.owner !== owner || identity.expiresAt <= now()) return res.sendStatus(401);
    const session = digest(["offers", owner, req.sessionID]);
    if (req.method !== "POST") {
      const pair = store.read(owner);
      return res.send(editPage(slot, section, pair.revision, session, pair[slot][section]));
    }

    const body: Record<string, string> = req.body;
    const fields = Object.keys(defaults[section]);
    const keys = ["revision", "request", "basis", ...fields];
    if (!body || Object.keys(body).length !== keys.length || keys.some(k => typeof body[k] !== "string") ||
        !uuid.test(body.request) || !/^(0|[1-9]\d{0,9})$/.test(body.revision)) return res.sendStatus(400);
    const revision = Number(body.revision);
    const stale = () => res.status(409).send(page("Reopen the comparison",
      '<p role="alert">This form or session changed. No changes saved.</p><a href="/offers">Compare offers</a>'));
    if (body.basis !== editBasis(session, slot, section, revision, body.request)) return stale();
    const data = Object.fromEntries(fields.map(k => [k, body[k]]));
    const errors = validate(section, data);
    if (Object.keys(errors).length) {
      if (store.read(owner).revision !== revision) return stale();
      return res.status(422).send(editPage(slot, section, revision, session, data, errors));
    }
    const update = section === "terms"
      ? { section, data: data as Offer["terms"] } as const
      : { section, data: data as Offer["assumptions"] } as const;
    const result = store.save(owner, { ...update, slot, revision, request: body.request }, identity.expiresAt);
    if (result === 409) return stale();
    if (result === 401) return res.sendStatus(401);
    res.redirect(303, "/offers");
  };
  const parse = express.urlencoded({ extended: false, inflate: false, limit: "8kb", parameterLimit: 24 });
  router.route("/:slot/:section").get(edit).post(parse, edit);
  router.use((_req, res) => res.sendStatus(404));
  const fail: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent || (error.status >= 400 && error.status < 500)) return next(error);
    res.status(503).send(page("Offers unavailable",
      '<p role="alert">Check your last saved comparison before retrying.</p><a href="/offers">Reopen comparison</a>'));
  };
  router.use(fail);
  return router;
}
