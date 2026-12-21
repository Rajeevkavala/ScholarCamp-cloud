# ScholarCamp baseline

This page records the historical P01 checkout. For the current dependency install, verification commands and opt-in synthetic accounts, see [P02](phases/P02.md).

P01 adds a local welcome page and process health check. The product architecture, private data flows and MVP remain open. See the [P01 handoff](phases/P01.md) for the tested patch and results.

## Starting checkout

- The configured origin was `https://github.com/Rajeevkavala/ScholarCamp-cloud.git`. All commands below assume the repository root. Use `cd "$(git rev-parse --show-toplevel)"` from any subdirectory of the checkout.
- The only local branch was `work`. Its HEAD matched the remote default branch `main` at `310b9a259b24f4015d01d694a101517de325fbb6`. No checkout, reset or merge was needed.
- Initial status was clean, including untracked and ignored files. Only `README.md` existed. There was no setup work, local instruction file, phase handoff, package manifest, workspace manager, lockfile, web framework, route, authentication, database, AI integration, test harness, build or CI configuration in the checkout.
- `git fsck --no-progress` and `git diff --check` returned 0. Before adding files, `node --test` found zero tests. There was no previous application check to run or failing route to reproduce.
- Tooling observed here included Git 2.56.1, Node.js 24.22.3 with native type stripping, npm 11.19.1, curl 8.14.1, Python 3.12.14, Playwright 1.62.0 and Chromium 156.0.8078.79. No `tsc`, Bun, Deno or Yarn executable was on PATH. The global npm inventory probe failed because the configured global directory was absent. The app uses no global packages.

## Run locally

Use Node 24.2 or later for native TypeScript and `import.meta.main`. No install, account, environment file, database or build step is needed. Run from the checkout root.

```sh
node --test test/smoke.test.mjs
node src/server.ts
```

The equivalent package scripts are `npm --offline test` and `npm --offline start`. Browse to [the local welcome page](http://127.0.0.1:3000/) and follow **Service health**. The listener binds only to loopback. For a busy port, use `PORT=3100 node src/server.ts`. Restart after editing the HTML because the handler reads it once at startup.

## Request path

`src/server.ts` exports a Node HTTP handler and opens the listener only when launched directly. The handler matches the path without the query string. It never uses request text as a file path. The only file read is `src/welcome.html`, which contains the page, styles and decorative SVG.

| Request | Result |
| --- | --- |
| `GET /` | 200, UTF-8 HTML with a welcome heading and a keyboard-accessible link |
| `GET /health` | 200, JSON `{"status":"ok"}` reporting process liveness only |
| `HEAD` on either route | 200 with the corresponding content type and no body |
| Other methods on either route | 405 with `Allow: GET, HEAD` |
| Unknown path | 404 with the fixed text `Not found` |

`test/smoke.test.mjs` uses Node’s test runner, strict assertions and real HTTP requests to the exported handler on an ephemeral loopback port. Fixtures are fixed paths and a static JSON value. The app needs no client scripts, remote assets or stored data.

The first reusable P02 boundary is `handleRequest` in `src/server.ts`. Keep both public routes independent of any future session provider. A protected handler will need server-resolved identity and owner-scoped reads and writes. No auth or storage provider has been chosen. A Vercel build, packaging of the HTML asset and deployment compatibility remain unverified.

## MVP dependency gates

These are future acceptance conditions. Only P01 was worked on here.

| Phase | Requires | Proof before moving on |
| --- | --- | --- |
| P02 | Reviewed P01 | Sign in, reload, expire and sign out. Reject cross-owner reads and changes with two synthetic users. |
| P03 | P02 | Save a partial profile with no work history. Reload it, correct a fact and retain revisions privately. |
| P04 | P03 | Keep original PDF and DOCX bytes private. Reject invalid or oversized uploads without orphaned files. |
| P05 | P04 | Link suggestions to source evidence. Persist only confirmed corrections and allow manual fallback. |
| P06 | P05 | Compare versions and restore into a new revision. Reject stale or unauthorized saves. |
| P07 | P06 | Export only the selected revision as searchable A4. Inspect a two-page example for clipping and reading order. |
| P08 | P03 | Import jobs manually, retain sources and deduplicate equivalent links without merging different roles. |
| P09 | P08 | Filter by student criteria and persist a private shortlist. Repeated saves must leave one record. |
| P10 | P06, P08 | Compute deterministic ATS keyword coverage for the selected version. Explain matches and avoid double counting. |
| P11 | P03, P08 | Explain repeatable fit scores, mandatory eligibility and unknown evidence separately. |
| P12 | P07, P10, P11 | Review, undo and export a job variant linked to confirmed facts. Preserve the original and reject invented claims. |
| P13 | P06, P08 | Persist one application history per owner and job. Retries must leave a single transition after reload. |
| P14 | P09, P11, P13 | Reconcile dashboard counts and actions to saved records. Clear stale information when users switch. |
| P15 | P12, P14 | Complete core actions at 360 px and by keyboard, including saving a job and changing status without dragging. |
| P16 | P12, P13, P14, P15 | Verify the full synthetic journey twice and record privacy, clean setup, build and browser evidence. |

For P16, use a synthetic 2027 B.Tech applicant in Hyderabad with Java and SQL and a second empty account. Confirm the résumé, edit it, import a job twice, filter, save, compare, tailor and export. A Docker preference must never become a claim. Record the application manually and verify one history and correct dashboard totals after refresh. Check both input formats and deny the second account access to the first account’s records and downloads. Keep all requests local. Record exact commands, revision, browser and pass, fail and skip counts in `docs/scholarcamp/mvp-check.md`. Missing clean setup, build, usable browser or isolation evidence leaves the MVP unverified.
