import { readFileSync } from "node:fs";
import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import { page } from "../../shared/account-pages.ts";
import { digest } from "../jobs/job.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import { blank, combine, fields, method, other, problem, suggestions, targets, type Content } from "./social.ts";
import { editor, savedPage } from "./social-page.ts";
import type { SocialStore } from "./social-store.ts";

const idPattern = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const editKeys = ["action", "base", "request", "basis", "profile", "selected", ...fields];
const restoreKeys = ["action", "base", "request", "basis"];

export function socialRoutes(profiles: ProfileStore, store: SocialStore, now: () => number) {
  const router = express.Router({ strict: true, caseSensitive: true });
  const copy = readFileSync(new URL("./social-copy.js", import.meta.url), "utf8");
  router.use((req, res, next) => {
    res.set({
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
    });
    if (Object.keys(req.query).length) return res.sendStatus(400);
    next();
  });
  router.get("/", (_req, res) => res.redirect(303, "/social/java"));
  router.get("/copy.js", (_req, res) => res.type("js").send(copy));
  const parse = express.urlencoded({ extended: false, inflate: false, limit: "80kb", parameterLimit: 12 });

  const handle: RequestHandler = async (req, res) => {
    const { owner } = res.locals;
    const identity = req.session.identity;
    if (!identity || identity.owner !== owner || identity.expiresAt <= now()) return res.sendStatus(401);
    const session = digest(["social", owner, req.sessionID]);
    const role = req.params.role;
    const id = req.params.id;
    if ((role !== "java" && role !== "analyst") || (id !== undefined &&
        (typeof id !== "string" || !idPattern.test(id)))) return res.sendStatus(404);
    const post = req.method === "POST";
    const body = req.body;
    if (post) {
      const keys = id ? restoreKeys : editKeys;
      if (!body || Object.keys(body).length !== keys.length ||
          keys.some(k => typeof body[k] !== "string") || !idPattern.test(body.request) ||
          (body.base !== "" && !idPattern.test(body.base))) return res.sendStatus(400);
    }
    const destination = (key: string) => res.redirect(303, `/social/${role}/${key}`);
    if (id) {
      const version = store.read(owner, role, id);
      if (!version) return res.sendStatus(404);
      if (!post) return res.send(savedPage(session, role, version, store.history(owner, role)));
      if (body.action !== "restore") return res.sendStatus(400);
      if (digest([session, role, id, body.base]) !== body.basis) return res.sendStatus(409);
      const key = store.append(owner, role, { request: body.request, base: body.base, restore: id,
        fingerprint: digest([owner, role, "restore", id, body.base]) }, identity.expiresAt);
      if (key) return destination(key);
      return res.status(409).send(page("History changed", `<p role="alert">Nothing was restored.</p>
        <a href="/social/${role}/${id}">Review this version again</a>`));
    }

    const profile = profiles.confirmed(owner);
    const revision = profile?.revision ?? 0;
    const switching = post && body.action === "switch";
    const source = switching ? other(role) : role;
    const history = store.history(owner, role);
    const head = history[0]?.id ?? "";
    const options = await suggestions(role, profile);
    if (identity.expiresAt <= now()) return res.sendStatus(401);
    const content: Content = { manual: { ...blank }, accepted: [], profile: revision, method };
    const show = (message = "", status = 200) =>
      res.status(status).send(editor(session, role, content, options, history, message, status >= 400));
    if (!post) {
      const previous = head && store.read(owner, role, head);
      if (!previous) return show();
      content.manual = previous.manual;
      if (previous.profile !== revision || previous.method !== method) {
        return show("Confirmed facts changed. Your saved version is intact. Review additions again for this draft.");
      }
      content.accepted = previous.accepted;
      return show();
    }
    for (const field of fields) content.manual[field] = body[field].replace(/\r\n?/g, "\n");
    const invalid = problem(content.manual);
    if (invalid) return show(invalid, 422);
    if (!/^(0|[1-9]\d{0,9})$/.test(body.profile) ||
        digest([session, source, method, Number(body.profile), body.base]) !== body.basis) return res.sendStatus(409);
    if (switching) return show(`Reviewing your manual text for ${targets[role].label}. Selections cleared.`);
    const stale = () => {
      content.accepted = [];
      return show("Facts or history changed. Nothing was saved. Review the latest version before saving your manual text again. Selections cleared.", 409);
    };
    if (String(revision) !== body.profile) return stale();
    const selected: string[] = body.selected ? body.selected.split(",") : [];
    content.accepted = options.filter(a => selected.includes(a.id));
    if (content.accepted.length !== selected.length) return res.sendStatus(400);
    if (body.action === "save") {
      if (!fields.some(f => content.manual[f].trim()) && !content.accepted.length) {
        return show("Enter some manual text or accept an addition before saving.", 422);
      }
      const error = problem(combine(content));
      if (error) return show(error, 422);
      const key = store.append(owner, role, { request: body.request, base: body.base, content,
        fingerprint: digest([owner, role, "save", body.base, content]) }, identity.expiresAt);
      if (!key) return stale();
      return destination(key);
    }
    if (head !== body.base) return stale();
    if (body.action === "review") return show("Draft reviewed. No version saved.");
    const match = /^(accept|undo):(lead|[0-4])$/.exec(body.action);
    const change = options.find(a => a.id === match?.[2]);
    if (!match || !change) return res.sendStatus(400);
    const adding = match[1] === "accept";
    if (adding === selected.includes(change.id)) return res.sendStatus(400);
    if (adding) selected.push(change.id);
    content.accepted = options.filter(a => selected.includes(a.id) && (adding || a.id !== change.id));
    return show(adding ? "Addition accepted in this draft. No version saved." : "Addition undone. Your manual text is unchanged.");
  };
  for (const route of ["/:role", "/:role/:id"]) router.route(route).get(handle).post(parse, handle);
  router.use((_req, res) => res.sendStatus(404));
  const failure: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent || (error.status >= 400 && error.status < 500)) return next(error);
    res.status(503).send(page("Audit unavailable", '<p role="alert">Reopen the audit and check your latest saved version.</p>'));
  };
  router.use(failure);
  return router;
}
