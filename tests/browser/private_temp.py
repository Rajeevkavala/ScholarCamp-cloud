"""Give each browser journey a disposable owner-only directory on both platforms."""

from contextlib import contextmanager
import os
from pathlib import Path
import subprocess
import tempfile


@contextmanager
def TemporaryDirectory():
    with tempfile.TemporaryDirectory() as root:
        if os.name != "nt":
            yield root
            return
        # Python's Windows mode 0700 includes Administrators and SYSTEM.
        # Match the app's stricter one-principal rule in a fresh child.
        state = Path(root) / "state"
        state.mkdir()
        sid = subprocess.check_output(["whoami.exe", "/user", "/fo", "csv", "/nh"]).split(b'"')[-2].decode("ascii")
        subprocess.run(["icacls.exe", state, "/inheritance:r", "/grant:r", f"*{sid}:(OI)(CI)F"],
                       stdout=subprocess.DEVNULL, check=True)
        yield str(state)
