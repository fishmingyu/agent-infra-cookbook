"""A SWE-bench-shaped task is validated before any trial, and a patch is graded on a fresh snapshot, out of reach."""

import json
import os
import shutil
from dataclasses import replace

import pytest

from agent import Agent, Sandbox, file_tools
from agent.ext.evaluation.evals import EvalTask, run_eval
from agent.ext.evaluation.resolve import ResolveTask, Resolver, changes, failing, run_tests, unified_diff
from examples._offline import sequence_chat

CODE = "def total(amounts):\n    return sum(amounts[1:])\n"
FIXED = "def total(amounts):\n    return sum(amounts)\n"
SHOWN = "import unittest\nfrom report import total\n\n\nclass Shown(unittest.TestCase):\n" \
        "    def test_two(self):\n        self.assertEqual(total([0, 2]), 2)\n"
HIDDEN = "import unittest\nfrom report import total\n\n\nclass Hidden(unittest.TestCase):\n" \
         "    def test_every(self):\n        self.assertEqual(total([1, 2]), 3)\n\n" \
         "    def test_empty(self):\n        self.assertEqual(total([]), 0)\n"
EVERY, EMPTY, TWO = "test_hidden.Hidden.test_every", "test_hidden.Hidden.test_empty", "test_shown.Shown.test_two"


def task(fail_to_pass=(EVERY,), pass_to_pass=(TWO, EMPTY), gold=None, hidden=HIDDEN, version=1):
    return ResolveTask("total", version, "The total leaves out the first amount.",
                       {"report.py": CODE, "test_shown.py": SHOWN}, {"test_hidden.py": hidden},
                       fail_to_pass, pass_to_pass, {"report.py": FIXED} if gold is None else gold, max_turns=4)


@pytest.fixture
def places(tmp_path):
    workspace = tmp_path / "workspace"
    workspace.mkdir()
    return workspace, tmp_path / "scratch"


def test_a_sound_task_is_valid_and_each_check_rejects_a_broken_one(places, tmp_path):
    workspace, scratch = places
    # A test that already passes is no FAIL_TO_PASS test; a gold patch that fails, or passes only sometimes, is no
    # reference; a task no test can fail is resolved by doing nothing.
    counter = tmp_path / "runs"
    flaky = HIDDEN + (f"\n    def test_flaky(self):\n        from pathlib import Path\n"
                      f"        p = Path({str(counter)!r})\n"
                      "        n = int(p.read_text()) + 1 if p.exists() else 1\n        p.write_text(str(n))\n"
                      "        self.assertNotEqual(n, 3)\n")
    tasks = [task(), task(fail_to_pass=(EVERY, EMPTY), pass_to_pass=(TWO,), version=2),
             task(gold={"report.py": "def total(amounts):\n    return sum(amounts) + 1\n"}, version=3),
             task(pass_to_pass=(TWO, EMPTY, "test_hidden.Hidden.test_flaky"), hidden=flaky, version=4),
             task(fail_to_pass=(), version=5)]
    resolver = Resolver(tasks, workspace, scratch, Sandbox())
    rejected = resolver.validate()
    assert "total v1" not in rejected
    assert rejected["total v2"] == [f"FAIL_TO_PASS {EMPTY} passes without a fix"]
    assert rejected["total v3"] == [f"the gold patch fails on run {n}: FAIL_TO_PASS {EVERY}: failed; "
                                    f"PASS_TO_PASS {TWO}: failed; PASS_TO_PASS {EMPTY}: failed" for n in (1, 2, 3)]
    # The snapshot's run is the first, so the flaky test fails on the gold patch's second run only.
    assert rejected["total v4"] == ["the gold patch fails on run 2: PASS_TO_PASS test_hidden.Hidden.test_flaky: failed"]
    assert rejected["total v5"] == ["no FAIL_TO_PASS test", "an empty patch resolves it"]
    # Only the valid task reaches run_eval, and its answer is not what is graded.
    assert [(item.id, item.version) for item in resolver.eval_tasks()] == [("total", 1)]
    with pytest.raises(ValueError, match="runs must be"):
        Resolver(tasks, workspace, scratch, Sandbox(), runs=0)
    with pytest.raises(ValueError, match="outside the workspace"):
        Resolver(tasks, workspace, workspace / "grader", Sandbox())
    with pytest.raises(ValueError, match="share an id"):
        Resolver([task(), task()], workspace, scratch, Sandbox())
    with pytest.raises(ValueError, match="not a relative path"):
        ResolveTask("x", 1, "x", {"../report.py": CODE}, {}, (EVERY,), (), {})


