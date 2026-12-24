"""Run the demo on a fresh loopback port for browser tests."""

import os
from contextlib import contextmanager
from subprocess import PIPE, Popen


@contextmanager
def server(directory):
    env = dict(os.environ, NODE_ENV="development", SCHOLARCAMP_DEMO_ACCOUNTS="1",
               SCHOLARCAMP_DEMO_DATA_DIR=directory, PORT="0")
    with Popen(["node", "src/app/server.ts"], env=env, stdout=PIPE, stderr=PIPE, text=True) as process:
        try:
            base = process.stdout.readline().strip().removeprefix("ScholarCamp is listening at ")
            assert base.startswith("http://127.0.0.1:")
            yield base
        finally:
            process.terminate()
            out, err = process.communicate(timeout=5)
            if out or err:
                raise AssertionError("Unexpected server logs after startup. Output suppressed for privacy.")
