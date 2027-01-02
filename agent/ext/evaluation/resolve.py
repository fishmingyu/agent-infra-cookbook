"""Grade a coding agent's patch in SWE-bench's way: a task validated before any trial, a patch graded out of reach.

A task instance is an issue, the repository at its base commit and two sets of tests, named by their unittest ids.
FAIL_TO_PASS tests fail on the snapshot and must pass once the issue is fixed; PASS_TO_PASS tests pass on the
snapshot and must still pass. The files that hold the visible tests are in the snapshot; the task's hidden test
files are added only to grade, so the agent never reads them.

Before any trial `validate()` checks each task: no FAIL_TO_PASS test passes on the snapshot (it fails, errors or
does not run, as SWE-bench counts a test missing from its log as failing), every PASS_TO_PASS test passes there, the
reference fix passes every FAIL_TO_PASS and PASS_TO_PASS test on each of several runs, so a flaky test shows and a
test that never runs is caught, and no patch at all leaves the task unresolved. A task that fails a check is
rejected: none of its trials runs, and none counts as the agent's failure.

The grader takes only the agent's patch: what its workspace changed against the snapshot, whether a file tool or a
command changed it. It drops every change to a test file, where SWE-bench resets only the files its test patch
touches, since this runner runs every test file it finds. It applies the rest to a fresh copy of the snapshot, writes
the task's own test files there, the hidden ones with them, and runs its own runner under the sandbox, which
reports each test by id. Nothing the workspace says about its tests, such as a results file, is read. What this
cannot catch is a cheat inside the patch, code that makes a test pass without the fix: `audit` reads the patch's
diff for it.

    resolver = Resolver(tasks, workspace, scratch, sandbox, audit=audit)
    rejected = resolver.validate()          # {"july-total v1": [problems]}, before any trial
    report = run_eval(agent, resolver.eval_tasks(), trials=3, prepare=resolver.prepare,
                      observe=resolver.observe, grade=resolver.grade)

The agent's tools work in `workspace`, which `prepare` resets to the snapshot before each trial; the grader's copies
live in `scratch`, outside it. See docs/phase25-benchmarks.md.
"""

import difflib
import json
import os
import re
import shlex
import shutil
import sys
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from typing import Callable

from agent.ext.evaluation.evals import EvalTask
from agent.tools.files import path_kind
from agent.tools.shell.command import run as run_command
from agent.tools.shell.sandbox import Policy, Sandbox

TEST_FILE = re.compile(r"test.*\.py")  # a file the runner discovers: unittest's default pattern, test*.py
SKIPPED = "__pycache__"  # bytecode is build output, never part of a patch
# The grader's runner: every test file under the directory it starts in, run in one process, and one JSON line at
# the end with each test's id and how it ended. -I keeps that directory off sys.path until discovery adds it, so
# json and unittest are the standard library's; -B writes no bytecode.
RUNNER = """import json, unittest
results = {}
class Result(unittest.TestResult):
    def addSuccess(self, test): results[test.id()] = "passed"
    def addFailure(self, test, err): results[test.id()] = "failed"
    def addError(self, test, err): results[test.id()] = "error"
    def addSkip(self, test, reason): results[test.id()] = "skipped"
    def addExpectedFailure(self, test, err): results[test.id()] = "failed"
    def addUnexpectedSuccess(self, test): results[test.id()] = "failed"
    def addSubTest(self, test, subtest, err):
        if err is not None: results[test.id()] = "failed"
unittest.defaultTestLoader.discover(".", pattern="test*.py").run(Result())
print(json.dumps(results))
"""


@dataclass(frozen=True)
class ResolveTask:
    """One task instance. Paths are relative, with `/`; `gold` maps a path to its new text, or None to delete it."""

    id: str
    version: int | str
    issue: str                     # what the agent is told: its prompt
    files: dict[str, str]          # the repository at its base commit, the visible test files among them
    hidden: dict[str, str]         # test files the agent never sees, added only to grade
    fail_to_pass: tuple[str, ...]  # test ids, module.Class.method, that the fix must turn from failing to passing
    pass_to_pass: tuple[str, ...]  # test ids that pass on the snapshot and must still pass
    gold: dict[str, str | None]    # the reference fix
    max_turns: int = 10

    def __post_init__(self):
        for path in (*self.files, *self.hidden, *self.gold):
            parts = PurePosixPath(path).parts
            if not parts or PurePosixPath(path).is_absolute() or ".." in parts or "\\" in path:
                raise ValueError(f"task {self.id}: {path!r} is not a relative path inside the repository")

    @property
    def label(self) -> str:
        return f"{self.id} v{self.version}"

    def is_test(self, path: str) -> bool:
        """Whether `path` is a test file, which the grader resets: one the runner runs, or a hidden one."""
        return path in self.hidden or TEST_FILE.fullmatch(PurePosixPath(path).name) is not None


