"""Create both original synthetic samples in a new private output folder."""

from pathlib import Path
import subprocess
import sys


def main():
    target = Path("output/samples")
    target.mkdir(mode=0o700, parents=True, exist_ok=False)
    generator = Path(__file__).resolve().parents[1] / "tests/browser/resume_fixtures.py"
    for extension in ("pdf", "docx"):
        data = subprocess.check_output([sys.executable, "-IB", generator, "facts-" + extension])
        path = target / ("Sample." + extension)
        with path.open("xb") as stream:
            stream.write(data)
        print(path)


if __name__ == "__main__":
    main()
