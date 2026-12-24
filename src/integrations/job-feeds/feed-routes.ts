import express from "express";
import { page } from "../../shared/account-pages.ts";
import { leverScenarios, leverTransport, sampleTransport, scenarios, type Scenario } from "../../fixtures/demo-feed.ts";
import { site } from "./lever.ts";
import { board, listJobs, listLever } from "./feed.ts";
import type { FeedStatus, FeedStore } from "./feed-store.ts";
import { styles } from "../../modules/jobs/job-page.ts";

const outcomes: Record<FeedStatus["status"], string> = {
  disabled: "Off · No sample loaded",
  ready: "Complete list received",
  empty: "Successful empty list · No current posts",
  timeout: "Timed out",
  limited: "Rate limited (429)",
  unavailable: "Source unavailable",
  partial: "Incomplete response",
  oversize: "Response too large",
  malformed: "Invalid response",
  stale: "Older source data",
};

function statusPage(state: FeedStatus, lever: boolean, conflict = false) {
  const employer = lever ? site.employer : board.employer;
  const failed = !["ready", "empty", "disabled"].includes(state.status);
  return page("Synthetic job feed", `
    <a href="/jobs/discover">← Find opportunities</a>
    <h2>${lever ? "Lever Postings" : "Greenhouse Job Board"} · ${employer}</h2>
    <a href="/jobs/${lever ? "feed" : "lever"}">Synthetic ${lever ? "Greenhouse" : "Lever"} feed</a>
    · <a href="/jobs/searches">Saved searches</a>
    <p>Local samples only. Live verification is pending. Network access and automatic updates are off.</p>
    ${conflict ? '<p role="alert">Another check finished first. Review the latest status and retry.</p>' : ""}
    <section class="panel" aria-label="Source status">
      <p role="${failed ? "alert" : "status"}">${outcomes[state.status]}${failed ?
        (state.retrieved ? " · Last complete list kept" : " · No complete list yet") : ""}</p>
      <dl><dt>Last check</dt><dd>${state.checked ?? "Never"}</dd>
        <dt>Last successful retrieval</dt><dd>${state.retrieved ?? "Never"}</dd>
        <dt>Current synthetic posts</dt><dd>${state.count}</dd></dl>
      <a href="/jobs/discover?company=${encodeURIComponent(employer)}#results">Find jobs at ${employer}</a>
    </section>
    <form method="post" action="/jobs/${lever ? "lever" : "feed"}">
      <label for="scenario">Sample response</label>
      <select id="scenario" name="scenario">${Object.entries(lever ? leverScenarios : scenarios).map(([key, label]) =>
        `<option value="${key}">${label}</option>`).join("")}</select>
      <p class="hint">Runs once for this student. A complete list replaces this source’s active posts and checks your saved searches.
        Saved snapshots stay in your history. ${lever ? "Source update times are unknown." : "Older updates are rejected."}</p>
      <button>Run synthetic check</button>
    </form>`, styles);
}

export function feedRoutes(store: FeedStore, now: () => number, lever = false) {
  const router = express.Router({ strict: true, caseSensitive: true });
  router.get("/", (req, res) => {
    if (Object.keys(req.query).length) return res.sendStatus(400);
    res.send(statusPage(store.status(res.locals.owner), lever));
  });
  router.post("/", express.urlencoded({ extended: false, inflate: false, limit: "1kb", parameterLimit: 2 }),
    async (req, res) => {
      const scenario = req.body?.scenario;
      if (Object.keys(req.query).length || typeof scenario !== "string" || !Object.hasOwn(lever ? leverScenarios : scenarios, scenario) ||
          Object.keys(req.body).length !== 1) return res.sendStatus(400);
      const { owner } = res.locals;
      const { sequence } = store.status(owner);
      const batch = lever ?
        await listLever({ enabled: true, site: site.slug, transport: leverTransport(scenario as Scenario) }) :
        await listJobs({ enabled: true, board: board.slug, transport: sampleTransport(scenario as Scenario) });
      if (batch.status === "disabled") return res.sendStatus(503);
      const live = await new Promise<boolean>(resolve => req.session.reload(error => resolve(!error)));
      const identity = req.session.identity;
      if (!live || !identity || identity.owner !== owner || identity.expiresAt <= now()) return res.sendStatus(401);
      if (!store.record(owner, sequence, batch)) return res.status(409).send(statusPage(store.status(owner), lever, true));
      res.redirect(303, lever ? "/jobs/lever" : "/jobs/feed");
    });
  router.use((_req, res) => res.sendStatus(404));
  return router;
}
