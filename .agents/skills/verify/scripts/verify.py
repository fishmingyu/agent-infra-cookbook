"""Run the checks a pull request needs: tests, offline examples, the CLI and documentation links.

    uv run python .agents/skills/verify/scripts/verify.py [--changed [REF] | --skip-tests]

Prints a line as each check finishes, then the output of each failure; exits 1 if any failed.
`--changed` is for work under way: it runs only the tests and the examples that a change concerns. The change is what
differs from REF, or, without one, what is not committed yet, or else the last commit.
`--skip-tests` leaves out the test suite, for CI, which runs it in a step of its own.
A whole run keeps the machine busy for minutes, so it waits until no other one of yours is going on there.
"""

from __future__ import annotations  # an older python3 can start this too: the checks themselves run in uv's Python

import ast
from contextlib import contextmanager
import os
from pathlib import Path
import re
import shutil
import subprocess
import sys
import tempfile
import time
from urllib.parse import unquote

try:
    import fcntl
except ImportError:  # Windows, where a whole run never waits
    fcntl = None

ROOT = Path(__file__).resolve().parents[4]
PYTHON = ["uv", "run", "python"] if shutil.which("uv") else [sys.executable]
# A link or a picture of a Markdown text, or of the HTML in it: a file, a #heading, or both.
LINK = re.compile(r"""\]\(([^)\s#]*)(?:#([^)\s]*))?|\b(?:src|srcset|href)="([^"\s#]*)(?:#([^"\s]*))?""")
FENCED = re.compile(r"^ *(`{3,}|~{3,}).*?^ *\1[`~]*$", re.MULTILINE | re.DOTALL)
CODE_SPAN = re.compile(r"(?<!`)(`+)(?!`).+?(?<!`)\1(?!`)", re.DOTALL)
# What an example that grades children prints when it stops because no sandbox here can hide the grader's files.
NO_SANDBOX = "No sandbox here can hide"
# A name that stands in more of the Python tests than this, as `Agent` does, does not tell which of them a change
# concerns.
COMMON = 12
# The configuration for coding agents, whose names tests also give to files of their own, and the tests that hold it.
AGENT_FILES = ("AGENTS.md", "CLAUDE.md", ".agents/", ".claude/", ".codex/", ".mcp.json")
AGENT_TESTS = "tests/test_agent_config.py"
# The one test that runs all of the book's own; `--changed` runs those it needs by themselves.
BOOK_SUITE = "tests/test_book.py::test_the_book_s_figures_and_films_keep_the_runtime_contracts"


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
    """Each link or picture in a tracked Markdown file that names a file, or a heading of one, that is not there."""
    tracked = subprocess.run(["git", "ls-files", "*.md"], cwd=ROOT, capture_output=True, text=True).stdout.split()
    if not tracked:
        return ["git lists no Markdown files here"]
    texts = {}

    def text(path: Path) -> str:
        if path not in texts:
            texts[path] = FENCED.sub("", path.read_text(encoding="utf-8"))
        return texts[path]

    broken = []
    for name in tracked:
        for found in LINK.finditer(CODE_SPAN.sub("", text(ROOT / name))):
            target, heading = found[1] or found[3] or "", found[2] or found[4] or ""
            if "://" in target or target.startswith("mailto:"):
                continue
            to = ((ROOT / name).parent / target if target else ROOT / name).resolve()
            if not to.exists() or heading and to.suffix == ".md" and unquote(heading) not in headings(text(to)):
                broken.append(f"{name}: {target}{'#' * bool(heading)}{heading}")
    return broken


def headings(text: str) -> set[str]:
    """What a link can name in a Markdown text: GitHub's name for each heading, and each id its HTML sets."""
    names, times = set(re.findall(r'\b(?:id|name)="([^"]+)"', text)), {}
    for title in re.findall(r"^#{1,6} +(.+?)[ #]*$", text, re.MULTILINE):
        title = re.sub(r"\[([^]]*)\]\([^)]*\)", r"\1", title)  # a link in a heading counts by its words
        name = re.sub(r"[^\w -]", "", title.lower()).replace(" ", "-")
        names.add(f"{name}-{times[name]}" if name in times else name)
        times[name] = times.get(name, 0) + 1
    return names


def changed_files(ref: str | None = None) -> list[str]:
    """The files that differ from where the branch left `ref`, new ones included. Without a `ref`, those not committed
    yet, or else those of the last commit."""
    def git(*args: str) -> set[str]:
        done = subprocess.run(["git", *args], cwd=ROOT, capture_output=True, text=True, check=True)
        return set(done.stdout.splitlines())

    files = git("diff", "--name-only", "--merge-base", ref or "HEAD")
    files |= git("ls-files", "--others", "--exclude-standard")
    return sorted(files or (set() if ref else git("diff", "--name-only", "HEAD~1", "HEAD")))


