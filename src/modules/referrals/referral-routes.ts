import express, { type RequestHandler } from "express";
import { escape, page } from "../../shared/account-pages.ts";
import { utcDay } from "../jobs/discovery.ts";
import { digest } from "../jobs/job.ts";
import type { JobStore } from "../jobs/job-store.ts";
import { projects } from "../networking/network.ts";
import { basis } from "../networking/network-page.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import { currentContact, pinContact, pinJob, root, sameCompany, transitions, type Change, type Stage } from "./referral.ts";
import { choices, referralIndex, referralPage } from "./referral-page.ts";

const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const selection = ["contact", "project"];
const reminder = ["next", "due"];
const forms = {
  preview: selection, plan: [...selection, ...reminder, "text", "confirm"],
  edit: ["text"], schedule: reminder,
};

function validate(body: Record<string, string>, choosing: boolean) {
  const action = body?.action;
  if (typeof action !== "string") return;
  const stage = Object.hasOwn(transitions, action) && action !== "Planned";
  if (!stage && !Object.hasOwn(forms, action)) return;
  if (choosing !== (action === "preview" || action === "plan")) return;
  const fields = stage ? [] : forms[action as keyof typeof forms];
  const keys = ["request", "revision", "action", "basis", ...fields];
  if (Object.keys(body).length !== keys.length || keys.some(k => typeof body[k] !== "string") ||
      !uuid.test(body.request) || !/^(0|[1-9]\d{0,9})$/.test(body.revision) ||
      (choosing && (!uuid.test(body.contact) || !/^[a-f0-9]{64}$/.test(body.project))) ||
      (action === "plan" && body.confirm !== "yes")) return;
  return action as keyof typeof forms | Stage;
}

// Mounted beneath the private network router. Inherit its session, origin, CSP and query guards.
export function referralRoutes(jobs: JobStore, profiles: ProfileStore, now: () => number) {
  const router = express.Router({ strict: true, caseSensitive: true });
  const store = jobs.referrals;
  const parse = express.urlencoded({ extended: false, inflate: false, limit: "12kb", parameterLimit: 11 });
  router.get("/", (_req, res) => {
    const { owner } = res.locals;
    res.send(referralIndex(jobs.list(owner), store.list(owner), utcDay(now())));
  });
  const handle: RequestHandler = (req, res) => {
    const { owner } = res.locals;
    const identity = req.session.identity;
    if (!identity || identity.owner !== owner || identity.expiresAt <= now()) return res.sendStatus(401);
    const id = req.params.job ?? req.params.id;
    if (typeof id !== "string" || !uuid.test(id)) return res.sendStatus(404);
    const imported = req.params.job ? jobs.read(owner, id) : undefined;
    const job = imported && pinJob(id, imported.listing, imported.importedAt);
    const record = req.params.id ? store.read(owner, id) : undefined;
    if (!job && !record) return res.sendStatus(404);

    const path = root + (job ? "/job/" : "/") + id;
    const view = { session: digest(["referrals", owner, req.sessionID]), path, revision: record?.revision ?? 0 };
    const options = () => projects(owner, profiles.confirmed(owner));
    const today = utcDay(now());
    if (req.method !== "POST") {
      if (job) {
        const contacts = jobs.network.list(owner).filter(c => sameCompany(c.company, job.employer));
        return res.send(choices(view, job, contacts, options()));
      }
      if (!record) return res.sendStatus(404);
      const stale = !currentContact(record, jobs.network.read(owner, record.contact.id)) ||
        !options().some(p => p.key === record.project.key);
      return res.send(referralPage(view, record, today, record, stale));
    }

    const body: Record<string, string> = req.body;
    const action = validate(body, !!job);
    if (!action) return res.sendStatus(400);
    const fail = (status: number, error: string, existing?: string) =>
      res.status(status).send(page("No changes made", `<p role="alert" tabindex="-1" autofocus>${escape(error)}</p>
        ${existing ? `<a href="${root}/${existing}">Open active request</a>` : ""}
        <p><a href="${path}">Review latest details</a> · <a href="${root}">Referral history</a></p>`));
    const revision = Number(body.revision);
    const request = body.request;
    const signature = (pin = "") => basis({ ...view, revision }, action, request, pin);
    const stale = () => fail(409, "Review the latest contact, job and confirmed project in this session.");
    if (action !== "plan" && body.basis !== signature()) return stale();
    const text = body.text?.replace(/\r\n?/g, "\n");
    let change: Change;
    if (action === "preview" || action === "plan") {
      const contact = jobs.network.read(owner, body.contact);
      if (!job || !contact) return res.sendStatus(404);
      if (!sameCompany(contact.company, job.employer)) return fail(422, "Choose a contact at this exact company.");
      const project = options().find(p => p.key === body.project);
      if (!project) return stale();
      const sources = { job, contact: pinContact(contact), project };
      if (action === "preview") {
        const closed = store.endedCount(owner, contact.id, job.id);
        return res.send(referralPage({ ...view, revision: closed }, sources, today));
      }
      if (body.basis !== signature(digest(sources))) return stale();
      change = { action, sources, text, reminder: { next: body.next, due: body.due } };
    } else if (action === "edit") {
      change = { action, text };
    } else if (action === "schedule") {
      change = { action, reminder: { next: body.next, due: body.due } };
    } else {
      change = { action: "stage", target: action };
    }
    const result = store.write(owner, { id: record?.id ?? "", request, revision, change }, identity.expiresAt);
    if ("id" in result) return res.redirect(303, root + "/" + result.id);
    return fail(result.status, result.error, result.existing);
  };
  for (const path of ["/job/:job", "/:id"]) router.route(path).get(handle).post(parse, handle);
  router.use((_req, res) => res.sendStatus(404));
  return router;
}
