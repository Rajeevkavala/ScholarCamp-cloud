import { isDeepStrictEqual } from "node:util";
import type { RequestHandler } from "express";
import { page } from "./account-pages.ts";
import { rubric, sourceOf } from "./coverage.ts";
import { fromConfirmed, problems, stamp } from "./draft.ts";
import { digest } from "./job.ts";
import type { JobStore } from "./job-store.ts";
import type { ProfileStore } from "./profile-store.ts";
import type { ResumeStore } from "./resume-store.ts";
import { method, plan } from "./tailoring.ts";
import { tailoringPage } from "./tailoring-page.ts";
import type { VersionStore } from "./version-store.ts";

export function tailoringHandler(jobs: JobStore, versions: VersionStore,
  profiles: ProfileStore, resumes: ResumeStore): RequestHandler {
  return (req, res) => {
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
      <p role="alert">The job review, confirmed facts or version history changed. Nothing was saved.</p>
      <a href="${root}">Review the latest terms and choose a version</a>`));
    if (review.rubric !== rubric || jobs.review(owner, job)?.id !== id ||
        !isDeepStrictEqual(review.source, sourceOf(item.listing))) return stale();

    const head = versions.list(owner)[0];
    const profile = profiles.confirmed(owner);
    const facts = fromConfirmed(profile, resumes.confirmedReviews(owner));
    const listing = digest(item.listing);
    const basis = digest([method, owner, job, listing, review.id, rubric, version, head.id,
      profile?.revision, stamp(facts)]);
    const post = req.method === "POST";
    const body = req.body;
    if (post) {
      if (!body || Object.keys(body).length !== 3 ||
          ["basis", "state", "action"].some(k => typeof body[k] !== "string")) return res.sendStatus(400);
      if (body.basis !== basis) return stale();
    }
    const proposal = plan(source.draft, facts, review.groups);
    if (proposal.gaps.length) {
      return res.status(422).send(page("Check the source wording", `
        <p role="alert">V${source.revision} contains lines without matching confirmed facts.
          Check ${proposal.gaps.slice(0, 6).join(" · ")}${proposal.gaps.length > 6 ? " and other lines" : ""}.</p>
        <p>Check the wording against the sources, including hidden sections. Confirm any missing facts first.</p>
        <p><a href="/resumes/editor/versions/${source.id}">Open V${source.revision} and its sources</a></p>
        <a href="/resumes/editor?start=confirmed">Start from current confirmed facts</a>`));
    }

    // The form carries only choices. Recompute every diff and the final text
    // from the same server-resolved inputs, including on a direct save.
    const { changes } = proposal;
    let state: string = post ? body.state : "-".repeat(changes.length);
    if (!/^[-AR]*$/.test(state) || state.length !== changes.length) return res.sendStatus(400);
    const save = post && body.action === "save";
    let focus = -1;
    if (post && !save) {
      const action = /^(accept|reject|undo)-([a-z]+)$/.exec(body.action);
      if (!action) return res.sendStatus(400);
      focus = changes.findIndex(change => change.id === action[2]);
      if (focus < 0) return res.sendStatus(400);
      const choice = action[1] === "accept" ? "A" : action[1] === "reject" ? "R" : "-";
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
      return res.redirect(303, `/resumes/editor/versions/${target}`);
    }
    res.status(save ? 422 : 200).send(tailoringPage({
      root, source, review, listing, basis, proposal, state, focus, error: save, draft: result.draft,
    }));
  };
}
