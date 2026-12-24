import { isDeepStrictEqual } from "node:util";
import { randomUUID } from "node:crypto";
import { generate, intent, localDraft, optionsFor, selectFacts, type DraftAdapter } from "../../integrations/drafting/drafting.ts";
import type { RequestHandler } from "express";
import { page } from "../../shared/account-pages.ts";
import { rubric, sourceOf } from "../ats/coverage.ts";
import { fromConfirmed, problems, stamp } from "../resumes/draft.ts";
import { digest } from "../jobs/job.ts";
import type { JobStore } from "../jobs/job-store.ts";
import type { ProfileStore } from "../profile/profile-store.ts";
import type { ResumeStore } from "../resumes/resume-store.ts";
import { method, plan, type Highlight } from "./tailoring.ts";
import { tailoringPage } from "./tailoring-page.ts";
import type { VersionStore } from "../resumes/version-store.ts";

type Pending = { id: string; basis: string; ids: string[]; choice: string; mode: Highlight["mode"] };
declare module "express-session" {
  interface SessionData {
    suggestion?: Pending;
  }
}

const failures = {
  invalid: [422, "The draft did not match the selected evidence. Check your selection and try again."],
  unavailable: [503, "Drafting is unavailable. Retry or continue with the other changes."],
  timeout: [504, "Drafting timed out. Retry or continue with the other changes."],
  cancelled: [200, "Drafting cancelled. No version was saved."],
} as const;