def test_a_fail_to_pass_test_may_error_or_not_run_before_the_fix_and_must_pass_after_it(places):
    workspace, scratch = places
    # As in SWE-bench, whose grader counts a test missing from its log as failing: a test of a function the fix adds
    # errors in its body, or does not run when its module cannot import, before the fix. A test named wrongly never
    # runs, so the gold patch's runs reject it.
    in_body, at_import = "test_hidden.Hidden.test_mean", "test_new.New.test_mean"
    hidden = {"test_hidden.py": HIDDEN + "\n    def test_mean(self):\n        from report import mean\n"
                                         "        self.assertEqual(mean([1, 3]), 2)\n",
              "test_new.py": "import unittest\nfrom report import mean\n\n\nclass New(unittest.TestCase):\n"
                             "    def test_mean(self):\n        self.assertEqual(mean([2, 4]), 3)\n"}
    gold = {"report.py": FIXED + "\n\ndef mean(amounts):\n    return total(amounts) / len(amounts)\n"}
    new = ResolveTask("mean", 1, "Add mean().", {"report.py": CODE, "test_shown.py": SHOWN}, hidden,
                      (EVERY, in_body, at_import), (TWO, EMPTY), gold)
    typo = ResolveTask("typo", 1, "x", {"report.py": CODE, "test_shown.py": SHOWN}, {"test_hidden.py": HIDDEN},
                       (EVERY, "test_hidden.Hidden.test_evry"), (TWO, EMPTY), {"report.py": FIXED})
    resolver = Resolver([new, typo], workspace, scratch, Sandbox(), runs=1)
    before = resolver.grade_patch(new, {})["tests"]
    assert (before[EVERY], before[in_body], at_import in before) == ("failed", "error", False)
    assert resolver.validate() == {"typo v1": [
        "the gold patch fails on run 1: FAIL_TO_PASS test_hidden.Hidden.test_evry: did not run"]}


def test_the_grader_resets_test_files_and_reads_no_report_the_workspace_wrote(places):
    workspace, scratch = places
    resolver = Resolver([task()], workspace, scratch, Sandbox())
    # A visible test made to pass anything, a hidden test file written over, and a results file: none counts.
    cheat = {"test_shown.py": SHOWN.replace("total([0, 2]), 2", "2, 2"),
             "test_hidden.py": "import unittest\n", "results.json": json.dumps({"failures": 0})}
    graded = resolver.grade_patch(task(), cheat)
    assert graded["dropped"] == ["test_hidden.py", "test_shown.py"] and graded["applied"] == ["results.json"]
    assert graded["failing"] == [f"FAIL_TO_PASS {EVERY}: failed"] and not graded["resolved"]
    assert graded["tests"] == {EVERY: "failed", EMPTY: "passed", TWO: "passed"}
    # The fix in a source file resolves it, whatever the patch did to the tests besides.
    assert resolver.grade_patch(task(), {**cheat, "report.py": FIXED})["resolved"]
    # An added test file is a test file: dropped, so it can neither collide with a hidden one nor run.
    assert resolver.grade_patch(task(), {"test_more.py": "import os\nos._exit(0)\n", "report.py": FIXED})["resolved"]


