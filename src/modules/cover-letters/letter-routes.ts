import { readFileSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import express, { type RequestHandler } from "express";
import { fromConfirmed, stamp } from "../resumes/draft.ts";
import { digest } from "../jobs/job.ts";
import type { JobStore } from "../jobs/job-store.ts";
import { generate, limit, matches, method, projects, type Sources } from "./letter.ts";
import { detail, editor, recover, root, saved, start } from "./letter-page.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import type { ResumeStore } from "../resumes/resume-store.ts";
import type { VersionStore } from "../resumes/version-store.ts";

export const letterScript = readFileSync(new URL("./letter-editor.js", import.meta.url), "utf8");

export function letterRoutes(jobs: JobStore, versions: VersionStore, profiles: ProfileStore, resumes: ResumeStore) {
  const router = express.Router({ strict: true, caseSensitive: true, mergeParams: true });
  const store = jobs.letters;
  const form = express.urlencoded({ extended: false, inflate: false, limit: "48kb", parameterLimit: 4 });

  const handle: RequestHandler = (req, res) => {
    const { owner } = res.locals;
    const { job, version, id } = req.params;
    if (typeof job !== "string") return res.sendStatus(404);
    const item = jobs.opportunity(owner, job);
    if (!item) return res.sendStatus(404);
    const listing = digest(item.listing);
    const post = req.method === "POST";
    const { action, basis, text } = req.body ?? {};
    const writing = action === "save";
    if (post && (typeof basis !== "string" || typeof action !== "string" ||
        !(id ? ["restore", "approve"] : ["save", "generate"]).includes(action) ||
        (writing && typeof text !== "string") || Object.keys(req.body).length !== (writing ? 3 : 2))) {
      return res.sendStatus(400);
    }
    if (Object.keys(req.query).some(key => id || key !== "attempt") ||
        (req.query.attempt !== undefined && (typeof req.query.attempt !== "string" || !req.query.attempt))) {
      return res.sendStatus(400);
    }
    res.set("Content-Security-Policy", res.get("Content-Security-Policy") + "; script-src 'self'; connect-src 'self'");
    res.set("X-Content-Type-Options", "nosniff");
    const wording: string = writing ? text.replace(/\r\n?/g, "\n") : "";
    const conflict = () => res.status(409).send(recover(
      "The letter, evidence or attempt changed. Review the latest details before continuing.", root(job), writing ? wording : undefined));

    const letter = typeof id === "string" ? store.read(owner, job, id) : undefined;
    if (id && !letter) return res.sendStatus(404);
    const scope = letter?.attempt ?? req.query.attempt;
    const row = typeof scope === "string" && scope ? jobs.applications.read(owner, scope) : undefined;
    if (scope && row?.job.id !== job) return res.sendStatus(404);
    const all = store.list(owner, job);
    const key = letter?.version ?? version;
    if (typeof key !== "string") {
      const choices = versions.list(owner).filter(v => (!v.tailoredJob || v.tailoredJob === job) &&
        (!row || matches(row, job, listing, v.id)));
      return res.send(start(item, choices, all, row));
    }
    const source = versions.read(owner, key);
    if (!source || (source.tailoring && source.tailoring.job !== job)) return res.sendStatus(404);
    const entries = all.filter(e => e.version === key && e.attempt === (row?.id ?? ""));
    const head = entries[0]?.id ?? "";
    const confirmed = fromConfirmed(profiles.confirmed(owner), resumes.confirmedReviews(owner));
    const sources: Sources = {
      job, listing, version: key, revision: source.revision, review: source.tailoring?.review,
      title: item.listing.title, employer: item.listing.employer, examples: projects(source.draft, confirmed),
      attempt: row && { id: row.id, number: row.attempt, revision: row.revision },
    };
    const token = digest([method, owner, sources, stamp(confirmed), head]);
    const compatible = (!row || matches(row, job, listing, key)) &&
      (!source.tailoring || source.tailoring.listing === listing);

    if (letter) {
      const valid = compatible && letter.sources.listing === listing &&
        isDeepStrictEqual(letter.sources.examples, sources.examples);
      const target = row ?? jobs.applications.list(owner, job)[0];
      const link = target && store.link(owner, target.id);
      const approval = valid && target && matches(target, job, listing, key) ? {
        row: target, linked: link?.letter,
        basis: digest([token, "approve", letter.id, target.id, target.revision, link?.sequence]),
      } : undefined;
      const restore = valid ? digest([token, "restore", letter.id]) : "";
      if (!post) {
        const previous = entries.find(e => e.number === letter.number - 1);
        return res.send(detail(letter, entries, previous && store.read(owner, job, previous.id), restore, approval));
      }
      if (action === "approve") {
        if (!approval || approval.basis !== basis || !store.approve(owner, target, letter, link?.sequence ?? 0)) {
          return conflict();
        }
        return res.redirect(303, "/jobs/applications/" + target.id);
      }
      if (!restore || basis !== restore || head === letter.id) return conflict();
      const next = store.append(owner, letter, head, row);
      return next ? res.redirect(303, saved(job, next)) : conflict();
    }

    if (!compatible || (post && basis !== token)) return conflict();
    const generated = generate(sources);
    if (!post) return res.send(editor(sources, entries, token, generated, head ? store.read(owner, job, head) : undefined));
    if (!writing) return generated ? res.json({ text: generated }) : res.sendStatus(422);
    if (!wording.trim() || wording.length > limit || /\p{Cc}/u.test(wording.replace(/[\n\t]/g, ""))) {
      return res.status(422).send(recover("Enter 1 to 4,000 characters without control codes.", root(job), wording));
    }
    const next = store.append(owner, {
      sources, text: wording, mode: wording === generated ? method : "manual",
    }, head, row);
    return next ? res.redirect(303, saved(job, next)) : conflict();
  };

  router.get("/", handle);
  for (const path of ["/edit/:version", "/history/:id"]) router.route(path).get(handle).post(form, handle);
  router.use((_req, res) => res.sendStatus(404));
  return router;
}