def tests_of(files: list[str]) -> list[str]:
    """The test files that a change to `files` concerns: each of them among `files`, each that holds the name of one,
    and each Python test that uses what a changed module of `agent/` defines."""
    tests = {path.relative_to(ROOT).as_posix(): path.read_text(encoding="utf-8")
             for pattern in ("tests/test_*.py", "tests/book_*.test.mjs") for path in ROOT.glob(pattern)}

    def holding(name: str) -> tuple[set[str], set[str]]:
        """The Python tests and the book's that hold `name` as a word."""
        word = re.compile(rf"(?<![\w-]){re.escape(name)}(?!\w)")
        found = {test for test, text in tests.items() if word.search(text)}
        python = {test for test in found if test.endswith(".py")}
        return python if len(python) <= COMMON else set(), found - python

    found = {name for name in files if name in tests}
    for name in set(files) - set(tests):
        path = ROOT / name
        if name.startswith(AGENT_FILES):
            found.add(AGENT_TESTS)
        elif name.startswith("agent/") and path.suffix == ".py" and path.exists():
            found |= {f"tests/test_{path.stem}.py"} & set(tests)
            found |= set().union(*holding(name), *holding(
                name.removesuffix("/__init__.py").removesuffix(".py").replace("/", ".")))
            for node in ast.parse(path.read_text(encoding="utf-8")).body:
                if isinstance(node, (ast.ClassDef, ast.FunctionDef, ast.AsyncFunctionDef)) and node.name != "main":
                    found |= holding(node.name)[0]
        else:
            found |= set().union(*holding(path.stem if name.startswith("examples/") else path.name))
    return sorted(found)


@contextmanager
def turn():
    """Hold the machine for a whole run. Two at once slow each other until tests fail on their time limits."""
    if fcntl is None:
        yield
        return
    with open(Path(tempfile.gettempdir()) / f"agent-infra-cookbook-verify-{os.getuid()}.lock", "a+") as lock:
        try:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            lock.seek(0)
            print(f"wait  for the whole run in {lock.read()}", flush=True)
            fcntl.flock(lock, fcntl.LOCK_EX)
        lock.truncate(0)
        lock.write(f"{ROOT}, which started at {time.strftime('%H:%M')}")
        lock.flush()
        yield


def main(argv: list[str]) -> int:
    if "--changed" not in argv:
        with turn():
            return checks("--skip-tests" in argv)
    ref = argv[argv.index("--changed") + 1:][:1]
    files = changed_files(*ref)
    return checks(False, files)


def checks(skip_tests: bool, changed: list[str] | None = None) -> int:
    """Run the checks and print what each found: all of them, or those that the `changed` files concern."""
    results = []

    def report(name: str, ok: bool, output: str) -> None:
        results.append((name, ok, output))
        print(f"{'ok' if ok else 'FAIL':5} {name}", flush=True)  # now, not at the end: the checks take minutes

    if changed is not None:
        tests = tests_of(changed)
        python = [test for test in tests if test.endswith(".py")]
        book = [test for test in tests if test.endswith(".mjs")]
        print(f"run   {len(tests)} test files for {len(changed)} changed:", *tests or ["no test names them"], flush=True)
        if python:
            report("tests", *run([*PYTHON, "-m", "pytest", "-q", *python, "--deselect", BOOK_SUITE], timeout=900))
        if book and shutil.which("node"):
            # This reporter names the failures last, where the end of a long output keeps them.
            report("book tests", *run(["node", "--test", "--test-reporter=spec", *book], timeout=900))
    elif not skip_tests:
        print("run   tests (takes a few minutes)", flush=True)
        report("tests", *run([*PYTHON, "-m", "pytest", "-q"], timeout=900))
    for name, argv in examples():
        if changed is not None and f"examples/{name}.py" not in changed:
            continue
        if argv is None:
            print(f"skip  example {name} (needs an API key)", flush=True)
        else:
            ok, output = run(argv, timeout=120)
            if not ok and NO_SANDBOX in output:
                print(f"skip  example {name} (needs a sandbox that hides paths: bubblewrap or Seatbelt)", flush=True)
            else:
                report(f"example {name}", ok, output)
    report("cli --help", *run([*PYTHON, "-m", "agent", "--help"], timeout=60))
    links = broken_links()
    report("doc links", not links, "\n".join(links))
    for name, ok, output in results:
        if not ok:
            print(f"\n---- {name} ----\n{output.strip()[-4000:]}")
    return 0 if all(ok for _, ok, _ in results) else 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
