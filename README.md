# ScholarCamp

ScholarCamp helps students review a résumé, compare it with a job, track applications and plan study or interview practice. It runs on one computer using Node, Express, SQLite and a local Python document worker. The local demo uses two selectable fictional students. Anyone with access to the demo can choose either account.

**Use synthetic records only.** Keep the server on loopback. The demo stores plaintext records in a private directory and uses local examples for external services. It does not submit applications or contact employers.

## Start on Windows

Use Node 24 with npm 11, Python 3.12 and Git. The Windows x64 build runs directly in PowerShell. See [Installation](docs/getting-started/INSTALLATION.md) for tool downloads, other platforms and backup instructions.

~~~powershell
git clone --branch main https://github.com/Rajeevkavala/ScholarCamp-cloud.git
cd ScholarCamp-cloud
py -3.12 -m venv .venv
$env:Path = "$PWD\.venv\Scripts;" + $env:Path
python -IBm pip install -r requirements-mvp.txt
python -IBm pip check
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run typecheck
npm.cmd run demo
~~~

Visit [ScholarCamp](http://127.0.0.1:3000/), choose **Open demo account →**, select **Student A** and choose **Sign in**. Check [health](http://127.0.0.1:3000/health) if the welcome page is unavailable. Use Ctrl+C to stop. In a new terminal, return to the project, repeat the PATH line and run `npm.cmd run demo`. Your work stays in `%LOCALAPPDATA%\ScholarCamp\demo`. Sign in again after each restart.

## Try a complete student journey

1. Follow the [quick start](docs/getting-started/QUICK_START.md) to generate a fictional PDF and DOCX. Save a profile and review the facts extracted from one sample.
2. Import a sample job, compare evidence and keywords, then export a tailored version. Record an attempt in the tracker. A local practice receipt never submits an application.
3. Plan the week, try placement questions and review the next suggested action. Sign out and choose Student B to see a separate workspace.

## Documentation

| Goal | Read |
| --- | --- |
| Set up and solve local issues | [Installation](docs/getting-started/INSTALLATION.md) · [Quick start](docs/getting-started/QUICK_START.md) · [Troubleshooting](docs/getting-started/TROUBLESHOOTING.md) |
| Learn the student workflows | [User manual](docs/user-guide/USER_MANUAL.md) |
| Trace requests and records | [Architecture and diagrams](docs/architecture/ARCHITECTURE.md) · [Database and recovery](docs/architecture/DATABASE.md) |
| Find or extend code | [Project tree, phase matrix and file mapping](docs/developer-guide/PROJECT_STRUCTURE.md) · [Development](docs/developer-guide/DEVELOPMENT.md) |
| Reproduce verification | [Testing and packaging](docs/testing/TESTING.md) · [Refactoring report](docs/REFACTORING_REPORT.md) |
| Assess operational limits | [Deployment readiness](docs/deployment/DEPLOYMENT_READINESS.md) |

## Running and testing

`npm start` serves the closed application when demo flags are unset. `npm run dev` watches source files. Only use `npm run demo` in private local development. Review [.env.example](.env.example) for the supported shell settings. No secrets are required.

`npm test` runs the synthetic Node suite. Browser checks require compatible Chromium. `npm run build` creates a local runtime archive from the working tree and cached packages. `npm run verify` checks an isolated copy of the Git index and compares two independent packages. See [testing prerequisites](docs/testing/TESTING.md) before running the offline verifier.

## Original release

This project continues the cumulative [P38 handoff](docs/scholarcamp/phases/P38.md) at `f6eb2aed7b27825d8c4fa569befc2a0b51bfa341`. The [release record](docs/scholarcamp/release.md) and [phase reports](docs/scholarcamp/phases) describe the original layout and historical test evidence. Use the installation and testing pages above for current commands.
