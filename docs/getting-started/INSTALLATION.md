# Install ScholarCamp

## 1. Choose a platform

The consolidation was tested on native Windows x64 with an NTFS data folder, Git 2.50.1.windows.1, Node 24.22.3, npm 11.19.1, SQLite 3.54.1 in Node, Python 3.12.10, Playwright 1.62.0 and Chrome Headless Shell 151.0.7922.34. Use the Node 24 line with npm 11. The runtime executes TypeScript directly. No compiler output, GPU, database service or cloud account is required.

Windows needs no Linux distribution. Use a local, user-owned folder outside cloud sync. On Linux, the original P38 release ran on Ubuntu 24.04 with Node 24.22.3. The consolidated POSIX path and macOS have not been requalified. POSIX worker limits and filesystem behavior must work before trying documents.

## 2. Install the tools

On Windows install [Git for Windows](https://git-scm.com/downloads/win), [Node.js 24](https://nodejs.org/dist/latest-v24.x/) with its bundled npm, and [Python 3.12](https://www.python.org/downloads/release/python-31210/) with pip and the launcher. Choose x64 installers and reopen PowerShell. If they are already installed, check them first.

```powershell
git --version
node --version
npm.cmd --version
py -3.12 -V
```

On Ubuntu 24.04 install Git and Python with `sudo apt install git python3.12 python3.12-venv`. Install the official Node 24 binary for your platform and put its bin directory on PATH. On macOS use the Git command line tools and the official Node and Python installers. Confirm the versions before continuing.

## 3. Get the cumulative project

Use an empty destination. This command selects the consolidated main branch. If you already have a checkout, inspect `git status -sb` before switching or updating it. The historical release remains on `scholarcamp/p38-release-handoff`.

```text
git clone --branch main https://github.com/Rajeevkavala/ScholarCamp-cloud.git
cd ScholarCamp-cloud
git status -sb
git rev-parse HEAD
```

## 4. Install the locked dependencies

In PowerShell, create a project-specific Python environment and select it in the current window. This avoids changing script execution policy. Repeat the PATH line in each new terminal at the repository root.

```powershell
py -3.12 -m venv .venv
$env:Path = "$PWD\.venv\Scripts;" + $env:Path
python -IBm pip install -r requirements-mvp.txt
python -IBm pip check
npm.cmd ci --ignore-scripts --no-audit --no-fund
npm.cmd run typecheck
```

Linux and macOS shell equivalents follow. Use a local filesystem with private permissions.

```sh
umask 077
python3.12 -m venv .venv
. .venv/bin/activate
python3 -IBm pip install -r requirements-mvp.txt
python3 -IBm pip check
npm ci --ignore-scripts --no-audit --no-fund
npm run typecheck
```

For browser tests install the matching headless browser with `python -m playwright install --only-shell chromium`. Linux may need browser libraries installed by the operating system administrator. The existing tests prefer a compatible chromium executable on PATH when present.

## 5. Run locally

In PowerShell run `npm.cmd run demo`. In a POSIX terminal use `npm run demo`. Open http://127.0.0.1:3000/ and choose **Open demo account →**, **Student A**, **Sign in**. Expect **Welcome, Student A**. Check http://127.0.0.1:3000/health for status ok. Use Ctrl+C to stop, then repeat the demo command to restart. Sign in again to see stored records.

The demo command opts in to development accounts, keeps voice simulation off and uses an external directory. The Windows default is `%LOCALAPPDATA%\ScholarCamp\demo`. The POSIX default is `~/.local/share/scholarcamp-demo`. A custom SCHOLARCAMP_DEMO_DATA_DIR must point to a dedicated private directory. Choose a new path so the app can create it with the right permissions. Keep the host on loopback. Never expose a demo through a tunnel.

For an ordinary closed launch run `npm start` with the demo flags unset. The sample environment file is a reference only. To use another free port set `$env:PORT = "3100"` in PowerShell or `export PORT=3100` in a POSIX shell, then use the printed address.

## 6. Verify and preserve your work

Run `npm test` for the synthetic Node suite. Run `npm run test:browser` and `npm run test:accessibility` after installing Chromium. For the offline package check, first cache the wheels using `python -m pip download --only-binary=:all: -r requirements-mvp.txt -d .wheels`. After npm ci, run `npm run verify` from a clean Git checkout. PowerShell users can substitute npm.cmd for npm throughout.

Stop every writer before a backup. Copy the entire private folder, including any sidecars, to a new owner-only destination. Compare file counts and SHA-256 hashes, then run SQLite integrity checks on the copy. For recovery, duplicate the backup into a separate private directory, point SCHOLARCAMP_DEMO_DATA_DIR at the restored folder, start the same revision and sign in again. Check both students and download an original before retiring any older copy. Leave the backup untouched.
