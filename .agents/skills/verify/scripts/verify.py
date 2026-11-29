"""Run the checks a pull request needs: tests, offline examples, the CLI and documentation links.

    python3 .agents/skills/verify/scripts/verify.py [--skip-tests]

Prints one line per check and the output of each failure; exits 1 if any failed.
`--skip-tests` leaves out the test suite, for CI, which runs it in a step of its own.
"""

from pathlib import Path
import re
import shutil
import subprocess
import sys

ROOT = Path(__file__).resolve().parents[4]
PYTHON = ["uv", "run", "python"] if shutil.which("uv") else [sys.executable]
LINK = re.compile(r"\]\(([^)#\s]+)(?:#[^)]*)?\)")
# What an example that grades children prints when it stops because no sandbox here can hide the grader's files.
NO_SANDBOX = "No sandbox here can hide"


def run(argv: list[str], timeout: float) -> tuple[bool, str]:
    try:
        done = subprocess.run(argv, cwd=ROOT, capture_output=True, text=True, timeout=timeout)
    except subprocess.TimeoutExpired:
        return False, f"timed out after {timeout:g} s"
    return done.returncode == 0, done.stdout + done.stderr


def examples() -> list[tuple[str, list[str] | None]]:
    """Each example and how to run it offline, or None when it needs an API key."""
    found = []
    for path in sorted((ROOT / "examples").glob("[0-9][0-9]_*.py")):
        source = path.read_text(encoding="utf-8")
        module = f"examples.{path.stem}"
        if "--offline" in source:
            found.append((path.stem, [*PYTHON, "-m", module, "--offline"]))
        elif "load_env" in source:
            found.append((path.stem, None))
        else:
            found.append((path.stem, [*PYTHON, "-m", module]))
    return found


def broken_links() -> list[str]:
    tracked = subprocess.run(["git", "ls-files", "*.md"], cwd=ROOT, capture_output=True, text=True).stdout.split()
    broken = []
    for name in tracked:
        path = ROOT / name
        for target in LINK.findall(path.read_text(encoding="utf-8")):
            if "://" not in target and not target.startswith("mailto:") and not (path.parent / target).exists():
                broken.append(f"{name}: {target}")
    return broken


def main(argv: list[str]) -> int:
    results = [] if "--skip-tests" in argv else [("tests", *run([*PYTHON, "-m", "pytest", "-q"], timeout=900))]
    for name, argv in examples():
        if argv is None:
            print(f"skip  example {name} (needs an API key)")
        else:
            ok, output = run(argv, timeout=120)
            if not ok and NO_SANDBOX in output:
                print(f"skip  example {name} (needs a sandbox that hides paths: bubblewrap or Seatbelt)")
            else:
                results.append((f"example {name}", ok, output))
    results.append(("cli --help", *run([*PYTHON, "-m", "agent", "--help"], timeout=60)))
    links = broken_links()
    results.append(("doc links", not links, "\n".join(links)))
    for name, ok, _ in results:
        print(f"{'ok' if ok else 'FAIL':5} {name}")
    for name, ok, output in results:
        if not ok:
            print(f"\n---- {name} ----\n{output.strip()[-4000:]}")
    return 0 if all(ok for _, ok, _ in results) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
