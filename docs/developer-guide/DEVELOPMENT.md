# Development workflow

Start with the [installation steps](../getting-started/INSTALLATION.md). Work on a branch based on a clean main checkout. Use `npm run dev` for a watch-mode server with the current environment. Use `npm run demo` for isolated interactive work and a separate data root for every experiment.

## Trace a feature

For example, follow **Application tracker** from the dashboard to the jobs router, then src/modules/applications/application-routes.ts. Inspect application.ts for domain rules, application-store.ts for event persistence and application-page.ts for rendered forms. Search tests/integration/jobs.test.mjs for P13 and run the tracker browser driver. Read the [phase map](PROJECT_STRUCTURE.md) for other entry points.

## Change a route or module

1. Define domain types and validation near the feature. Add a module only for a distinct responsibility. Reuse existing contracts for profiles, jobs and uploads.
2. Implement a bounded read or write on its store. Pass the session owner as a separate argument. Parameterize SQL and filter every lookup, update and join by the appropriate owner or owned parent. Use transactions for coupled writes, revision guards for stale forms and idempotent request identifiers for retries.
3. Mount the router behind requireOwner in src/app/accounts.ts or a protected parent router. Validate the exact method, origin, body, query and allowed destination. Preserve the ordering of static paths before dynamic IDs. Update the session return-path allowlist only for safe destinations.
4. Render through the shared page helper. Escape all editable strings, use associated labels, visible focus, semantic headings and status feedback. Add a dedicated local asset route with the right media type and content policy if client behavior is essential.
5. Test the happy path, missing fields, production closure, foreign IDs, expiry, wrong origin, stale revisions and storage failure. Add keyboard and narrow-screen coverage. Run the [verification sequence](../testing/TESTING.md) before review.

## Diagnose a failure

Start with the smallest failing suite. In an activated shell use `node --inspect-brk src/app/server.ts` on loopback for local debugging. Avoid logging request bodies, sessions, document contents and absolute private paths. Inspect database copies read-only. If a packaged run fails, compare the working directory, Python path, platform, node_modules and module-relative asset URLs. The offline verifier uses the Git index, so stage the intended files and check for unstaged edits first.

## Extend an adapter

Study the transport in src/integrations/job-feeds/feed.ts and the local suggestion interface in src/integrations/drafting/drafting.ts. Inject a deterministic test double. Bound payloads, deadlines and retries, abort stalled reads and retain the last valid snapshot on failure. Test malformed responses and duplicate retries. Keep the demo offline. A real provider requires a separate privacy, authorization and operational review.
