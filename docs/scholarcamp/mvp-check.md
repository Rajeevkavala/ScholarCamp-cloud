# ScholarCamp · Local MVP verification

**Passed in the local demo.** The packaged app completed 2/2 two-account journeys and 1/1 DOCX case. The clean install, strict check, two runtime packages, byte comparison, 92 Node tests, 12 tracker concurrency cases, 26 previous Chromium journeys and 110 responsive checkpoints all passed. There were zero failures or skips in the listed final checks. The [phase results](phases/P16.md#results) give the full breakdown and unexecuted checks.

**Scope** — The synthetic demo on the P16 branch, based on [P15](phases/P15.md) at `f37f56a56a2ab2b994a5b61eddb92cb9486cc2ff`. The [P16 handoff](phases/P16.md) records the regression commands and review limits. All app source, the npm manifest and the npm lockfile are unchanged from P15. The tested source tree is `11f9514869b35417e4555762543693fd02f33b44`. To identify the exact P16 revision in a checkout, run `git rev-parse HEAD HEAD^{tree}` and compare the tree with the final line of the verification run.

## Reproduce from the repository root

Use the chosen revision with a clean working tree. The gate reads the Git index so it can also verify a staged patch before committing. It refuses unstaged tracked changes and checks the tree again after the run. Untracked files and the working directory’s installed modules are excluded.

```sh
git status --short --branch
git rev-parse HEAD HEAD^{tree}
python3 -B test/verify_mvp.py
```

Prerequisites for this offline check are Linux, Git, GNU tar, Node with native TypeScript and SQLite, npm with all locked archives cached, Chromium on PATH, and Python with venv support, POSIX resource limits and the installed distributions in [requirements-mvp.txt](../../requirements-mvp.txt). Set `npm_config_cache` to the existing project package cache if the default cache is empty. The first probe against the default cache stopped with `ENOTCACHED` on wrappy 1.0.2. Selecting the retained P02 cache resolved it. No registry requests or dependency updates were needed.

The run used Node 24.22.3, SQLite 3.54.1, npm 11.19.1, TypeScript 6.0.3, Git 2.56.1, GNU tar 1.35, Python 3.12.14, Playwright 1.62.0 and Chromium 156.0.8078.79. All nine pinned Python distributions were available locally. The new virtual environment used the installed system packages. There was no local Python wheel cache, so installation onto a Python host with no packages remains untested.

## Clean setup and executable package

[The runner](../../scripts/verify_mvp.py) checks out the index into an empty temporary directory with `git checkout-index --all` and a fresh prefix. It verifies there is no existing `node_modules`. It creates a disposable virtual environment with `python3 -m venv --system-site-packages` and prepends its bin directory to PATH for the app, worker and tests. It executes these checks in the clean copy.

```sh
python3 -IBm pip --isolated install --no-index --no-cache-dir --disable-pip-version-check -q -r requirements-mvp.txt
python3 -IBc "import pypdf, resource, playwright, PIL, reportlab, pymupdf"
npm ci --offline --ignore-scripts --no-audit --no-fund --no-update-notifier --logs-max=0
npm --offline --no-update-notifier run check
npm --offline --no-update-notifier run test
node --check src/dashboard-refresh.js
node --check src/discovery-status.js
python3 -B test/application_concurrency.py
```

The full lockfile install added 86 packages. Node executes `src/server.ts` directly and the project has no separate compile or bundle script. The type check emits no files. The executable check builds a Linux runtime archive twice in independent directories. Each starts with only the 49 files under `src`, `package.json` and `package-lock.json`. Each production-only install adds 73 packages. The runner normalizes tar entry order, timestamps and ownership.

```sh
npm ci --offline --ignore-scripts --no-audit --no-fund --no-update-notifier --logs-max=0 --omit=dev
tar --sort=name --format=gnu --mtime=@0 --owner=0 --group=0 --numeric-owner -cf ../app.tar package.json package-lock.json src node_modules
```

The two archives matched byte for byte. Each measured **3,573,760 bytes** with SHA-256 `87fa4124af78221ab997d99a4ddd7eda333364092c64ad80005c104ce8cf21ca` on the tested host. The runner extracts one into a separate empty directory and runs [the browser fixture](../../tests/browser/mvp_browser.py) from the clean checkout with the unpacked app as its working directory. Each server starts with `node src/server.ts`, development mode, demo accounts enabled, an isolated data directory and a random loopback port. The browser loads the welcome HTML and checks the authenticated dashboard and search JavaScript responses. The worker validates and reads the uploaded files. The test checks `/health` for HTTP 200 and the expected JSON and a missing route for HTTP 404.

The archive relies on the host Node and Python runtime, including pypdf. It contains no Git metadata, student data or test drivers. Both archives, unpacked code, disposable environment and synthetic data are temporary. The digest is a repeatability observation for this toolchain. The gate compares fresh outputs every run.

## Two passes on one private data directory

The test runs the same workflow twice, restarting Node and using a fresh browser context between passes. Each pass signs in through the welcome page. The second reopens previously confirmed data, compares record IDs and replays the original save and Applied requests. It avoids creating another upload, profile revision or résumé version by reading back those records. It repeats the import, term review, fit recording, tailoring preview and PDF generation. The deadline is fixed once per fixture at three days after the current UTC date. Server-generated IDs and timestamps can differ between fresh fixtures.

| Check | First pass | After restart |
| --- | --- | --- |
| Student A | Confirmed profile P1, 13 of 13 | Same P1 and field values |
| PDF | Uploaded, extracted, reviewed, downloaded original bytes | One original, identical bytes and review |
| Editor | Moved Projects up, saved V1 | Same V1, two saved versions total |
| Import | First receipt and duplicate | Two duplicate receipts, same listing |
| Search and save | One filtered opening and one bookmark | Same opening, replay kept one bookmark |
| ATS and fit | Review R1, required 100%, preferred 0%, fit 88.2% | Same review, results and one recorded assessment |
| Tailoring | Accepted one section order change into V2 | Recomputed preview matched the same saved V2 |
| Export | One searchable A4 page matching V2 | Same ordered text and dimensions within tolerance |
| Tracker | Explicit Applied, one attempt | Exact request replay, one unchanged timeline |
| Student B | Empty before and after 12 denials | Empty before and after 12 denials |
| Off-origin browser requests | 0 | 0 |
| 320 CSS px | Dashboard and long College field fit | Both fit again |

Student A is a synthetic 2027 B.Tech student in Hyderabad with Java and SQL and no work history. The PDF includes a library inventory project and an uncertain internship. The review keeps the manual degree and skills, confirms only the separate project and rejects the internship. The original bytes survive the restart. V1 contains both projects and links the accepted PDF evidence to line 2.

The synthetic role requires Java and SQL, prefers Docker and lists a zero-year experience minimum. Each pass imports it twice through the form, then filters by company, Java, Hyderabad, fresher eligibility and 2027. Both required terms match and Docker remains missing. Fit uses confirmed profile P1 with reviewed terms R1. Both mandatory checks are met. The provisional estimate earns 75 of 85 known weight points. The 10 preferred points are unearned, the zero-year experience rule is excluded and pay is unknown.

V1 orders Education, Projects, Skills. V2 orders Projects, Skills, Education. Only the order suggestion is accepted. Both versions retain 2/2 required and 0/1 preferred terms. The test checks the comparison, original PDF source link and saved V2 association. It verifies the export path, reads Chromium’s rendered PDF with pypdf and compares its entire whitespace-normalized text with the accepted preview and saved wording. Dimensions must be within one point of 595 × 842. Docker stays in the review question and out of all résumé claims and the export.

Before submission the dashboard has one saved job, one recorded assessment, zero applications and one upcoming deadline. Preparing has no Applied date. The explicit **Record Applied** action links V2. After refresh, the dashboard shows one submission and no pending deadline. The table shows one row. The timeline contains exactly Saved, Preparing and Applied, including after replay.

After sign-out the copied original redirects to sign-in. Student B signs in in the same browser context. Ten copied reads return 404 with no download or private content markers. They cover the original, review, both versions, export, import, detail, coverage report, fit and attempt. A copied bookmark write and a copied Applied write also return 404. Private responses carry `no-store`. B has no profile, versions, uploads, confirmed facts, imports, bookmarks, assessments or attempts. Switching back to A restores A’s totals.

A separate 360 px DOCX case uses fresh storage. It verifies the original bytes and content type, extracts the same synthetic facts, confirms education, project, Java and SQL, and rejects the uncertain experience. This focused case ends at confirmed facts.

## Boundaries

The browser blocks and counts off-origin page requests and WebSockets. Direct HTTP checks use the same loopback origin with redirects disabled. No off-origin attempts, browser errors or unexpected server output were observed. This check covers the fixture’s traffic. It does not provide host-wide network capture. The source address uses the reserved `.invalid` domain. Nothing was submitted to a portal.

The 320 px spot checks cover page width on the dashboard and the profile with a 142-character college name, including internal field overflow. They leave the saved profile unchanged. See [P15](phases/P15.md) for broader Chromium evidence. No physical-device, assistive-technology or cross-browser certification is implied.

This gate covers a local synthetic demonstration only. Demo identities are selectable by anyone with loopback access, sessions end on process restart and local SQLite and file data are unencrypted. Production identity, hosted storage, external integrations, deployment, real student data, live submissions and physical printing remain unverified or disabled. No public artifacts are produced.
