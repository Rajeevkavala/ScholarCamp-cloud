# Quick start

Start with [installation](INSTALLATION.md) if you have a new checkout. In a prepared Windows PowerShell window at the project root run the following commands.

```powershell
$env:Path = "$PWD\.venv\Scripts;" + $env:Path
npm.cmd run demo
```

1. Visit [the local welcome page](http://127.0.0.1:3000/). Choose **Open demo account →**, **Student A**, then **Sign in**.
2. Confirm a fictional profile. To try a document, generate the two original fixtures in a second terminal with the same Python environment.
3. Open **Upload or download a résumé**, upload Sample.pdf, review the text and save a version. Try **Find opportunities** and **Weekly study plan**.
4. Use **Sign out** and select Student B. Student A’s private records should be absent. Press Ctrl+C in the server terminal, restart and sign in again as A.

```powershell
python -B scripts/samples.py
```

The generator writes both files under `output/samples` and refuses to overwrite existing samples. The files are fictional. Read the [student walkthrough](../user-guide/USER_MANUAL.md) for the full exercise and [troubleshooting](TROUBLESHOOTING.md) if a step fails.
