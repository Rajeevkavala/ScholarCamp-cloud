import { readFileSync } from "node:fs";
import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import { escape, page } from "../../shared/account-pages.ts";
import { utcDay } from "../jobs/discovery.ts";
import { digest } from "../jobs/job.ts";
import type { JobStore } from "../jobs/job-store.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import { contactFields, labels, projects, types, type Change, type Kind } from "./network.ts";
import { referralRoutes } from "../referrals/referral-routes.ts";
import { basis, contactPage, draftPage, indexPage } from "./network-page.ts";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const contactKeys = [...Object.keys(labels), "job", "code"];
const forms = {
  add: contactKeys, edit: contactKeys, preview: ["kind", "project"], save: ["kind", "project", "text"],
  schedule: ["due"], complete: [], clear: [], sent: ["confirm"], reply: ["confirm"],
  close: [], remove: ["confirm"], delete: ["confirm"],
};
type Action = keyof typeof forms;
const onContact: Action[] = ["edit", "preview", "save", "schedule", "complete", "clear", "delete"];
const onEntry: Action[] = ["save", "sent", "reply", "close", "remove"];

function validate(body: Record<string, string>, allowed: Action[]) {
  const action = allowed.find(a => a === body?.action);
  if (!action || !uuid.test(body.request) || !/^(0|[1-9]\d{0,9})$/.test(body.revision)) return;
  const keys = ["request", "basis", "revision", "action", ...forms[action]];
  if (forms[action] === contactKeys && body.confirmCode === "yes") keys.push("confirmCode");
  if (Object.keys(body).length !== keys.length || keys.some(k => typeof body[k] !== "string") ||
      (keys.includes("confirm") && body.confirm !== "yes") || (body.job && !uuid.test(body.job))) return;
  return action;
}

export function networkRoutes(jobs: JobStore, profiles: ProfileStore, now: () => number) {
  const router = express.Router({ strict: true, caseSensitive: true });
  const store = jobs.network;
  const editor = readFileSync(new URL("./network-editor.js", import.meta.url), "utf8");
  router.use((req, res, next) => {
    res.set({
      "Content-Security-Policy": "default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
      "Referrer-Policy": "same-origin", "X-Content-Type-Options": "nosniff",
    });
    if (Object.keys(req.query).length) return res.sendStatus(400);
    next();
  });
  router.use("/referrals", referralRoutes(jobs, profiles, now));
  router.get("/editor.js", (_req, res) => res.type("js").send(editor));
  const parse = express.urlencoded({ extended: false, inflate: false, limit: "12kb", parameterLimit: 11 });

  const handle: RequestHandler = (req, res) => {
    const { owner } = res.locals;
    const identity = req.session.identity;
    if (!identity || identity.owner !== owner || identity.expiresAt <= now()) return res.sendStatus(401);
    const id = req.params.id ?? "";
    const draft = req.params.draft ?? "";
    if (typeof id !== "string" || typeof draft !== "string" ||
        (id && !uuid.test(id)) || (draft && !uuid.test(draft))) return res.sendStatus(404);
    const contact = id ? store.read(owner, id) : undefined;
    const entry = contact?.drafts.find(d => d.id === draft);
    if ((id && !contact) || (draft && !entry)) return res.sendStatus(404);

    const path = "/network" + (id ? "/" + id : "") + (draft ? "/" + draft : "");
    const view = { session: digest(["network", owner, req.sessionID]), path, revision: contact?.revision ?? 0 };
    const options = () => projects(owner, profiles.confirmed(owner));
    if (req.method !== "POST") {
      const today = utcDay(now());
      if (!contact) return res.send(indexPage(view, jobs.list(owner), store.list(owner), today));
      if (entry) return res.send(draftPage(view, contact, entry.kind, entry.project, entry,
        !options().some(p => p.key === entry.project.key)));
      return res.send(contactPage(view, jobs.list(owner), contact, options(), today));
    }

    const fail = (status: number, error: string, existing?: string) =>
      res.status(status).send(page("No changes made", `<p role="alert" tabindex="-1" autofocus>${escape(error)}</p>
        ${existing ? `<p><a href="/network/${existing}">Open existing contact</a></p>` : ""}
        <p><a href="${path}">Reopen latest details</a> · <a href="/network">All contacts</a></p>`));
    const body: Record<string, string> = req.body;
    const action = validate(body, !id ? ["add"] : draft ? onEntry : onContact);
    if (!action) return res.sendStatus(400);
    const revision = Number(body.revision);
    const signature = basis({ ...view, revision }, action, body.request,
      action === "save" ? body.kind : "", action === "save" ? body.project : "");
    if (body.basis !== signature) return fail(409, "Reopen this form in your current session.");
    let change: Change;
    if (action === "add" || action === "edit") {
      const fields = contactFields(body);
      if (typeof fields === "string") return fail(422, fields);
      change = { action, fields };
    } else if (action === "preview" || action === "save") {
      const project = options().find(p => p.key === body.project);
      if (!contact || !Object.hasOwn(types, body.kind)) return res.sendStatus(400);
      if (!project) return fail(409, "Choose a current confirmed project.");
      const kind = body.kind as Kind;
      if (action === "preview") {
        if (revision !== contact.revision) return fail(409, "Contact changed. Review the latest details.");
        return res.send(draftPage(view, contact, kind, project));
      }
      change = { action, kind, project, text: body.text.replace(/\r\n?/g, "\n") };
    } else if (action === "schedule") {
      change = { action, due: body.due };
    } else {
      change = { action };
    }
    const result = store.write(owner, { id, draft, revision, request: body.request, change,
      fingerprint: digest([path, revision, change]) }, identity.expiresAt);
    if ("path" in result) return res.redirect(303, result.path);
    return fail(result.status, result.error, result.existing);
  };
  for (const path of ["/", "/:id", "/:id/:draft"]) router.route(path).get(handle).post(parse, handle);
  router.use((_req, res) => res.sendStatus(404));
  const failure: ErrorRequestHandler = (error, _req, res, next) => {
    if (res.headersSent || (error.status >= 400 && error.status < 500)) return next(error);
    res.status(503).send(page("Networking unavailable", '<p role="alert">Reopen your contacts to check the last saved state.</p><a href="/network">Retry</a>'));
  };
  router.use(failure);
  return router;
}