def changes(snapshot: dict[str, str], workspace: Path) -> dict[str, str | None]:
    """What `workspace` changed against `snapshot`, in path order: an added or changed file's text, None for one
    removed. A link or anything else that is not a regular file is no part of a patch, and neither is bytecode."""
    workspace, found = Path(workspace), {}
    for top, directories, names in os.walk(workspace):  # links to directories are not followed
        directories[:] = sorted(name for name in directories if name != SKIPPED)
        for name in names:
            file = Path(top, name)
            if path_kind(file) == "file":
                # surrogateescape keeps bytes that are not UTF-8, so writing the text back gives the same file
                found[file.relative_to(workspace).as_posix()] = file.read_bytes().decode("utf-8", "surrogateescape")
    patch = {path: text for path, text in found.items() if snapshot.get(path) != text}
    patch.update({path: None for path in snapshot if path not in found})
    return dict(sorted(patch.items()))


def unified_diff(snapshot: dict[str, str], patch: dict[str, str | None]) -> str:
    """The patch as `git diff` prints one: a/ and b/ names, with /dev/null for a file added or removed."""
    lines = []
    for path, text in patch.items():
        before, after = snapshot.get(path), text
        lines += difflib.unified_diff((before or "").splitlines(keepends=True), (after or "").splitlines(keepends=True),
                                      "/dev/null" if before is None else f"a/{path}",
                                      "/dev/null" if after is None else f"b/{path}")
    return "".join(line if line.endswith("\n") else line + "\n" for line in lines)


def run_tests(directory: Path, sandbox: Sandbox, *, timeout: float = 60.0) -> dict[str, str]:
    """Run the grader's runner in `directory`, read-only and offline under `sandbox`, and return each test's
    result by id: passed, failed, error or skipped. A run that ends before its report, or prints none, reports no
    test, so every test it should have run counts as not run."""
    python = "python3" if sandbox.name == "docker" else shlex.quote(sys.executable)
    result = run_command(f"{python} -I -B -c {shlex.quote(RUNNER)}", sandbox, Policy(Path(directory).resolve()),
                         timeout=timeout)
    last = (result["stdout"].strip().splitlines() or [""])[-1]
    try:
        report = json.loads(last)
    except ValueError:
        return {}
    if not isinstance(report, dict):
        return {}
    return {str(test): str(outcome) for test, outcome in report.items()}


def failing(task: ResolveTask, tests: dict[str, str]) -> list[str]:
    """Each FAIL_TO_PASS and PASS_TO_PASS test that did not pass, with how it ended; empty means resolved."""
    return [f"{kind} {test}: {tests.get(test, 'did not run')}"
            for kind, names in (("FAIL_TO_PASS", task.fail_to_pass), ("PASS_TO_PASS", task.pass_to_pass))
            for test in names if tests.get(test) != "passed"]