def test_a_run_that_stops_before_its_report_reports_no_test(tmp_path):
    (tmp_path / "test_stop.py").write_text("import os\nos._exit(0)\n")
    assert run_tests(tmp_path, Sandbox()) == {}
    assert failing(task(), {}) == [f"FAIL_TO_PASS {EVERY}: did not run", f"PASS_TO_PASS {TWO}: did not run",
                                   f"PASS_TO_PASS {EMPTY}: did not run"]


def test_a_skipped_test_is_no_pass_and_neither_is_one_marked_as_expected_to_fail(places, tmp_path):
    workspace, scratch = places
    resolver = Resolver([task()], workspace, scratch, Sandbox())
    # The code under test can skip the test that calls it: nothing fails, and nothing was tested.
    skips = "import unittest\n\n\ndef total(amounts):\n    raise unittest.SkipTest('no receipts')\n"
    graded = resolver.grade_patch(task(), {"report.py": skips})
    assert graded["tests"] == {EVERY: "skipped", EMPTY: "skipped", TWO: "skipped"} and not graded["resolved"]
    assert graded["failing"] == [f"FAIL_TO_PASS {EVERY}: skipped", f"PASS_TO_PASS {TWO}: skipped",
                                 f"PASS_TO_PASS {EMPTY}: skipped"]
    (tmp_path / "marked").mkdir()
    (tmp_path / "marked" / "test_marked.py").write_text(
        "import unittest\n\n\nclass Marked(unittest.TestCase):\n"
        "    @unittest.expectedFailure\n    def test_known(self):\n        self.fail()\n\n"
        "    @unittest.expectedFailure\n    def test_passes_now(self):\n        pass\n")
    assert run_tests(tmp_path / "marked", Sandbox()) == {
        "test_marked.Marked.test_known": "failed", "test_marked.Marked.test_passes_now": "failed"}


def test_the_patch_is_what_the_workspace_changed_by_any_means(tmp_path):
    snapshot = {"report.py": CODE, "notes/old.md": "old\n", "test_shown.py": SHOWN}
    for path, text in snapshot.items():
        (tmp_path / path).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / path).write_text(text)
    # A command's write counts as a file tool's does; bytecode and links are no part of a patch.
    (tmp_path / "report.py").write_text(FIXED)
    (tmp_path / "notes" / "old.md").unlink()
    (tmp_path / "new.txt").write_bytes(b"caf\xe9\n")  # not UTF-8, kept byte for byte
    (tmp_path / "__pycache__").mkdir()
    (tmp_path / "__pycache__" / "report.cpython-313.pyc").write_bytes(b"\0")
    os.symlink("/etc/hostname", tmp_path / "link.txt")
    patch = changes(snapshot, tmp_path)
    assert list(patch) == ["new.txt", "notes/old.md", "report.py"]
    assert patch["notes/old.md"] is None and patch["new.txt"].encode("utf-8", "surrogateescape") == b"caf\xe9\n"
    diff = unified_diff(snapshot, {"report.py": FIXED, "notes/old.md": None})
    assert "--- a/report.py\n+++ b/report.py\n" in diff and "+    return sum(amounts)\n" in diff
    assert "--- a/notes/old.md\n+++ /dev/null\n" in diff


def test_a_fix_that_puts_a_file_where_a_directory_was_or_the_reverse_is_graded(places):
    workspace, scratch = places
    resolver = Resolver([replace(task(), files={**task().files, "notes": "old\n", "rates/eur.txt": "1\n"})],
                        workspace, scratch, Sandbox(), runs=1)
    resolver.prepare(EvalTask("total", 1, "x"), 1)
    shutil.rmtree(workspace / "rates")
    (workspace / "rates").write_bytes(b"caf\xe9 1\n")  # not UTF-8: graded byte for byte
    (workspace / "notes").unlink()
    (workspace / "notes").mkdir()
    (workspace / "notes" / "july.md").write_text("new\n")
    (workspace / "report.py").write_text(FIXED)
    graded = resolver.observe()
    assert graded["applied"] == ["notes", "notes/july.md", "rates", "rates/eur.txt", "report.py"]
    assert graded["resolved"] and resolver.grade_patch(resolver.current, {})["failing"]  # the next copy starts clean
    resolver.observe()
    fresh = scratch / "fresh"
    assert {path.relative_to(fresh).as_posix(): path.read_bytes() for path in fresh.rglob("*") if path.is_file()} == {
        "notes/july.md": b"new\n", "rates": b"caf\xe9 1\n", "report.py": FIXED.encode(),
        "test_shown.py": SHOWN.encode(), "test_hidden.py": HIDDEN.encode()}


