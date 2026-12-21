"""Offline P16 gate. Run at the repository root on an unchanged or staged Git index."""

import hashlib
import os
from pathlib import Path
from shutil import copy2, copytree
import subprocess
import sys
from tempfile import TemporaryDirectory


INSTALL = ["npm", "ci", "--offline", "--ignore-scripts", "--no-audit", "--no-fund",
           "--no-update-notifier", "--logs-max=0"]


def run(*args, cwd=None, env=None):
    subprocess.run(args, cwd=cwd, env=env, check=True)


def package(checkout, target, env):
    """Make a deterministic Linux runtime archive, including production modules only."""
    tree = target / "app"
    copytree(checkout / "src", tree / "src")
    for name in ("package.json", "package-lock.json"):
        copy2(checkout / name, tree / name)
    run(*INSTALL, "--omit=dev", cwd=tree, env=env)
    archive = target / "app.tar"
    run("tar", "--sort=name", "--format=gnu", "--mtime=@0", "--owner=0", "--group=0",
        "--numeric-owner", "-cf", archive, "package.json", "package-lock.json", "src",
        "node_modules", cwd=tree)
    return archive


def gate(scratch):
    checkout = scratch / "checkout"
    run("git", "diff", "--quiet")
    tree = subprocess.check_output(["git", "write-tree"], text=True).strip()
    print("Checking Git index tree", tree, flush=True)
    run("git", "checkout-index", "--all", "--prefix=" + str(checkout) + "/")
    if (checkout / "node_modules").exists():
        raise RuntimeError("Expected a clean checkout")
    venv = scratch / "venv"
    # This host provides Python packages as installed distributions, without wheel files.
    run(sys.executable, "-m", "venv", "--system-site-packages", venv)
    python = venv / "bin/python3"
    env = dict(os.environ, PATH=str(venv / "bin") + os.pathsep + os.environ["PATH"])
    run(python, "-IBm", "pip", "--isolated", "install", "--no-index", "--no-cache-dir",
        "--disable-pip-version-check", "-q", "-r", "requirements-mvp.txt", cwd=checkout, env=env)
    run(python, "-IBc", "import pypdf, resource, playwright, PIL, reportlab, pymupdf", cwd=checkout, env=env)
    print("PASS offline Python prerequisites", flush=True)
    run(*INSTALL, cwd=checkout, env=env)
    for script in ("check", "test"):
        run("npm", "--offline", "--no-update-notifier", "run", script, cwd=checkout, env=env)
    for name in ("dashboard-refresh.js", "discovery-status.js", "letter-editor.js"):
        run("node", "--check", "src/" + name, cwd=checkout, env=env)
    run(python, "-B", "test/application_concurrency.py", cwd=checkout, env=env)

    first = package(checkout, scratch / "first", env)
    second = package(checkout, scratch / "second", env)
    data = first.read_bytes()
    if data != second.read_bytes():
        raise RuntimeError("The two runtime archives differ")
    print("PASS identical runtime archives", len(data), "bytes, SHA256", hashlib.sha256(data).hexdigest(), flush=True)
    release = scratch / "release"
    release.mkdir()
    run("tar", "-xf", first, "-C", release)
    # The test driver lives in the checkout. Node starts from the separate unpacked release.
    run(python, "-B", checkout / "test/mvp_browser.py", cwd=release, env=env)
    if subprocess.check_output(["git", "write-tree"], text=True).strip() != tree:
        raise RuntimeError("Git index changed during verification")
    run("git", "diff", "--quiet")
    print("PASS verified Git tree", tree)


if __name__ == "__main__":
    with TemporaryDirectory() as temp:
        gate(Path(temp))
