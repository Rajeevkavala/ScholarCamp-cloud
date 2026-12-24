import express, { type ErrorRequestHandler } from "express";
import { page } from "../../shared/account-pages.ts";
import { edits, formKeys, fromConfirmed, problems, stamp } from "./draft.ts";
import { comparisonPage, editorPage, versionPage } from "./editor-page.ts";
import { exportPage } from "./export-page.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import type { ResumeStore } from "./resume-store.ts";
import type { VersionStore } from "./version-store.ts";

const root = "/resumes/editor";
const failure = (message: string) => page("Résumé versions",
  `<p role="alert">${message}</p><a href="${root}">Reopen editor</a>`);

// Nested behind the same live session, no-store, origin and form guards as P04.
export function editorRoutes(store: VersionStore, profiles: ProfileStore, resumes: ResumeStore) {
  const router = express.Router({ strict: true, caseSensitive: true });
  const confirmed = (owner: string) => fromConfirmed(profiles.confirmed(owner), resumes.confirmedReviews(owner));

  router.get("/", (req, res) => {
    const owner = res.locals.owner;
    const rows = store.list(owner);
    const current = rows[0] && req.query.start !== "confirmed" ? store.read(owner, rows[0].id) : undefined;
    const draft = current?.draft ?? confirmed(owner);
    res.send(editorPage(draft, rows, current ? "" : stamp(draft)));
  });

  router.post("/", express.urlencoded({ extended: false, inflate: false, limit: "320kb", parameterLimit: 16 }),
    (req, res) => {
      const input = req.body;
      if (!input || Object.entries(input).some(([key, v]) => !formKeys.has(key) || typeof v !== "string")
          || typeof input.base !== "string" || typeof input.source !== "string"
          || (!input.base && !input.source)) return res.sendStatus(400);
      const owner = res.locals.owner;
      const base = input.base || null;
      const previous = base && store.read(owner, base);
      if (base && !previous) return res.sendStatus(404);
      const fresh = input.source || !previous ? confirmed(owner) : undefined;
      const source = fresh ? stamp(fresh) : "";
      const draft = edits(fresh ?? previous!.draft, input);
      if (!draft) return res.sendStatus(400);
      const rows = store.list(owner);
      const conflict = () => res.status(409).send(editorPage(draft, rows, source, [], true));
      if ((rows[0]?.id ?? null) !== base || source !== input.source) return conflict();
      const errors = problems(draft);
      if (errors.length) return res.status(422).send(editorPage(draft, rows, source, errors));
      if (!store.append(owner, base, { draft })) return conflict();
      res.redirect(303, root);
    });

  router.get("/compare", (req, res) => {
    const { from, to } = req.query;
    if (typeof from !== "string" || typeof to !== "string" || from === to) {
      return res.status(400).send(failure("Choose two different versions to compare."));
    }
    const left = store.read(res.locals.owner, from);
    const right = store.read(res.locals.owner, to);
    if (!left || !right) return res.sendStatus(404);
    res.send(comparisonPage(left, right));
  });

  router.get("/versions/:id", (req, res) => {
    const owner = res.locals.owner;
    const version = store.read(owner, req.params.id);
    if (!version) return res.sendStatus(404);
    res.send(versionPage(version, store.list(owner)[0]));
  });

  router.get("/versions/:id/export", (req, res) => {
    const version = store.read(res.locals.owner, req.params.id);
    if (!version) return res.sendStatus(404);
    const style = req.query.style ?? "simple";
    if ((style !== "simple" && style !== "compact") || Object.keys(req.query).some(key => key !== "style")) {
      return res.status(400).send(failure("Choose the simple or compact export style."));
    }
    res.set({ "Referrer-Policy": "no-referrer", "X-DNS-Prefetch-Control": "off" });
    res.send(exportPage(version, style));
  });

  router.post("/versions/:id/restore",
    express.urlencoded({ extended: false, inflate: false, limit: "1kb", parameterLimit: 2 }),
    (req, res) => {
      const owner = res.locals.owner;
      const base = req.body?.base;
      if (!base || typeof base !== "string" || Object.keys(req.body).length !== 1) return res.sendStatus(400);
      const restore = req.params.id;
      if (!store.read(owner, restore) || !store.read(owner, base)) return res.sendStatus(404);
      if (!store.append(owner, base, { restore })) {
        return res.status(409).send(failure("Restore needs an earlier version and a current base. Reopen history and try again."));
      }
      res.redirect(303, root);
    });

  const onError: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.status === 413) return res.status(413).send(failure("Form too large. Go back and shorten the text."));
    if (error.status === 400 || error.status === 415) return res.sendStatus(error.status);
    res.status(503).send(failure("History is unavailable. Go back and copy any unsaved text before retrying."));
  };
  router.use(onError);
  return router;
}