export function tailoringHandler(jobs: JobStore, versions: VersionStore,
  profiles: ProfileStore, resumes: ResumeStore, now: () => number, testDraft?: DraftAdapter) {
  const handle = (operation: "review" | "draft" | "local"): RequestHandler => async (req, res) => {
    if (Object.keys(req.query).length) return res.sendStatus(400);
    const { job, review: id, version } = req.params;
    if (typeof job !== "string" || typeof id !== "string" || typeof version !== "string") return res.sendStatus(404);
    const owner = res.locals.owner;
    const item = jobs.opportunity(owner, job);
    const review = jobs.review(owner, job, id);
    const source = versions.read(owner, version);
    if (!item || !review || !source) return res.sendStatus(404);
    const root = `/jobs/${item.id}/coverage`;
    const stale = () => res.status(409).send(page("Review changed", `
      <p role="alert">The job review, confirmed facts or version history changed, or the suggestion expired. Nothing was saved.</p>
      <a href="${root}">Review the latest terms and choose a version</a>`));
    if (review.rubric !== rubric || jobs.review(owner, job)?.id !== id ||
        !isDeepStrictEqual(review.source, sourceOf(item.listing))) return stale();

    const listing = digest(item.listing);
    function snapshot() {
      const head = versions.list(owner)[0];
      const profile = profiles.confirmed(owner);
      const facts = fromConfirmed(profile, resumes.confirmedReviews(owner));
      const basis = digest([method, owner, job, listing, id, rubric, version, head.id, profile?.revision, stamp(facts)]);
      return { head, facts, basis };
    }
    const { head, facts, basis } = snapshot();
    const post = req.method === "POST";
    const drafting = operation !== "review";
    const body = req.body;
    if (post) {
      const keys = drafting ? ["basis", "state", "fact", "intent"] : ["basis", "state", "action", "suggestion"];
      if (!body || Object.keys(body).some(k => !keys.includes(k)) || typeof body.basis !== "string" ||
          typeof body.state !== "string" || (drafting ? body.intent !== intent : typeof body.action !== "string") ||
          (body.suggestion !== undefined && typeof body.suggestion !== "string")) return res.sendStatus(400);
      if (body.basis !== basis) return stale();
    }
    let proposal = plan(source.draft, facts, review.groups);
    if (proposal.gaps.length) {
      return res.status(422).send(page("Check the source wording", `
        <p role="alert">V${source.revision} contains lines without matching confirmed facts.
          Check ${proposal.gaps.slice(0, 6).join(" · ")}${proposal.gaps.length > 6 ? " and other lines" : ""}.</p>
        <p>Check the wording against the sources, including hidden sections. Confirm any missing facts first.</p>
        <p><a href="/resumes/editor/versions/${source.id}">Open V${source.revision} and its sources</a></p>
        <a href="/resumes/editor?start=confirmed">Start from current confirmed facts</a>`));
    }

    const options = optionsFor(source.draft, proposal, review.groups, basis);
    const adapter = operation === "local" ? localDraft : testDraft ?? localDraft;
    const mode = adapter === localDraft ? "Local rules" : "Server test double";
    let state: string = post ? body.state : "-".repeat(proposal.changes.length);
    const reviewing = post && body.suggestion !== undefined;
    if (!/^[-AR]*$/.test(state) || state.length !== proposal.changes.length + Number(reviewing)) {
      return res.sendStatus(400);
    }
    let pending: Pending | undefined;
    let notice = "";
    let selected: string[] = [];
    let status = 200;
    let focus = -1;

    if (drafting) {
      const input = options && selectFacts(options, body.fact);
      if (!input) {
        status = 422;
        notice = "Choose one to four available skills from this version and review.";
        const submitted = Array.isArray(body.fact) ? body.fact : [body.fact];
        selected = options?.choices.filter(c => submitted.includes(c.id)).map(c => c.id) ?? [];
      } else {
        selected = input.facts.map(f => f.id);
        const cancel = new AbortController();
        const stop = () => cancel.abort();
        res.once("close", stop);
        const result = await generate(adapter, input, cancel.signal);
        res.off("close", stop);
        if (res.destroyed || cancel.signal.aborted) return;
        // Recheck live session and source revisions across the asynchronous boundary.
        const live = await new Promise<boolean>(resolve => req.session.reload(error => resolve(!error)));
        const identity = req.session.identity;
        if (res.destroyed) return;
        if (!live || !identity || identity.owner !== owner || identity.expiresAt <= now()) return res.sendStatus(401);
        if (snapshot().basis !== basis || jobs.review(owner, job)?.id !== id ||
            digest(jobs.opportunity(owner, job)?.listing ?? null) !== listing) return stale();
        if (result.status === "ready") {
          // One transient review per session. No adapter wording or raw facts are stored.
          pending = { id: randomUUID(), basis, ids: result.ids, mode, choice: "-" };
          req.session.suggestion = pending;
          focus = state.length;
          state += "-";
        } else {
          [status, notice] = failures[result.status];
        }
      }
    } else if (reviewing) {
      pending = req.session.suggestion;
      if (!pending || pending.id !== body.suggestion || pending.basis !== basis) return stale();
      if (state.at(-1) !== pending.choice) return res.sendStatus(400);
    }
    const cancelDraft = reviewing && body.action === "cancel-draft";
    if (cancelDraft) {
      delete req.session.suggestion;
      pending = undefined;
      state = state.slice(0, -1);
      notice = failures.cancelled[1];
    }
    if (pending) {
      const ids = pending.ids;
      if (!options || !selectFacts(options, ids)) return stale();
      const sourceLines = ids.map(key => options.choices.find(c => c.id === key)!.line);
      proposal = plan(source.draft, facts, review.groups, { sourceLines, mode: pending.mode });
    }

    // Recompute the entire diff from approved source lines, including on save.
    const { changes } = proposal;
    const save = post && !drafting && body.action === "save";
    if (post && !drafting && !save && !cancelDraft) {
      const action = /^(accept|reject|undo)-([a-z]+)$/.exec(body.action);
      if (!action) return res.sendStatus(400);
      focus = changes.findIndex(change => change.id === action[2]);
      if (focus < 0) return res.sendStatus(400);
      const choice = action[1] === "accept" ? "A" : action[1] === "reject" ? "R" : "-";
      if (pending && changes[focus].highlight) pending.choice = choice;
      state = state.slice(0, focus) + choice + state.slice(focus + 1);
    }
    const accepted = changes.filter((_, i) => state[i] === "A");
    const result = proposal.apply(accepted.map(c => c.id));
    if (save && accepted.length) {
      if (problems(result.draft).length) return res.sendStatus(422);
      const target = versions.appendVariant(owner, head.id, result.draft, {
        method, source: source.id, sourceRevision: source.revision,
        job, listing, title: item.listing.title, employer: item.listing.employer,
        review: id, reviewRevision: review.revision, rubric, changes: accepted, claims: result.claims,
      });
      if (!target) return stale();
      delete req.session.suggestion;
      return res.redirect(303, `/resumes/editor/versions/${target}`);
    }
    res.status(save ? 422 : status).send(tailoringPage({
      root, source, review, listing, basis, proposal, state, focus, error: save, draft: result.draft,
      drafting: { mode: pending?.mode ?? mode, options, selected, notice, failed: status >= 400, suggestion: pending?.id },
    }));
  };
  return { review: handle("review"), draft: handle("draft"), local: handle("local") };
}
