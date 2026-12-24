# Testing and release checks

Start at the repository root with the [installed Python environment](../getting-started/INSTALLATION.md) first on PATH. Use a separate temporary directory for every test service. Never point a test at the interactive demo. On Windows use npm.cmd in PowerShell if script execution is restricted.

## Local sequence

~~~powershell
$env:SCHOLARCAMP_FEED_CHECK = "synthetic"
npm.cmd run typecheck
npm.cmd run test:unit
npm.cmd run test:integration
npm.cmd test
python -m playwright install --only-shell chromium
npm.cmd run test:browser
npm.cmd run test:accessibility
python -B tests/browser/closed_routes.py
~~~

On POSIX use `export SCHOLARCAMP_FEED_CHECK=synthetic` and `npm`. Skip the browser download when a matching browser is installed. Dependency preparation can access the official registries. The checks use synthetic sources. Do not configure live feeds or delivery.

- `npm run check` runs strict TypeScript without emitting code. Typecheck also checks the browser voice scripts and standalone controlled-form test.
- The unit and integration commands select seven and twelve Node test files. The combined command reruns their union. Count these tests once. On Windows at most four files run in parallel. Cross-process tests still coordinate independent writers.
- The browser command runs 15 journeys serially. To diagnose one, run the corresponding driver such as `python -B tests/browser/progress_browser.py`. Some scripts require their own fixture helpers and launch an ephemeral local server. The runner stops at the first failure.
- Accessibility checks cover keyboard operation, focus, motion and responsive layout. They cannot establish complete assistive technology conformance.
- Closed routes exercise development without opt-in and production with the selector flag on and off. Private requests must be rejected without state or cookies.

## Build and verify offline

Prime the npm cache using the locked installation and obtain the pinned Python wheels on the target operating system.

~~~powershell
python -m pip download --only-binary=:all: -r requirements-mvp.txt -d .wheels
npm.cmd run build
git status --short
npm.cmd run verify
~~~

Use SCHOLARCAMP_WHEELS to point at an existing compatible wheel directory. Keep Chromium installed. Run verification with all intended changes staged or committed and no unstaged edits. Leave the index and files unchanged until it exits. Untracked source files are absent from the verification checkout.

Build creates `dist/scholarcamp.tar` using the current source, manifests and production dependencies installed offline. Archive order, modes and timestamps are normalized. Use the same platform, architecture, tool versions and lockfile for comparisons. The archive requires a compatible Node runtime and Python environment. It excludes test data, credentials and Python wheels.

The P16 gate materializes the Git index, checks Python prerequisites in a fresh environment, installs locked Node packages offline, type checks, runs the complete Node suite, checks client JavaScript syntax, races two application writers, compares two runtime archives byte for byte and runs the MVP browser driver from a separately unpacked release. The final guard fails for a changed index or unstaged edit.

## Native Windows regression record

The counts below describe successful runs. Unit and integration are subsets of the Node total. Browser groups overlap with the packaged MVP. Each row counts its own assertions, journeys or viewports. Do not add the rows together.

| Check | Pass | Fail | Skip |
| --- | ---: | ---: | ---: |
| Strict checks including JS and controlled form types | 3 | 0 | 0 |
| Node unit | 34 | 0 | 0 |
| Node integration | 219 | 0 | 0 |
| Combined Node | 253 | 0 | 0 |
| Two-process retries and competing starts | 12 | 0 | 0 |
| Packaged PDF workflows | 2 | 0 | 0 |
| Packaged DOCX workflow | 1 | 0 | 0 |
| Assisted rehearsal P23 | 30 | 0 | 0 |
| Controlled form cases P31 | 6 | 0 | 0 |
| Next action P37 widths | 2 | 0 | 0 |
| Responsive checks | 110 | 0 | 0 |
| Keyboard and reduced-motion widths | 5 | 0 | 0 |
| Closed-mode HTTP checks | 141 | 0 | 0 |
| Databases copied, hash checked and restored | 6 | 0 | 0 |

Browser results combine runs with Chromium 151.0.7922.34 on Windows. All 15 selected drivers completed across separate runs. Additional drivers under tests/browser are available for targeted investigation. The selected set covers MVP, assisted rehearsal, controlled forms, next action, accounts, dashboard, application tracker, study, placement, export, progress, feed fixtures, offers, scholarships and simulated voice. The voice driver uses mock tracks. No microphone or transcription service is required.

## Recheck persistence

Create a disposable private demo directory. As Student A, confirm a profile, upload a sample, save a version and record an application. Confirm B cannot see A’s dashboard data or open copied record URLs. Stop the server, preserve the entire directory and restore a second copy using the [database procedure](../architecture/DATABASE.md). Restart on the restored directory, sign in again, compare the original upload bytes and inspect the saved tracker as A. Confirm B stays separate.

See the [refactoring report](../REFACTORING_REPORT.md) for failed attempts, environment corrections and evidence limits.
