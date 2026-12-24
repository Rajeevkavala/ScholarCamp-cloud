# ScholarCamp · Local release candidate

**Go for an isolated synthetic walkthrough. No-go for real students, shared hosting or production.** The development demo lets anyone at the local browser choose either student. It keeps private records on disk in plaintext. Use only original fictional examples, including in free-text fields.

This handoff covers the application at [P37 `2cefef4498f76f9245fb6fe296d12bc17ca54bc7`](https://github.com/Rajeevkavala/ScholarCamp-cloud/commit/2cefef4498f76f9245fb6fe296d12bc17ca54bc7). P38 adds only release documentation. [The verification record](phases/P38.md) pins every accepted branch, application revision and test tree, lists current results and includes recovery drills. No change to the application is required to repeat them.

## Owner walkthrough

Allow a fresh browser context and a private, disposable data directory. Use a machine you control with no public port sharing, proxy or forwarded preview. Local browser URLs use the exact origin printed by Node. Start with [the environment below](#verified-environment). Keep a second shell at the repository root for the independent checks.

### Start a fresh copy

From a clean checkout of the P38 branch or the exact P37 commit, confirm the source and test tree IDs against [P38](phases/P38.md). The commands use Bash. Set `npm_config_cache` to an existing populated cache if needed. The first shell enters an empty export so installs cannot replace an existing checkout’s dependencies. Run the Git-based verification commands from the original checkout.

```sh
git status --short --branch
git rev-parse HEAD HEAD:src HEAD:test
set -euo pipefail
umask 077
work=$(mktemp -d)
git archive HEAD src test package.json package-lock.json requirements-mvp.txt tsconfig.json | tar -xf - -C "$work"
cd "$work"
python3 -m venv --system-site-packages .venv
export PATH="$PWD/.venv/bin:$PATH"
python3 -IBm pip --isolated install --no-index --no-cache-dir --disable-pip-version-check -q -r requirements-mvp.txt
npm ci --offline --ignore-scripts --no-audit --no-fund --no-update-notifier --logs-max=0
npm --offline --no-update-notifier run check
mkdir -m 700 data
python3 -IB test/resume_fixtures.py facts-pdf > Sample.pdf
python3 -IB test/resume_fixtures.py facts-docx > Sample.docx
printf 'Disposable demo directory: %s\n' "$work"
NODE_ENV=development SCHOLARCAMP_DEMO_ACCOUNTS=1 SCHOLARCAMP_DEMO_DATA_DIR="$PWD/data" PORT=0 node src/server.ts
```

Open the printed loopback address. The two generated files appear in the disposable directory above. Keep that directory only as long as needed for the test. After stopping the server, discard only that disposable copy. Leave the voice simulation off. For an automatic check, run `python3 -B test/mvp_browser.py` in a prepared checkout. It starts separate ephemeral servers and never uses your walkthrough directory.

### Follow one record

These steps follow the [two-account Chromium fixture](../../tests/browser/mvp_browser.py). Use a fresh directory for the example totals.

1. **Create the sample profile.** Choose **Open demo account →**, then **Student A**. Under **Open or resume your profile**, enter B.Tech, CSE, Sample College of Engineering, 2027 and CGPA 8.40 on a 10-point scale. Enter advanced skills `Java, SQL`, project `Built a Java catalogue with SQL`, no work experience yet, preferred role `Catalogue developer`, city Hyderabad, Hybrid and availability July 2027. Confirm and reload. Expect revision 1 and 13 of 13 core details.
2. **Review the source.** Under **Upload or download a résumé**, upload `Sample.pdf`. Open its review and extract text. Keep the manual degree and skills. Accept **Library inventory** separately and reject the uncertain internship. Save the review. The project points to PDF line 2. The original should still download unchanged.
3. **Save the base.** Open confirmed résumé facts and the editor. Move Projects up once, save V1, and check Education, Projects, Skills in that order.
4. **Import once, retry once.** Enter the fictional listing below twice. Expect one import plus a duplicate notice. In **Find opportunities**, filter by Java, Hyderabad, the company, graduation year 2027 and open to freshers. Open **Catalogue developer** and save it. Leave the inert example URL unopened.

   | Job field | Fixture value |
   | --- | --- |
   | Job title and employer | Catalogue developer at Example Catalogue Studio |
   | Job description | Build a catalogue using Java and SQL. Docker preferred. |
   | Required and preferred skills | Required `Java, SQL` and preferred `Docker` |
   | Location and work mode | Hyderabad, Hybrid |
   | Open to freshers, minimum years and graduation year | Yes, 0, 2027 |
   | Source URL | `https://example.invalid/jobs/catalogue?utm_source=sample` |
   | Application deadline | Three calendar days after today in UTC |

5. **Inspect evidence.** Check ATS keyword coverage on V1 and confirm the reviewed terms. Expect 100% required and 0% preferred, with Docker missing. Candidate fit should show 75 of 85 known points, or 88.2%. Record the assessment. These numbers describe the fixture’s text and rubric. They cannot predict an employer decision.
6. **Compare and export.** Tailor V1, accept **Lead with relevant sections** and save V2. Compare it with V1. Projects should now lead, followed by Skills and Education. Neither Docker nor the rejected internship should appear. Open **Export V2 on A4**. The test measured a searchable one-page PDF from Chromium. An OS print dialog and physical output were outside the test.
7. **Check the tracker.** On this fictional job only, start a Saved attempt, select V2 for Preparing, then use **Record Applied** to record a simulated prior submission. The timeline should have three events, the dashboard one submitted attempt. No application leaves the machine.
8. **Verify separation and persistence.** Sign out and choose Student B. Check the empty dashboard and that the same download path returns 404. Do not copy session cookies. Stop Node with Ctrl+C. Repeat the last startup command from the same directory, use the newly printed address and sign in again as A. Reopen V2, the tracker and the original. The session resets while the saved rows persist.
9. **Try one learning action.** Open the weekly study plan, choose Java and confirm the Java gap. Approve 45 minutes today. Open the suggested 20-minute practice task and complete it. The dashboard can now offer the 25-minute build. With a fresh 20-minute day only the practice step fits. Dismiss and reschedule affect the dashboard only. The planner uses UTC. Practice reviews use India dates. See [P37](phases/P37.md) for the fixed-clock cases.

For the separate practice journey, run `python3 -B test/assisted_browser.py` with its own temporary data. [P23](application-check.md) records one local receipt and one practice event per completed run. The attempt stays Preparing, its Applied count stays zero, and the CSV contains no practice submission. Only explicit tracker actions change the recorded application status.

## Verified environment

| Component | Local evidence and dependency |
| --- | --- |
| Platform | Linux x86-64, Git 2.56.1, GNU tar 1.35, Bash, private writable disk, loopback listeners and POSIX worker limits |
| Application | Node 24.22.3 with native TypeScript and `node:sqlite` 3.54.1, npm 11.19.1, Express 5.3.0, express-session 1.19.0 |
| Static checks | TypeScript 6.0.3, @types/node 24.19.5, @types/express 5.0.6 and @types/express-session 1.19.0 |
| File processing | Python 3.12.14 with `venv`, `resource`, ZIP/XML and pypdf 6.21.4. The recovery probe used Python SQLite 3.53.1. |
| Browser and fixture tests | Chromium 156.0.8078.79 on PATH, Playwright 1.62.0, reportlab 4.4.9, Pillow 13.0.0, PyMuPDF 1.26.6, charset-normalizer 3.5.2, pyee 13.0.1, greenlet 3.5.5, typing-extensions 4.16.0 |

Use [the lockfile](../../package-lock.json) and [Python pins](../../requirements-mvp.txt). The offline runs used cached npm archives and a fresh virtual environment with preinstalled system distributions. They did not test installation onto a bare offline machine. If a cache or prerequisite is missing, stop and arrange an approved matching environment. No global install or credential is required by this demo.

### Configuration boundary

| Name | Local value and effect |
| --- | --- |
| `NODE_ENV` | Only `development` can mount demo accounts. Use `production` for the closed-route check. |
| `SCHOLARCAMP_DEMO_ACCOUNTS` | Only `1` with development mounts private workflows. Leave unset outside the isolated demo. |
| `SCHOLARCAMP_DEMO_DATA_DIR` | Point at the fresh private `data` directory. The relative default is `.scholarcamp-demo` under the working directory. |
| `PORT` | `0` selects a free loopback port for the direct Node entry point. Omission defaults to 3000. |
| `SCHOLARCAMP_VOICE_MOCK` | Unset. The test-only simulation uses `1` locally, gated off when `VERCEL` is defined. This extra guard applies to voice only. |
| `SCHOLARCAMP_FEED_CHECK` | `synthetic` selects a test fixture for the offline gate. It grants no live feed access. |

No provider, OAuth, email, salary, microphone or billing secret belongs in this setup. Never enable demo identities on a hosted runner. Configure real student access separately before considering any hosted use.

## Runtime and storage

[server.ts](../../src/app/server.ts) exports the Express app and can start a loopback listener. Welcome HTML and JSON liveness are public. [The demo router](../../src/app/accounts.ts) uses the session owner, exact loopback host, same-origin writes, no-store responses and scoped local stores. The synthetic selector, process-local secret, 30-minute session, welcome note and transient review state are disposable. Anyone with local demo access can select A or B. Owner checks demonstrate separation between sessions without authenticating a person.

Pages are server-rendered with local scripts for selected interactions. [Intake](../../src/modules/resumes/resume-store.ts) keeps up to 4 MiB per original in SQLite. The [worker](../../src/workers/resume-worker.ts) starts `python3 -IB` separately, with at most two active processes, a five-second timeout and 64 KiB text budget. [Validation and extraction](../../src/workers/check_resume.py) depend on POSIX limits, including three CPU seconds and 256 MiB address space. PDF extraction permits up to 20 pages. Encrypted inputs are rejected. Scans may require manual entry. No OCR service exists.

Paths are relative to the configured data directory. Stores and tables are created on demand. Use this map for recovery. Compatibility across arbitrary schema revisions has not been established.

| Path | Contents |
| --- | --- |
| `profiles.sqlite` | Manual profile revisions and confirmation state |
| `intake/resumes.sqlite` | Original BLOBs, metadata and reviewed evidence |
| `versions/history.sqlite` | Immutable résumé versions and tailoring provenance |
| `jobs/imports.sqlite` | Jobs and source snapshots, saves, reviews, assessments, tracker events, notes, letters, local practice, searches, contacts, referrals, interviews, offers and scholarships |
| `social/profiles.sqlite` | Role-specific social profile versions |
| `study/weeks.sqlite` | Study revisions, placement attempts and review dates, prep track and dashboard decisions |

### Backup, restore and rollback

1. Stop **every** writer using that directory. Keep the app revision, matching dependency pins and runtime versions with the recovery notes. Use a private account, restrictive permissions and a separate empty destination. Never commit databases, PDFs, CSVs or browser data.
2. Make a cold copy of the entire data directory, including any sidecars. Compare the inventory and byte hashes offline. Run SQLite integrity checks on the copy. If anything differs or a check fails, leave the original alone and investigate. Copying individual live SQLite files can mix incompatible points in time.
3. Restore to another empty private directory. Start the matching code with the restored path. Sign in again. Check owner A’s bytes, revisions and counts, then owner B’s denials. Keep the original and backup untouched. Browser downloads outside the data root are separate.
4. To reverse an upgrade, stop the newer process and pair the **previous** application revision with a fresh restore of its **pre-upgrade** backup. Preserve the newer directory for investigation. Changes since that backup will be absent. Never open upgraded data in older code as a rollback shortcut.

[The recovery drill](phases/P38.md#cold-copy-and-rollback-drill) covered one synthetic P36 → P37 path on this filesystem. It checked the additive dashboard table, a restart and restoration with the previous runtime. Other upgrade pairs, concurrent backup, cross-machine recovery, retention, online migrations and disaster recovery remain unverified.

## Build, attribution and cost

- Node runs TypeScript directly. There is no dedicated build script. The executable check packages the source and production modules twice in separate directories and exercises an unpacked archive. The compiler only checks types. The runtime still requires host Node, Python, pypdf and the relevant platform support.
- The [P38 evidence](phases/P38.md) covers local commands only. The temporary tar files were not published or retained as release assets. The repository checks showed zero GitHub Actions workflows and zero visible deployments. No CI, tag, GitHub release, PR, hosted runner, external build or deployment was created.
- The synthetic documents, practice questions and company examples were authored for ScholarCamp. See [fixture sources](../../tests/browser/resume_fixtures.py), [exercise attribution](phases/P27.md#questions-and-authorship) and the [illustrative track](phases/P33.md). Greenhouse and Lever names identify public schema references in [P19](phases/P19.md) and [P30](phases/P30.md). No affiliation, live board access or employer endorsement is claimed.
- Express and express-session use MIT licenses. TypeScript and Playwright use Apache-2.0. pypdf uses BSD-3-Clause. Preserve dependency notices. PyMuPDF is a test dependency with AGPL-3.0 or commercial licensing according to its installed metadata. The checkout has no project license file. Review redistribution rights and all dependency obligations before distributing an artifact.
- No payment, paid API, grant, new service or hosting operation was initiated. Existing Cloud compute, local disk and package caches were used. Metered account usage, monetary spend and future hosting costs were unavailable. No zero-cost operating claim is made.

## Priorities before hosting

1. **Establish identity and isolation.** On an approved runner, verify real per-student sign-in, revocation, session expiry, private URLs, mutations and cross-account denials with approved test identities. Remove selectable demo access from any hosted path.
2. **Prove persistent private storage.** Choose managed stores for records, originals and sessions. Validate owner enforcement, encryption, deletion and retention, migrations, backup restore, multi-instance concurrency and survival across restarts and redeploys.
3. **Test the actual build and runtime.** The manifest’s `>=24.2` admits other majors. Vercel documents a 26.x default and manifest overrides. Confirm both the selected build and runtime versions in an approved environment. Repeat authenticated user journeys, assets, uploads, downloads, PDF/DOCX processing, worker limits and A4 export there. Check filesystem, process, duration and body-size support. Express detection, a public homepage or a healthy liveness route cannot demonstrate a working hosted application.
4. **Verify access protection separately.** A future genuinely private Vercel preview requires **All Deployments** plus **Vercel Authentication**. Standard protection is insufficient for this requirement. Test signed-out denial on every relevant URL and authorized access independently of student-level isolation. No project settings were inspected or changed in this phase.
5. **Review operational risks.** Obtain security and privacy review, measure load and storage growth, test physical devices and assistive technology, and review release rights and costs. Keep integrations, messaging, notifications and submission automation disabled unless separately approved and tested.
