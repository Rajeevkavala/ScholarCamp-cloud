# Consolidation report

## Scope and starting evidence

The local working branch scholarcamp/project-consolidation started at the cumulative scholarcamp/p38-release-handoff commit `f6eb2aed7b27825d8c4fa569befc2a0b51bfa341`. The [P38 record](scholarcamp/phases/P38.md) provides the historical baseline of 253 Node tests, 110 responsive checks, 30 rehearsal checkpoints, six controlled form cases and 141 closed-mode HTTP checks. Historical results belong to their recorded environments.

The audit covered the original 226 tracked files, including the phase reports, dependencies, static assets, adapters, database access, workers, fixtures and tests. The [directory tree and migration index](developer-guide/PROJECT_STRUCTURE.md) relates P01–P38 to the current code and test locations. The [architecture diagrams](architecture/ARCHITECTURE.md) trace the runtime flows.

## Changes

| Area | Earlier layout | Consolidated layout |
| --- | --- | --- |
| Feature code | Many peer files under src | 21 feature directories under src/modules with routes, rules, stores and pages where appropriate |
| Server | Environment selection and entry logic mixed with composition | src/app composes the application, src/config selects local options and src/core handles shared request and storage checks |
| Views | Sign-in markup in account handling | Account rendering in its module with shared HTML helpers |
| Documents | Parser and supervisor among application files | Module-relative worker paths under src/workers and versioned data in the existing stores |
| Providers | Sample data and provider logic alongside product code | Synthetic fixtures separated from job-feed and drafting interfaces |
| Tests | Shared test directory and historical shell invocations | Unit, integration, browser and platform helpers with npm entry points |
| Runtime | POSIX paths, permissions and resource limits | Native Windows and POSIX branches for Python, private access and parser process limits |
| Release | Manual verification entry point | Shared deterministic packager, Git-index verification and an independent build command |

Repeated form-field handling now uses a common helper. Profile and résumé storage share private SQLite opening checks with the other stores. The build and verifier share the archive constructor. Shared rules were extracted without merging distinct validation or ownership policies. Static inspection found type-level dependency cycles. No runtime cycle was identified in the inspected imports. Feature modules still share contracts and some jobs-related persistence. Splitting the storage model would need a separate migration.

## Compatibility and privacy

- Existing dependency versions and the Python pins were retained. Koffi 3.5.1 and its platform packages provide access to Windows security descriptors. Checking the owner and permitted SID in process avoids a shell process on each database open. A new directory can be restricted on creation. An existing shared location is rejected.
- The Python worker uses a Windows Job Object for resource limits and retains POSIX resource limits elsewhere. Database filenames, tables, identifiers, ownership rules, original document bytes and revision history retain their existing contracts. No schema migration runs as part of consolidation.
- Windows writers wait up to three seconds for the shared jobs database under contention. The test runner limits parallel test files on Windows while retaining the two-process races. Demo accounts require explicit development opt-in. All listeners remain local.
- The [command reference](testing/TESTING.md), [environment example](../.env.example) and [installation guide](getting-started/INSTALLATION.md) replace obsolete setup paths for current users. The historical phase evidence is preserved. Generated databases, archives, private guides, logs and screenshots stay outside version control.

## Findings and retests

The first Windows passes exposed open SQLite handles during cleanup, costly permission checks, competing writers and locale-specific date entry. One fresh run passed 252 of 253 Node tests and failed on a locked jobs database. Closing handles before cleanup, checking ACLs in process and bounding file-level parallelism addressed these conditions. The date driver probes the browser’s native date order before typing and still checks the exact saved value. Feed and mock voice journeys timed out under load and passed in isolation. A verifier run detected documentation edits at its final clean-tree check. Rerun the complete gate after editing.

The [test record](testing/TESTING.md) gives the counts and the repeatable commands. Verification used Windows x64 with Python 3.12.10 and Node 24.22.3 for the final runtime. Earlier split suites also ran on Node 24.19.0. A separate synthetic recovery exercise copied all six databases with writers stopped, checked hashes and SQLite integrity and replayed the owner workflows after restore. No live external workflow was exercised.

## Remaining work

The consolidated macOS and Linux paths have not been qualified in this Windows run. Browser testing used Chromium and a selected set of journeys. Timing under load remains worth monitoring. The demo has selectable identities, process-local sessions and plaintext files. See [deployment readiness](deployment/DEPLOYMENT_READINESS.md) before considering any shared environment.