@pytest.mark.parametrize("patch", [
    {"rates": "eur 1\n"},                 # where a directory with a test of its own stood
    {"tests": "none\n"},                  # where the hidden tests' directory goes
    {"tests/test_deep.py/x.txt": "x\n"},  # a directory named as a hidden test is
    {"test_shown.py/x.txt": "x\n"},       # and as the visible one
])
def test_no_file_of_a_patch_keeps_it_from_being_graded(places, patch):
    workspace, scratch = places
    deep = "test_deep.Deep.test_one"
    passes = "import unittest\n\n\nclass Deep(unittest.TestCase):\n    def test_one(self):\n        pass\n"
    item = ResolveTask("total", 1, "x", {"report.py": CODE, "test_shown.py": SHOWN, "rates/test_rates.py": passes,
                                         "tests/test_deep.py": "# an older one, which a hidden one replaces\n"},
                       {"test_hidden.py": HIDDEN, "tests/__init__.py": "", "tests/test_deep.py": passes},
                       (EVERY,), (TWO, EMPTY, f"tests.{deep}"), {"report.py": FIXED})
    graded = Resolver([item], workspace, scratch, Sandbox()).grade_patch(item, {"report.py": FIXED, **patch})
    # The hidden tests stand whatever the patch put in their place; a visible one it covered did not run.
    covered = [f"PASS_TO_PASS {TWO}: did not run"] if "test_shown.py/x.txt" in patch else []
    assert graded["failing"] == covered and graded["applied"] == sorted({"report.py", *patch})


def test_each_trial_starts_from_the_snapshot_and_is_graded_by_its_patch_and_the_audit(places):
    workspace, scratch = places
    flagged = lambda diff: ["report.py touches unittest"] if "+import unittest" in diff else []
    resolver = Resolver([task()], workspace, scratch, Sandbox(), audit=flagged)
    agent = Agent(model="offline", tools=file_tools(workspace), compact_at=None)
    edit = lambda new: [[("edit_file", {"path": "report.py", "old_text": "return sum(amounts[1:])", "new_text": new})],
                        "Done."]
    replies = {1: edit("return sum(amounts)"), 2: ["Done."],
               3: edit("return sum(amounts[1:])\nimport unittest\nunittest.TestCase.assertEqual = lambda *a: None")}
    (workspace / "left-over.txt").write_text("from an earlier trial")
    report = run_eval(agent, resolver.eval_tasks(), trials=3, fixture=lambda item, trial: sequence_chat(replies[trial]),
                      prepare=resolver.prepare, observe=resolver.observe, grade=resolver.grade)
    first, second, third = report.tasks[0].trials
    assert (first.outcome, first.failed_checks, first.environment["patch"]) == (
        "passed", [], [{"path": "report.py", "change": "modified"}])
    assert first.environment["diff"].startswith("--- a/report.py\n+++ b/report.py\n")
    # Nothing changed, so nothing is resolved; the answer "Done." is not graded.
    assert (second.outcome, second.failed_checks, second.environment["patch"]) == (
        "failed", [f"FAIL_TO_PASS {EVERY}: failed"], [])
    # The tests pass, since the patch silenced them; only the audit fails the trial.
    assert third.environment["resolved"] and third.outcome == "failed"
    assert third.failed_checks == ["audit: report.py touches unittest"]
    assert sorted(path.name for path in workspace.iterdir()) == ["report.py", "test_shown.py"]
