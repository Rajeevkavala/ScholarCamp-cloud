"""Offline P16 gate. Run at the repository root on an unchanged or staged Git index."""

import hashlib
import os
from pathlib import Path
from shutil import copy2, copytree
import subprocess
import sys
import tarfile
from shutil import which
from tempfile import TemporaryDirectory


INSTALL = ["npm", "ci", "--offline", "--ignore-scripts", "--no-audit", "--no-fund",
           "--no-update-notifier", "--logs-max=0"]


def run(*args, cwd=None, env=None):
    if args[0] == "npm" and os.name == "nt":
        cli = os.environ.get("npm_execpath")
        args = ["node", cli, *args[1:]] if cli else [which("npm.cmd"), *args[1:]]
    subprocess.run(args, cwd=cwd, env=env, check=True)


def package(checkout, target, env):
    """Make a deterministic native runtime archive, including production modules only."""
    tree = target / "app"
    copytree(checkout / "src", tree / "src")
    for name in ("package.json", "package-lock.json"):
        copy2(checkout / name, tree / name)
    run(*INSTALL, "--omit=dev", cwd=tree, env=env)
    archive = target / "app.tar"
    with tarfile.open(archive, "w", format=tarfile.GNU_FORMAT) as output:
        for path in sorted(tree.rglob("*"), key=lambda p: p.relative_to(tree).as_posix()):
            if "__pycache__" in path.parts or path.suffix == ".pyc":
                continue
            item = output.gettarinfo(str(path), arcname=path.relative_to(tree).as_posix())
            item.mtime = item.uid = item.gid = 0
            item.uname = item.gname = ""
            item.mode = 0o700 if item.isdir() or item.mode & 0o111 else 0o600
            if item.isfile():
                with path.open("rb") as stream:
                    output.addfile(item, stream)
            else:
                output.addfile(item)
    return archive


def gate(scratch):
    checkout = scratch / "checkout"
    run("git", "diff", "--quiet")
    tree = subprocess.check_output(["git", "write-tree"], text=True).strip()
    print("Checking Git index tree", tree, flush=True)
    run("git", "checkout-index", "--all", "--prefix=" + checkout.as_posix() + "/")
    if (checkout / "node_modules").exists():
        raise RuntimeError("Expected a clean checkout")
    venv = scratch / "venv"
    # Accept preinstalled system distributions or a local directory of pinned wheels.
    run(sys.executable, "-m", "venv", "--system-site-packages", venv)
    binaries = venv / ("Scripts" if os.name == "nt" else "bin")
    python = binaries / ("python.exe" if os.name == "nt" else "python3")
    wheels = Path(os.environ.get("SCHOLARCAMP_WHEELS", ".wheels")).resolve()
    local = ["--find-links", str(wheels)] if wheels.is_dir() else []
    env = dict(os.environ, PATH=str(binaries) + os.pathsep + os.environ["PATH"])
    run(python, "-IBm", "pip", "--isolated", "install", "--no-index", "--no-cache-dir", *local,
        "--disable-pip-version-check", "-q", "-r", "requirements-mvp.txt", cwd=checkout, env=env)
    run(python, "-IBc", "import pypdf, playwright, PIL, reportlab, pymupdf; import " + ("ctypes" if os.name == "nt" else "resource"), cwd=checkout, env=env)
    print("PASS offline Python prerequisites", flush=True)
    run(*INSTALL, cwd=checkout, env=env)
    for script in ("check", "test"):
        run("npm", "--offline", "--no-update-notifier", "run", script, cwd=checkout, env=env)
    for name in sorted((checkout / "src").rglob("*.js")):
        run("node", "--check", str(name), cwd=checkout, env=env)
    run(python, "-B", "tests/browser/application_concurrency.py", cwd=checkout, env=env)

    first = package(checkout, scratch / "first", env)
    second = package(checkout, scratch / "second", env)
    data = first.read_bytes()
    if data != second.read_bytes():
        raise RuntimeError("The two runtime archives differ")
    print("PASS identical runtime archives", len(data), "bytes, SHA256", hashlib.sha256(data).hexdigest(), flush=True)
    release = scratch / "release"
    release.mkdir()
    with tarfile.open(first) as archive:
        archive.extractall(release, filter="data")
    # The test driver lives in the checkout. Node starts from the separate unpacked release.
    run(python, "-B", checkout / "tests/browser/mvp_browser.py", cwd=release, env=env)
    if subprocess.check_output(["git", "write-tree"], text=True).strip() != tree:
        raise RuntimeError("Git index changed during verification")
    run("git", "diff", "--quiet")
    print("PASS verified Git tree", tree)


if __name__ == "__main__":
    with TemporaryDirectory() as temp:
        if sys.argv[1:] == ["--build"]:
            archive = package(Path.cwd(), Path(temp), os.environ)
            destination = Path("dist/scholarcamp.tar")
            destination.parent.mkdir(exist_ok=True)
            copy2(archive, destination)
            print(destination, hashlib.sha256(destination.read_bytes()).hexdigest())
        else:
            gate(Path(temp))
