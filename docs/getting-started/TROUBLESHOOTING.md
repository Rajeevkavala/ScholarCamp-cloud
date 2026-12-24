# Troubleshooting

## 1. Check tools in the same terminal

If Node rejects a .ts file or node:sqlite, run `node -v` and `where.exe node`. Select Node 24 and reopen the terminal. If Express or Koffi is missing, run `npm.cmd ci --ignore-scripts --no-audit --no-fund` from the directory containing package-lock.json. Include optional packages so Windows receives the native binding. Never copy node_modules between platforms.

If py lists a deleted interpreter, verify `py -3.12 -V` and repair Python or give the full path to a working 3.12 interpreter when creating the environment. Use `where.exe python` after setting PATH. Run `python -IBm pip check` and `python -IBc "import pypdf, reportlab, playwright"`. Reinstall the pinned requirements into that environment if an import fails. On POSIX check python3 instead.

## 2. Check startup and sign-in

For EADDRINUSE inspect `Get-NetTCPConnection -LocalPort 3000`. Leave unrelated programs alone. Choose another free PORT before starting. If the welcome page has no account link, stop the closed server and use the demo command in a local development shell. Remove a stale production setting only on your own local machine. Use the exact printed address throughout. Changing hosts or ports can invalidate writes.

For configuration errors check NODE_ENV, PORT, SCHOLARCAMP_DEMO_ACCOUNTS and SCHOLARCAMP_DEMO_DATA_DIR in the current terminal. Editing .env.example does nothing. Restart and sign in again after changing settings. Sessions also expire after 30 minutes.

## 3. Protect the database

For a 503, unavailable dashboard or SQLite lock, stop duplicate writers and check disk space and permissions. On Windows inspect `icacls.exe` output for the folder and each database. Use an owner-only NTFS directory. Shared entries, links and unexpected access lists can cause a refusal. On POSIX use private directories (0700) and files (0600). Try a new empty private directory to isolate an environment problem. Never delete an original database to clear an error. Restore a verified cold copy if needed.

## 4. Check documents and browsers

For upload rejection check the 4 MiB maximum, real file type and encryption. Renaming a file does not convert it. For blank extraction try an original text PDF of at most 20 pages. A scanned image needs manual entry. If the worker is unavailable check Python, pypdf, the private environment and Windows Job Object support. Wait for other uploads to finish before retrying. Keep parser limits enabled.

If Chromium is missing, run `python -m playwright install --only-shell chromium` in the selected environment. Verify the browser belongs to Playwright 1.62.0. Rerun a failed journey alone with `python -B tests/browser/mvp_browser.py`. If offline verification cannot find a wheel, repeat the wheel download using the same Python version, architecture and operating system. Restore the npm cache with npm ci before repeating the gate.