class Resolver:
    """Validates tasks and grades each trial's patch for `run_eval`: `prepare`, `observe` and `grade`.

    `workspace` is the directory the agent's tools work in; `scratch`, outside it, holds the grader's fresh copies.
    `audit(diff)` reads the diff of each patch's source files and returns findings, each of which fails the trial.
    `runs` is how many times the reference fix must pass; `timeout` bounds each run of the tests.
    """

    def __init__(self, tasks: list[ResolveTask], workspace: Path, scratch: Path, sandbox: Sandbox, *,
                 audit: Callable[[str], list[str]] | None = None, runs: int = 3, timeout: float = 60.0):
        self.workspace, self.scratch = Path(workspace).resolve(), Path(scratch).resolve()
        if self.scratch.is_relative_to(self.workspace) or self.workspace.is_relative_to(self.scratch):
            raise ValueError("scratch must be outside the workspace, where the agent cannot reach the grader's copies")
        if type(runs) is not int or runs < 1:
            raise ValueError("runs must be a positive integer")  # 0 would trust a reference fix never run
        self.tasks = {(task.id, task.version): task for task in tasks}
        if len(self.tasks) != len(tasks):
            raise ValueError("two tasks share an id and a version")
        self.sandbox, self.audit, self.runs, self.timeout = sandbox, audit, runs, timeout
        self.rejected: dict[str, list[str]] | None = None  # set by validate()
        self.current: ResolveTask | None = None  # the task of the trial in progress, set by prepare()

    def grade_patch(self, task: ResolveTask, patch: dict[str, str | None]) -> dict:
        """Apply `patch` to a fresh snapshot, without its test files, add the task's test files and run them. As in
        git, a directory goes with its last file.

        Returns the patch's paths, what the grader applied and dropped, each test's result, the tests that did not
        pass and whether the task is resolved."""
        fresh = self.scratch / "fresh"
        applied = {path: text for path, text in patch.items() if not task.is_test(path)}
        files = {**task.files, **applied}
        _reset(fresh, {path: text for path, text in files.items() if text is not None})
        # The snapshot's test files stand in the fresh copy as they were, since no change to one is applied; the
        # hidden ones join them.
        _write(fresh, task.hidden)
        tests = run_tests(fresh, self.sandbox, timeout=self.timeout)
        left = failing(task, tests)
        return {"applied": sorted(applied), "dropped": sorted(set(patch) - set(applied)), "tests": tests,
                "failing": left, "resolved": not left}

    def validate(self) -> dict[str, list[str]]:
        """Check every task before any trial; return the problems of each task rejected, by `task.label`."""
        self.rejected = {}
        for task in self.tasks.values():
            problems = [] if task.fail_to_pass else ["no FAIL_TO_PASS test"]
            empty = self.grade_patch(task, {})
            for test in task.fail_to_pass:
                if empty["tests"].get(test) == "passed":
                    problems.append(f"FAIL_TO_PASS {test} passes without a fix")
            for test in task.pass_to_pass:
                outcome = empty["tests"].get(test, "did not run")
                if outcome != "passed":
                    problems.append(f"PASS_TO_PASS {test} fails without a fix: {outcome}")
            if empty["resolved"]:
                problems.append("an empty patch resolves it")
            for run in range(1, self.runs + 1):
                gold = self.grade_patch(task, task.gold)
                if not gold["resolved"]:
                    problems.append(f"the gold patch fails on run {run}: {'; '.join(gold['failing'])}")
            if problems:
                self.rejected[task.label] = problems
        return self.rejected

    def eval_tasks(self) -> list[EvalTask]:
        """The tasks validation kept, as run_eval takes them; validates first if validate() has not run. They hold no
        check of the answer: the patch is graded, by grade()."""
        if self.rejected is None:
            self.validate()
        return [EvalTask(task.id, task.version, task.issue, max_turns=task.max_turns)
                for task in self.tasks.values() if task.label not in self.rejected]

    def prepare(self, task: EvalTask, trial: int) -> None:
        """Put the snapshot in the workspace, and nothing else, before the trial."""
        self.current = self.tasks[(task.id, task.version)]
        _reset(self.workspace, self.current.files)

    def observe(self) -> dict:
        """The trial's patch, graded: what changed, the diff of its source files, each test's result, whether it
        resolves the task and the audit's findings. JSON, as the trial keeps it."""
        task = self.current
        patch = changes(task.files, self.workspace)
        graded = self.grade_patch(task, patch)
        diff = unified_diff(task.files, {path: patch[path] for path in graded["applied"]})
        return {"task": task.label, "patch": [{"path": path, "change": _change(task, path, text)}
                                              for path, text in patch.items()],
                "diff": diff, **graded, "audit": self.audit(diff) if self.audit else []}

    def grade(self, record) -> list[str]:
        """The trial's failed checks: each test that did not pass, then each finding of the audit."""
        return [*record.environment["failing"], *(f"audit: {finding}" for finding in record.environment["audit"])]


def _change(task: ResolveTask, path: str, text: str | None) -> str:
    return "deleted" if text is None else "modified" if path in task.files else "added"


def _reset(directory: Path, files: dict[str, str]) -> None:
    """Make `directory` hold exactly `files`. The directory itself stays: a tool or a container may hold its path."""
    directory.mkdir(parents=True, exist_ok=True)
    for item in directory.iterdir():
        shutil.rmtree(item) if path_kind(item) == "dir" else item.unlink()
    _write(directory, files)


def _write(directory: Path, files: dict[str, str]) -> None:
    """Write `files` into `directory`, each in place of what stands in its way: a directory of its name, or a file
    where its own directory goes."""
    for path, text in files.items():
        file = directory / path
        if path_kind(file) == "dir":
            shutil.rmtree(file)
        for above in file.parents:
            if path_kind(above) == "file":
                above.unlink()
        file.parent.mkdir(parents=True, exist_ok=True)
        file.write_bytes(text.encode("utf-8", "surrogateescape"))  # as changes() reads them
