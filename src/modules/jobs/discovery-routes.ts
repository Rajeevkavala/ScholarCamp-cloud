import { readFileSync } from "node:fs";
import express, { type ErrorRequestHandler } from "express";
import { escape, page } from "../../shared/account-pages.ts";
import { parseFilters, queryString, root, utcDay } from "./discovery.ts";
import { opportunityPage, resultsPage } from "./discovery-page.ts";
import type { DiscoveryStore } from "./discovery-store.ts";

const progress = readFileSync(new URL("./discovery-status.js", import.meta.url), "utf8");

export function discoveryRoutes(store: DiscoveryStore, now: () => number) {
  const router = express.Router({ strict: true, caseSensitive: true });
  router.get("/status.js", (_req, res) => res.type("js").send(progress));
  router.use((req, res, next) => {
    const filters = parseFilters(req.query);
    if (!filters) return res.status(422).send(page("Check your filters", `
      <p role="alert">Use one value per filter, up to 100 characters. Enter a four-digit year,
      whole years of experience and a non-negative salary with currency and pay period.</p>
      <a href="${root}">Clear filters</a>`));
    res.locals.filters = filters;
    res.set("Content-Security-Policy", res.get("Content-Security-Policy") + "; script-src 'self'");
    res.set("X-Content-Type-Options", "nosniff");
    next();
  });
  router.get("/", (_req, res) => {
    const { owner, filters } = res.locals;
    const today = utcDay(now());
    res.send(resultsPage(store.search(owner, filters, today), filters, today));
  });
  router.get("/:id", (req, res) => {
    const item = store.opportunity(res.locals.owner, req.params.id);
    if (!item) return res.sendStatus(404);
    const cancelled = req.session.cancelledPractice === item.id;
    if (cancelled) delete req.session.cancelledPractice;
    res.send(opportunityPage(item, res.locals.filters, utcDay(now()), cancelled));
  });
  router.post("/:id/saved", express.urlencoded({ extended: false, inflate: false, limit: "1kb", parameterLimit: 4 }),
    (req, res) => {
      const { action, back } = req.body ?? {};
      if (Object.keys(req.body ?? {}).some(key => key !== "action" && key !== "back") ||
          (action !== "save" && action !== "unsave") ||
          (back !== undefined && back !== "results" && back !== "detail")) return res.sendStatus(400);
      const id = req.params.id;
      if (!store.setSaved(res.locals.owner, id, action === "save")) return res.sendStatus(404);
      const query = queryString(res.locals.filters);
      const detail = root + "/" + encodeURIComponent(id) + query;
      res.redirect(303, back === "results" ? root + query + "#results" : detail + (back === "detail" ? "#bookmark" : ""));
    });
  router.use((_req, res) => res.sendStatus(404));
  const unavailable: ErrorRequestHandler = (error, req, res, next) => {
    if (res.headersSent || (error.status >= 400 && error.status < 500)) return next(error);
    const retry = root + queryString(res.locals.filters ?? {});
    res.status(503).send(page("Opportunities unavailable", `
      <p role="alert">Local storage is unavailable. ${req.method === "POST" ? "Check your saved jobs before retrying." : "Please try again."}</p>
      <a href="${escape(retry)}">Retry results</a>`));
  };
  router.use(unavailable);
  return router;
}
