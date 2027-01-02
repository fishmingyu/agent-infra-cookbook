"""Tasks for several workers on one repository: worktrees, the files a task may write, the cap, the record, and
a worker that asks the orchestrator and is parked until the answer."""

import contextlib
from dataclasses import replace
import json
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import threading
import time

import pytest

from agent.errors import ConfigError
from agent.ext.orchestration import tasks as runner
from agent.ext.orchestration.ask import Ask, Asks
from agent.ext.orchestration.harness import Codex, Scripted, Worker
from agent.ext.orchestration.tasks import Result, Task, add_worktree, changed, git, outside, read_tasks, run_tasks

pytestmark = pytest.mark.skipif(os.name != "posix" or shutil.which("git") is None,
                                reason="needs process groups and git")

STARTED = {"type": "thread.started", "thread_id": "$session"}
COMPLETED = {"type": "turn.completed", "usage": {"input_tokens": 0, "output_tokens": 0}}


def says(text):
    return {"type": "item.completed", "item": {"type": "agent_message", "text": text}}


def writes(path, content="new\n"):
    return {"write": path, "content": content}


@pytest.fixture
def repo(tmp_path):
    """A repository with one commit on main: FORMAT.md and report.py."""
    repo = tmp_path / "july"
    repo.mkdir()
    git(repo, "init", "--quiet", "--initial-branch", "main")
    for name, value in (("user.name", "Kim"), ("user.email", "kim@example.com"), ("commit.gpgsign", "false")):
        git(repo, "config", name, value)
    (repo / "FORMAT.md").write_text("amount\n", encoding="utf-8")
    (repo / "report.py").write_text("ROWS = []\n", encoding="utf-8")
    git(repo, "add", "--all")
    git(repo, "commit", "--quiet", "-m", "the July report")
    return repo


class Workers:
    """Makes each task's Worker: a scripted harness that plays the turns given for the task's name."""

    def __init__(self, tmp_path, **turns):
        self.tmp_path, self.made, self.asks = tmp_path, {}, None  # with `asks`, a worker's harness can ask
        self.most, self.now, self.lock = 0, 0, threading.Lock()
        for name, played in turns.items():
            (tmp_path / f"{name}.json").write_text(json.dumps({"turns": played}), encoding="utf-8")

    def __call__(self, task, directory):
        counted, name = self, task.name.replace("-", "_")

        class Counted(Worker):
            def send(self, prompt, **options):
                with counted.lock:
                    counted.now += 1
                    counted.most = max(counted.most, counted.now)
                try:
                    return super().send(prompt, **options)
                finally:
                    with counted.lock:
                        counted.now -= 1

        self.made[task.name] = Counted(Scripted(self.tmp_path / f"{name}.json", self.tmp_path / "home"), directory,
                                       self.tmp_path / f"{name}.jsonl",
                                       env=self.asks.env(task.name) if self.asks else None)
        return self.made[task.name]

    def prompts(self, name):
        """The prompts the task's worker was sent, as its log holds them."""
        lines = (self.tmp_path / f"{name}.jsonl").read_text(encoding="utf-8").splitlines()
        return [record["prompt"] for record in map(json.loads, lines) if record["record"] == "launch"]


def run(tmp_path, repo, tasks, workers, **options):
    return run_tasks(tasks, repo, tmp_path / "worktrees", workers, tmp_path / "record.jsonl", **options)


def tasks_file(tmp_path, *tasks):
    (tmp_path / "tasks.json").write_text(json.dumps({"tasks": tasks}), encoding="utf-8")
    return tmp_path / "tasks.json"


def test_read_tasks_returns_the_tasks_of_a_file_in_its_order(tmp_path):
    file = tasks_file(tmp_path, {"name": "export", "prompt": "Add export.py.", "writes": ["export.py"],
                                 "after": ["travel-total"]},
                      {"name": "travel-total", "prompt": "Add travel.py.", "writes": ["travel.py", "tests/*"]})
    assert read_tasks(file) == [Task("export", "Add export.py.", ("export.py",), ("travel-total",)),
                                Task("travel-total", "Add travel.py.", ("travel.py", "tests/*"))]


@pytest.mark.parametrize("tasks, said", [
    ([{"name": "a"}], "holds no list of tasks"),
    ([{"name": "../a", "prompt": "go"}], "a branch and a directory"),
    ([{"name": "-b", "prompt": "go"}], "a branch and a directory"),
    ([{"name": "a", "prompt": " "}], "has no prompt"),
    ([{"name": "a", "prompt": "go", "writes": [1]}], "lists of names"),
    ([{"name": "a", "prompt": "go", "writes": "src/*"}], "lists of names"),
    ([{"name": "a", "prompt": "go"}, {"name": "b", "prompt": "go", "after": "a"}], "lists of names"),
    ([{"name": "a", "prompt": "go"}, {"name": "a", "prompt": "go"}], "share a name"),
    ([{"name": "a", "prompt": "go", "writes": ["x.py"]}, {"name": "b", "prompt": "go", "writes": ["x.py"]}],
     "x.py has two owners, a and b"),
    ([{"name": "a", "prompt": "go", "after": ["b"]}], "is after ['b']"),
    ([{"name": "a", "prompt": "go", "after": ["b"]}, {"name": "b", "prompt": "go", "after": ["a"]}],
     "wait for each other: ['a', 'b']"),
])
def test_read_tasks_refuses_a_file_it_cannot_run(tmp_path, tasks, said):
    with pytest.raises(ConfigError, match=said.replace("[", r"\[").replace("]", r"\]")):
        read_tasks(tasks_file(tmp_path, *tasks))


def test_read_tasks_refuses_a_file_that_is_not_json(tmp_path):
    (tmp_path / "tasks.json").write_text("tasks:", encoding="utf-8")
    with pytest.raises(ConfigError, match="holds no list of tasks"):
        read_tasks(tmp_path / "tasks.json")
    with pytest.raises(ConfigError, match="holds no list of tasks"):
        read_tasks(tmp_path / "missing.json")


def test_changed_lists_what_differs_from_the_base_whether_committed_edited_added_deleted_or_renamed(repo):
    base = git(repo, "rev-parse", "HEAD")
    (repo / "travel.py").write_text("total = 0\n", encoding="utf-8")
    git(repo, "add", "--all")
    git(repo, "commit", "--quiet", "-m", "by the harness itself")
    (repo / "meals.py").write_text("total = 0\n", encoding="utf-8")
    (repo / "report.py").rename(repo / "july.py")
    (repo / "FORMAT.md").unlink()
    assert changed(repo, base) == ["FORMAT.md", "july.py", "meals.py", "report.py", "travel.py"]
    assert outside(changed(repo, base), ("*.py",)) == ["FORMAT.md"]
    assert outside(["tests/unit/test_a.py", "a.py"], ("tests/*",)) == ["a.py"]
    assert outside(["app/[id]/page.tsx", "app/i/page.tsx"], ("app/[id]/page.tsx",)) == []  # by name, and as a pattern
    assert git(repo, "diff", "--cached", "--name-only") == ""  # the look staged nothing


def test_each_task_gets_a_worktree_and_a_branch_and_its_change_is_committed_there(tmp_path, repo):
    workers = Workers(tmp_path, travel=[[STARTED, writes("travel.py"), COMPLETED]],
                      meals=[[STARTED, writes("meals.py"), COMPLETED]])
    results = run(tmp_path, repo, [Task("travel", "Add travel.py.", ("travel.py",)),
                                   Task("meals", "Add meals.py.", ("meals.py",))], workers)
    assert [(result.status, result.turns) for result in results.values()] == [("done", 1), ("done", 1)]
    for name in ("travel", "meals"):
        directory = tmp_path / "worktrees" / name
        assert results[name].directory == directory and (directory / f"{name}.py").exists()
        assert git(directory, "rev-parse", "--abbrev-ref", "HEAD") == name
        assert git(repo, "rev-parse", name) == results[name].commit
        assert git(repo, "show", "--name-only", "--format=", name) == f"{name}.py"
    assert not (tmp_path / "worktrees" / "travel" / "meals.py").exists()  # neither sees the other's file
    assert sorted(path.name for path in repo.iterdir()) == [".git", "FORMAT.md", "report.py"]  # nor does main
    assert workers.prompts("travel") == ["Add travel.py.\n\nYou may change only these paths: travel.py."]


def test_a_task_with_no_writes_is_told_so_and_may_change_nothing(tmp_path, repo):
    workers = Workers(tmp_path, look=[[STARTED, says("FORMAT.md names one column."), COMPLETED]])
    results = run(tmp_path, repo, [Task("look", "Read FORMAT.md.")], workers)
    assert results["look"].status == "done" and results["look"].commit == git(repo, "rev-parse", "main")
    assert workers.prompts("look") == ["Read FORMAT.md.\n\nYou may change no file."]


def test_a_task_that_changed_another_file_goes_back_to_its_worker_in_the_same_session(tmp_path, repo):
    workers = Workers(tmp_path, meals=[[STARTED, writes("meals.py"), writes("FORMAT.md", "cost\n"), COMPLETED],
                                       [STARTED, writes("FORMAT.md", "amount\n"), COMPLETED]])
    heard = []
    results = run(tmp_path, repo, [Task("meals", "Add meals.py.", ("meals.py",))], workers, on_change=heard.append)
    assert (results["meals"].status, results["meals"].turns, results["meals"].refused) == ("done", 2, ())
    assert [(result.status, result.turns, result.refused) for result in heard] == [
        ("running", 1, ()), ("running", 2, ("FORMAT.md",)), ("done", 2, ())]
    assert workers.prompts("meals")[1] == ("These paths are outside what this task may change: FORMAT.md. "
                                           "Undo your changes to them.")
    assert len({turn.session_id for turn in workers.made["meals"].turns()}) == 1
    assert git(repo, "show", "--name-only", "--format=", "meals") == "meals.py"


def test_a_task_that_still_changes_another_file_after_its_tries_is_refused_with_nothing_committed(tmp_path, repo):
    workers = Workers(tmp_path, meals=[[STARTED, writes("meals.py"), writes("FORMAT.md", "cost\n"), COMPLETED]])
    results = run(tmp_path, repo, [Task("meals", "Add meals.py.", ("meals.py",))], workers, tries=3)
    assert (results["meals"].status, results["meals"].turns, results["meals"].refused,
            results["meals"].commit) == ("refused", 3, ("FORMAT.md",), None)
    assert git(repo, "rev-parse", "meals") == git(repo, "rev-parse", "main")
    assert (tmp_path / "worktrees" / "meals" / "meals.py").exists()  # left for a person to look at


def test_a_change_the_harness_committed_itself_is_still_held_against_its_task(tmp_path, repo):
    class Commits(Codex):
        name = "commits"

        def argv(self, resume=None):
            commit = "echo cost > FORMAT.md && git add --all && git commit --quiet -m mine"
            return ["sh", "-c", f"{commit} && echo '{json.dumps(COMPLETED)}'"]

    results = run(tmp_path, repo, [Task("meals", "Add meals.py.", ("meals.py",))],
                  lambda task, directory: Worker(Commits(), directory, tmp_path / "meals.jsonl"), tries=1)
    assert (results["meals"].status, results["meals"].refused) == ("refused", ("FORMAT.md",))


def test_a_task_whose_turn_does_not_complete_fails_and_the_others_go_on(tmp_path, repo):
    workers = Workers(tmp_path, travel=[[STARTED, writes("travel.py"), {"exit": 0}]],
                      meals=[[STARTED, writes("meals.py"), COMPLETED]])
    results = run(tmp_path, repo, [Task("travel", "Add travel.py.", ("travel.py",)),
                                   Task("meals", "Add meals.py.", ("meals.py",))], workers)
    assert results["travel"].status == "failed" and results["travel"].commit is None
    assert results["travel"].error == "turn 1 is exited: scripted exited with code 0 and no final event"
    assert results["meals"].status == "done"


def test_a_task_waits_for_the_tasks_it_is_after_and_starts_from_their_branches(tmp_path, repo):
    workers = Workers(tmp_path, export=[[STARTED, writes("export.py"), COMPLETED]],
                      travel=[[STARTED, writes("travel.py"), COMPLETED]],
                      meals=[[STARTED, writes("meals.py"), COMPLETED]])
    heard = []
    results = run(tmp_path, repo, [Task("export", "Add export.py.", ("export.py",), ("travel", "meals")),
                                   Task("travel", "Add travel.py.", ("travel.py",)),
                                   Task("meals", "Add meals.py.", ("meals.py",))], workers, cap=3,
                  on_change=lambda result: heard.append((result.task, result.status)))
    assert list(results) == ["export", "travel", "meals"] and results["export"].status == "done"
    assert heard.index(("export", "running")) > max(heard.index(("travel", "done")), heard.index(("meals", "done")))
    export = tmp_path / "worktrees" / "export"
    assert sorted(path.name for path in export.glob("*.py")) == ["export.py", "meals.py", "report.py", "travel.py"]
    # Its own commit holds its own file alone: what the others wrote is not held against it.
    assert git(repo, "show", "--name-only", "--format=", "export") == "export.py"


def test_a_task_after_one_that_did_not_get_done_never_starts(tmp_path, repo):
    workers = Workers(tmp_path, travel=[[STARTED, {"exit": 1}]], export=[[STARTED, COMPLETED]])
    heard = []
    results = run(tmp_path, repo, [Task("travel", "Add travel.py.", ("travel.py",)),
                                   Task("export", "Add export.py.", ("export.py",), ("travel",))], workers,
                  on_change=heard.append)
    assert (results["export"].status, results["export"].error) == ("waiting", "after travel, not done")
    assert heard[-1] == results["export"] and heard[-1].directory is None
    assert "export" not in workers.made and not (tmp_path / "worktrees" / "export").exists()


def test_tasks_whose_branches_conflict_fail_the_task_after_them_before_its_worker_runs(tmp_path, repo):
    workers = Workers(tmp_path, a=[[STARTED, writes("report.py", "ROWS = [1]\n"), COMPLETED]],
                      b=[[STARTED, writes("report.py", "ROWS = [2]\n"), COMPLETED]], c=[[STARTED, COMPLETED]])
    results = run(tmp_path, repo, [Task("a", "One row.", ("report.py",)), Task("b", "One row.", ("report.py",)),
                                   Task("c", "Count the rows.", (), ("a", "b"))], workers)
    assert results["c"].status == "failed" and results["c"].error.startswith("git merge:")
    assert "c" not in workers.made and not (tmp_path / "worktrees" / "c").exists()
    assert "c" not in git(repo, "branch", "--format=%(refname:short)").splitlines()  # so that it can start again


def test_no_more_harnesses_run_at_once_than_the_cap(tmp_path, repo):
    names = ["a", "b", "c", "d", "e"]
    workers = Workers(tmp_path, **{name: [[STARTED, {"wait": 0.2}, writes(f"{name}.py"), COMPLETED]]
                                   for name in names})
    told, most = set(), []

    def count(result):  # a task is told as running only once it has a slot under the cap
        (told.add if result.status == "running" else told.discard)(result.task)
        most.append(len(told))

    results = run(tmp_path, repo, [Task(name, "Add a file.", (f"{name}.py",)) for name in names], workers, cap=2,
                  on_change=count)
    assert workers.most == 2 and max(most) == 2 and {result.status for result in results.values()} == {"done"}


def test_run_again_on_the_same_record_a_done_task_is_not_run_and_a_started_one_goes_on(tmp_path, repo):
    tasks = [Task("travel", "Add travel.py.", ("travel.py",)), Task("meals", "Add meals.py.", ("meals.py",))]
    first = run(tmp_path, repo, tasks, Workers(tmp_path, travel=[[STARTED, writes("travel.py"), COMPLETED]],
                                               meals=[[STARTED, {"exit": 1}]]))
    assert [result.status for result in first.values()] == ["done", "failed"]
    with open(tmp_path / "record.jsonl", "a", encoding="utf-8") as record:
        record.write('{"task": "meals", "status": "do')  # a line a crash cut
    (repo / "later.py").write_text("", encoding="utf-8")  # main moves on between the two runs
    git(repo, "add", "--all")
    git(repo, "commit", "--quiet", "-m", "later")
    workers = Workers(tmp_path, meals=[[STARTED, {"exit": 1}], [STARTED, writes("meals.py"), COMPLETED]])
    again = run(tmp_path, repo, tasks, workers)
    assert list(workers.made) == ["meals"] and again["travel"] == Result(
        "travel", "done", tmp_path / "worktrees" / "travel", commit=first["travel"].commit)
    assert again["meals"].status == "done" and len(workers.made["meals"].turns()) == 2  # in its session, as before
    assert not (tmp_path / "worktrees" / "meals" / "later.py").exists()  # and from the commit it started from
    third = run(tmp_path, repo, tasks, Workers(tmp_path))  # its end is read back, though it follows the cut line
    assert [result.status for result in third.values()] == ["done", "done"]


def test_an_error_from_on_change_interrupts_the_turns_that_run_and_is_raised(tmp_path, repo):
    workers = Workers(tmp_path, a=[[STARTED, {"wait": 30}, COMPLETED]], b=[[STARTED, {"wait": 30}, COMPLETED]])

    def fail_at_the_second(result):
        if result.task == "b":
            raise RuntimeError("stop here")

    with pytest.raises(RuntimeError, match="stop here"):
        run(tmp_path, repo, [Task("a", "Wait."), Task("b", "Wait.")], workers, on_change=fail_at_the_second)
    assert [worker.turns()[-1].status for worker in workers.made.values()] == ["interrupted", "interrupted"]


def test_a_worker_that_cannot_send_fails_its_task_alone(tmp_path, repo):
    workers = Workers(tmp_path, a=[[STARTED, COMPLETED]], b=[[STARTED, writes("b.py"), COMPLETED]])
    (tmp_path / "a.jsonl").write_text('{"turn": 1, "record": "launch", "resume": null}\n', encoding="utf-8")
    results = run(tmp_path, repo, [Task("a", "Go."), Task("b", "Add b.py.", ("b.py",))], workers)
    assert results["a"].status == "failed" and "never recorded its end" in results["a"].error
    assert results["b"].status == "done"


@pytest.mark.parametrize("options", [{"cap": 0}, {"tries": 0}])
def test_a_cap_or_a_number_of_tries_below_one_is_refused(tmp_path, repo, options):
    with pytest.raises(ValueError, match="at least 1"):
        run(tmp_path, repo, [Task("a", "Go.")], Workers(tmp_path), **options)


@pytest.mark.parametrize("send", [os.killpg, os.kill], ids=["as Ctrl+C does, to git too", "to Python alone"])
def test_a_stop_while_git_writes_the_files_of_a_worktree_leaves_nothing_in_the_next_calls_way(tmp_path, repo, send):
    head, directory, writing = git(repo, "rev-parse", "HEAD"), tmp_path / "travel", tmp_path / "writing"
    git(repo, "config", "filter.slow.smudge", f"touch '{writing}'; sleep 60; cat")
    (repo / ".git" / "info" / "attributes").write_text("report.py filter=slow\n", encoding="utf-8")
    code = "import sys; from agent.ext.orchestration.tasks import add_worktree; add_worktree(*sys.argv[1:])"
    call = subprocess.Popen([sys.executable, "-c", code, repo, directory, "travel", head], stderr=subprocess.PIPE,
                            text=True, cwd=Path(__file__).parents[1], start_new_session=True)
    try:
        while not writing.exists():
            assert call.poll() is None, call.stderr.read()
            time.sleep(0.01)
        assert (directory / "FORMAT.md").exists()  # git is half way: report.py is next
        send(call.pid, signal.SIGINT)
        assert "KeyboardInterrupt" in call.communicate(timeout=60)[1]
    finally:
        with contextlib.suppress(ProcessLookupError):
            os.killpg(call.pid, signal.SIGKILL)  # what git started, when it was not told to stop
    (repo / ".git" / "info" / "attributes").unlink()

    assert not directory.exists() and git(repo, "branch", "--list", "travel") == ""
    assert add_worktree(repo, directory, "travel", head) == head and (directory / "report.py").exists()


def test_a_worktree_or_a_branch_that_was_there_is_refused_and_left_as_it_is(tmp_path, repo):
    head, mine, other = git(repo, "rev-parse", "HEAD"), tmp_path / "mine", tmp_path / "other"
    add_worktree(repo, mine, "travel", head)
    git(mine, "branch", "-m", "travel", "draft")  # a person goes on in a task's worktree, on a branch of their own
    (mine / "notes.txt").write_text("not committed\n", encoding="utf-8")
    with pytest.raises(OSError, match="mine' already exists"):
        add_worktree(repo, mine, "travel", head)
    assert (mine / "notes.txt").exists() and git(repo, "branch", "--list", "travel") == ""  # nor a branch for nothing
    with pytest.raises(OSError, match="a branch named 'draft' already exists"):
        add_worktree(repo, other, "draft", head)
    assert git(repo, "rev-parse", "refs/heads/draft") == head and not other.exists()


def test_add_worktree_refuses_a_branch_that_exists_and_outside_a_repository(tmp_path, repo):
    head = git(repo, "rev-parse", "HEAD")
    assert add_worktree(repo, tmp_path / "one", "travel", head) == head
    with pytest.raises(OSError, match="git worktree"):
        add_worktree(repo, tmp_path / "two", "travel", head)
    with pytest.raises(OSError, match="git rev-parse"):
        run_tasks([Task("a", "Go.")], tmp_path, tmp_path / "worktrees", Workers(tmp_path), tmp_path / "r.jsonl")


def test_an_error_with_no_message_still_fails_its_task(tmp_path, repo):
    class Silent(Worker):
        def send(self, prompt, **options):
            raise NotImplementedError

    results = run(tmp_path, repo, [Task("a", "Go."), Task("b", "Go.", (), ("a",))],
                  lambda task, directory: Silent(Codex(), directory, tmp_path / f"{task.name}.jsonl"))
    assert (results["a"].status, results["a"].error, results["a"].commit) == ("failed", "NotImplementedError", None)
    assert results["b"].status == "waiting"


def test_a_worker_sent_back_can_undo_with_git_because_the_look_staged_nothing(tmp_path, repo):
    workers = Workers(tmp_path, meals=[
        [STARTED, writes("meals.py"), writes("FORMAT.md", "cost\n"), writes("notes/new.md"), COMPLETED],
        [STARTED, {"run": ["git", "checkout", "--", "FORMAT.md"]}, {"run": ["git", "clean", "-fdq", "notes"]},
         COMPLETED]])
    results = run(tmp_path, repo, [Task("meals", "Add meals.py.", ("meals.py",))], workers)
    assert (results["meals"].status, results["meals"].turns) == ("done", 2)
    assert "FORMAT.md, notes/new.md" in workers.prompts("meals")[1]
    assert git(repo, "show", "--name-only", "--format=", "meals") == "meals.py"


def test_a_tag_with_a_tasks_name_is_not_taken_for_its_branch(tmp_path, repo):
    workers = Workers(tmp_path, travel=[[STARTED, writes("travel.py"), COMPLETED]],
                      export=[[STARTED, writes("export.py"), COMPLETED]])

    def tag(result):  # once the branch travel is there, a tag of its name on the commit main has
        if (result.task, result.status) == ("travel", "running"):
            git(repo, "tag", "travel", "main")

    results = run(tmp_path, repo, [Task("travel", "Add travel.py.", ("travel.py",)),
                                   Task("export", "Add export.py.", ("export.py",), ("travel",))], workers,
                  on_change=tag)
    assert [result.status for result in results.values()] == ["done", "done"]
    assert (tmp_path / "worktrees" / "export" / "travel.py").exists()  # the branch was merged, not the tag


def test_a_worktree_its_harness_moved_to_another_branch_fails_the_task(tmp_path, repo):
    workers = Workers(tmp_path, travel=[[STARTED, {"run": ["git", "checkout", "--quiet", "-b", "mine"]},
                                         writes("travel.py"), COMPLETED]], export=[[STARTED, COMPLETED]])
    results = run(tmp_path, repo, [Task("travel", "Add travel.py.", ("travel.py",)),
                                   Task("export", "Add export.py.", ("export.py",), ("travel",))], workers)
    assert results["travel"].status == "failed" and results["travel"].commit is None
    assert results["travel"].error == "the worktree is on mine, not on the branch travel"
    assert results["export"].status == "waiting"


def test_a_relative_root_is_read_from_the_directory_of_the_call_not_from_the_repository(tmp_path, repo, monkeypatch):
    monkeypatch.chdir(tmp_path)
    workers = Workers(tmp_path, a=[[STARTED, writes("tests/a.py"), COMPLETED]])
    results = run_tasks([Task("a", "Add a test.", ("tests/*",))], repo, "worktrees", workers, "record.jsonl")
    assert results["a"].status == "done" and results["a"].directory == tmp_path.resolve() / "worktrees" / "a"
    assert (tmp_path / "worktrees" / "a" / "tests" / "a.py").exists() and not (repo / "worktrees").exists()


def test_a_start_stopped_during_a_merge_leaves_no_branch_so_the_next_run_starts_the_task(tmp_path, repo, monkeypatch):
    tasks = [Task("travel", "Add travel.py.", ("travel.py",)), Task("export", "Add export.py.", ("export.py",),
                                                                    ("travel",))]
    turns = dict(travel=[[STARTED, writes("travel.py"), COMPLETED]], export=[[STARTED, writes("export.py"), COMPLETED]])

    def stopped_at_the_merge(directory, *arguments):
        if arguments[0] == "merge":
            raise KeyboardInterrupt
        return git(directory, *arguments)

    monkeypatch.setattr(runner, "git", stopped_at_the_merge)
    with pytest.raises(KeyboardInterrupt):
        run(tmp_path, repo, tasks, Workers(tmp_path, **turns))
    monkeypatch.undo()
    assert not (tmp_path / "worktrees" / "export").exists() and git(repo, "branch", "--list", "export") == ""
    again = run(tmp_path, repo, tasks, Workers(tmp_path, **turns))
    assert [result.status for result in again.values()] == ["done", "done"]


def test_a_record_that_cannot_be_written_stops_the_call_before_a_worktree_is_made(tmp_path, repo):
    with pytest.raises(OSError):
        run_tasks([Task("a", "Go.")], repo, tmp_path / "worktrees", Workers(tmp_path), tmp_path / "none" / "r.jsonl")
    assert not (tmp_path / "worktrees").exists() and git(repo, "branch", "--list", "a") == ""


def test_an_error_from_the_function_that_makes_workers_is_raised(tmp_path, repo):
    def none(task, directory):
        raise RuntimeError("no harness installed")

    with pytest.raises(RuntimeError, match="no harness installed"):
        run(tmp_path, repo, [Task("a", "Go.")], none)


def test_a_second_call_on_a_record_is_refused_while_one_runs_and_the_record_is_free_once_it_ends(tmp_path, repo):
    tasks, refused = [Task("a", "Go.", ("a.py",))], []
    workers = Workers(tmp_path, a=[[STARTED, writes("a.py"), COMPLETED]], b=[[STARTED, COMPLETED]])

    def second(result):  # as a second orchestrator on the same record would call
        if result.status == "running":
            with pytest.raises(OSError, match=r"another call of run_tasks\(\) holds the record .*record.jsonl"):
                run(tmp_path, repo, tasks, workers)
            refused.append(result.task)

    assert run(tmp_path, repo, tasks, workers, on_change=second)["a"].status == "done"
    assert refused == ["a"] and len(workers.made["a"].turns()) == 1  # the second call started nothing

    def broken(result):
        raise RuntimeError("the display broke")

    with pytest.raises(RuntimeError, match="the display broke"):  # a call that an error ends lets the record go
        run(tmp_path, repo, [*tasks, Task("b", "Go.")], workers, on_change=broken)
    assert [result.status for result in run(tmp_path, repo, [*tasks, Task("b", "Go.")], workers).values()] == [
        "done", "done"]


def asking(asks, to, question):
    """A scripted step: the harness's model runs the ask program in its shell."""
    return {"run": [*asks.program(), "--to", to, question]}


def test_a_worker_that_asked_is_parked_its_place_goes_to_the_next_task_and_the_answer_wakes_it(tmp_path, repo):
    asks = Asks(tmp_path / "asks.jsonl")
    tasks = [Task("travel", "Add travel.py.", ("travel.py",)), Task("meals", "Add meals.py.", ("meals.py",))]
    workers = Workers(tmp_path, travel=[[STARTED, asking(asks, "kim", "Which currency?"), COMPLETED],
                                        [STARTED, writes("travel.py"), COMPLETED]],
                      meals=[[STARTED, writes("meals.py"), COMPLETED]])
    workers.asks, heard = asks, []
    first = run(tmp_path, repo, tasks, workers, cap=1, asks=asks, on_change=heard.append)
    [ask] = asks.all()
    assert first["travel"] == Result("travel", "asked", tmp_path / "worktrees" / "travel", 1, asks=(ask,))
    assert first["meals"].status == "done" and workers.most == 1  # in the slot the parked task left
    assert [(result.task, result.status) for result in heard] == [
        ("travel", "running"), ("travel", "asked"), ("meals", "running"), ("meals", "done")]
    assert changed(tmp_path / "worktrees" / "travel", git(repo, "rev-parse", "main")) == []

    still = run(tmp_path, repo, tasks, workers, cap=1, asks=asks)  # no answer yet: no turn is sent
    assert (still["travel"].status, still["travel"].turns, still["travel"].asks) == ("asked", 0, (ask,))
    assert len(workers.made["travel"].turns()) == 1

    answer = asks.answer(ask.id, "US dollars.")
    heard.clear()
    last = run(tmp_path, repo, tasks, workers, cap=1, asks=asks, on_change=heard.append)
    assert (last["travel"].status, last["meals"].status) == ("done", "done")
    assert heard[:2] == [Result("travel", "asked", tmp_path / "worktrees" / "travel", asks=(answer,)),
                         Result("travel", "running", tmp_path / "worktrees" / "travel", 1, asks=(answer,))]
    assert workers.prompts("travel")[1] == ("The answer to your question travel-1 (Which currency?), from kim: "
                                            "US dollars.")
    turns = workers.made["travel"].turns()
    assert len(turns) == 2 and len({turn.session_id for turn in turns}) == 1
    assert asks.all()[0].delivered and asks.of("travel") == []


def test_an_answer_given_from_on_change_wakes_the_worker_in_the_same_call_before_a_new_task_starts(tmp_path, repo):
    asks = Asks(tmp_path / "asks.jsonl")
    entry = asks.mcp("travel")
    by_tool = {"mcp": [entry["command"], *entry["args"]], "call": "ask"}
    workers = Workers(tmp_path, travel=[
        [STARTED, {**by_tool, "arguments": {"to": "kim", "question": "Which currency?"}},
         {**by_tool, "arguments": {"to": "kim", "question": "How many decimals?"}}, COMPLETED],
        [STARTED, writes("travel.py"), COMPLETED]], meals=[[STARTED, writes("meals.py"), COMPLETED]])
    workers.asks, order = asks, []

    def answer(result):
        order.append((result.task, result.status))
        for ask in (ask for ask in result.asks if result.status == "asked" and ask.answer is None):
            asks.answer(ask.id, "Dollars." if "currency" in ask.question else "Two.")

    results = run(tmp_path, repo, [Task("travel", "Add travel.py.", ("travel.py",)),
                                   Task("meals", "Add meals.py.", ("meals.py",))], workers, cap=1, asks=asks,
                  on_change=answer)
    assert {result.status for result in results.values()} == {"done"} and results["travel"].turns == 2
    assert order == [("travel", "running"), ("travel", "asked"), ("travel", "running"), ("travel", "done"),
                     ("meals", "running"), ("meals", "done")]
    assert workers.prompts("travel")[1] == (
        "The answer to your question travel-1 (Which currency?), from kim: Dollars.\n\n"
        "The answer to your question travel-2 (How many decimals?), from kim: Two.")
    assert [ask.delivered for ask in asks.all()] == [True, True]


def test_the_paths_of_a_parked_task_are_compared_once_it_ends_a_turn_with_nothing_asked(tmp_path, repo):
    asks = Asks(tmp_path / "asks.jsonl")
    workers = Workers(tmp_path, meals=[
        [STARTED, writes("FORMAT.md", "cost\n"), asking(asks, "kim", "Is a tip a meal?"), COMPLETED],
        [STARTED, writes("meals.py"), COMPLETED],  # the answer's turn leaves FORMAT.md changed
        [STARTED, writes("FORMAT.md", "amount\n"), COMPLETED]])
    workers.asks, heard = asks, []

    def answer(result):
        heard.append((result.status, result.turns, result.refused))
        for ask in (ask for ask in result.asks if result.status == "asked" and ask.answer is None):
            asks.answer(ask.id, "Yes.")

    results = run(tmp_path, repo, [Task("meals", "Add meals.py.", ("meals.py",))], workers, asks=asks, tries=2,
                  on_change=answer)
    assert heard == [("running", 1, ()), ("asked", 1, ()), ("running", 2, ()), ("running", 3, ("FORMAT.md",)),
                     ("done", 3, ())]  # two looks at its paths in three turns: an ask is not a try
    assert results["meals"].status == "done"


def test_an_answer_whose_turn_failed_is_not_delivered(tmp_path, repo):
    asks = Asks(tmp_path / "asks.jsonl")
    workers = Workers(tmp_path, travel=[[STARTED, asking(asks, "kim", "Which currency?"), COMPLETED],
                                        [STARTED, {"exit": 1}]])
    workers.asks = asks
    tasks = [Task("travel", "Add travel.py.", ("travel.py",))]
    assert run(tmp_path, repo, tasks, workers, asks=asks)["travel"].status == "asked"
    asks.answer("travel-1", "US dollars.")
    results = run(tmp_path, repo, tasks, workers, asks=asks)
    assert results["travel"].status == "failed" and "turn 1 is exited" in results["travel"].error
    assert [ask.id for ask in asks.of("travel")] == ["travel-1"] and not asks.all()[0].delivered


def test_a_task_parked_by_an_earlier_call_is_heard_as_asked_and_goes_on_before_a_new_task_starts(tmp_path, repo):
    asks = Asks(tmp_path / "asks.jsonl")
    travel, meals = Task("travel", "Add travel.py.", ("travel.py",)), Task("meals", "Add meals.py.", ("meals.py",))
    workers = Workers(tmp_path, travel=[[STARTED, asking(asks, "kim", "Which currency?"), COMPLETED],
                                        [STARTED, writes("travel.py"), COMPLETED]],
                      meals=[[STARTED, writes("meals.py"), COMPLETED]])
    workers.asks, order = asks, []
    assert run(tmp_path, repo, [travel], workers, asks=asks)["travel"].status == "asked"

    def answer(result):
        order.append((result.task, result.status, result.turns))
        for ask in (ask for ask in result.asks if result.status == "asked" and ask.answer is None):
            asks.answer(ask.id, "US dollars.")

    results = run(tmp_path, repo, [meals, travel], workers, cap=1, asks=asks, on_change=answer)
    assert order == [("travel", "asked", 0), ("travel", "running", 1), ("travel", "done", 1),
                     ("meals", "running", 1), ("meals", "done", 1)]
    assert {result.status for result in results.values()} == {"done"}


def test_a_task_with_two_asks_stays_parked_until_both_have_answers(tmp_path, repo):
    asks = Asks(tmp_path / "asks.jsonl")
    workers = Workers(tmp_path, travel=[
        [STARTED, asking(asks, "kim", "Which currency?"), asking(asks, "kim", "How many decimals?"), COMPLETED],
        [STARTED, writes("travel.py"), COMPLETED]])
    workers.asks, tasks = asks, [Task("travel", "Add travel.py.", ("travel.py",))]
    assert run(tmp_path, repo, tasks, workers, asks=asks)["travel"].status == "asked"
    asks.answer("travel-1", "US dollars.")
    half = run(tmp_path, repo, tasks, workers, asks=asks)
    assert (half["travel"].status, half["travel"].turns) == ("asked", 0)
    assert [ask.answer for ask in half["travel"].asks] == ["US dollars.", None]
    assert len(workers.made["travel"].turns()) == 1  # no turn was sent with half of the answers
    asks.answer("travel-2", "Two.")
    assert run(tmp_path, repo, tasks, workers, asks=asks)["travel"].status == "done"


def test_a_parked_task_whose_answer_is_there_waits_for_a_place_under_the_cap(tmp_path, repo):
    asks = Asks(tmp_path / "asks.jsonl")
    workers = Workers(tmp_path, travel=[[STARTED, asking(asks, "kim", "Which currency?"), COMPLETED],
                                        [STARTED, writes("travel.py"), COMPLETED]],
                      meals=[[STARTED, {"wait": 0.5}, writes("meals.py"), COMPLETED]])
    workers.asks, order = asks, []

    def answer(result):
        order.append((result.task, result.status))
        if order[-1] == ("meals", "running"):  # the one slot is taken when the answer is written
            asks.answer("travel-1", "US dollars.")

    results = run(tmp_path, repo, [Task("travel", "Add travel.py.", ("travel.py",)),
                                   Task("meals", "Add meals.py.", ("meals.py",))], workers, cap=1, asks=asks,
                  on_change=answer)
    assert order == [("travel", "running"), ("travel", "asked"), ("meals", "running"), ("meals", "done"),
                     ("travel", "running"), ("travel", "done")]
    assert {result.status for result in results.values()} == {"done"} and workers.most == 1


def test_an_answer_written_from_another_thread_wakes_its_task_while_another_turn_runs(tmp_path, repo):
    asks, go = Asks(tmp_path / "asks.jsonl"), tmp_path / "home" / "go"
    workers = Workers(tmp_path, travel=[[STARTED, asking(asks, "kim", "Which currency?"), COMPLETED],
                                        [STARTED, writes("travel.py"), COMPLETED]],
                      meals=[[STARTED, {"until": "go"}, writes("meals.py"), COMPLETED]])
    workers.asks, order, timers, times = asks, [], [], []

    def heard(result):
        order.append((result.task, result.status))
        if order[-2:] == [("travel", "asked"), ("travel", "running")]:
            times.append(time.monotonic())
        if order[-1] == ("travel", "asked"):  # answered later, as by a person at another window
            timers.append(threading.Timer(0.3, lambda: (asks.answer("travel-1", "US dollars."),
                                                        times.append(time.monotonic()))))
            timers.append(threading.Timer(15, go.touch))  # a call that waits for meals fails here, and soon
            for timer in timers:
                timer.start()
        if order[-1] == ("travel", "done"):
            go.touch()  # the turn of meals ends only now

    try:
        results = run(tmp_path, repo, [Task("travel", "Add travel.py.", ("travel.py",)),
                                       Task("meals", "Add meals.py.", ("meals.py",))], workers, cap=2, asks=asks,
                      on_change=heard)
    finally:
        for timer in timers:
            timer.cancel()
    assert order.index(("travel", "done")) < order.index(("meals", "done"))
    assert times[1] - times[0] < 2  # found at the next look at the file, a tenth of a second apart
    assert {result.status for result in results.values()} == {"done"}


def test_a_turn_that_asked_again_is_sent_that_answer_next_though_it_was_written_before_the_turn_ended(tmp_path, repo):
    asks = Asks(tmp_path / "asks.jsonl")
    workers = Workers(tmp_path, travel=[
        [STARTED, asking(asks, "kim", "Which currency?"), COMPLETED],
        [STARTED, asking(asks, "kim", "How many decimals?"), {"until": "go"}, COMPLETED],
        [STARTED, writes("travel.py"), COMPLETED]])
    workers.asks, threads = asks, []

    def second():  # answered while the turn that asked it still runs
        deadline = time.monotonic() + 20
        while len(asks.all()) < 2 and time.monotonic() < deadline:
            time.sleep(0.01)
        asks.answer("travel-2", "Two.")
        (tmp_path / "home" / "go").touch()

    def answer(result):
        for ask in result.asks if result.status == "asked" else ():
            if ask.answer is None:
                asks.answer(ask.id, "US dollars.")
        if (result.status, result.turns) == ("running", 2):
            threads.append(threading.Thread(target=second))
            threads[0].start()

    results = run(tmp_path, repo, [Task("travel", "Add travel.py.", ("travel.py",))], workers, asks=asks,
                  on_change=answer)
    threads[0].join()
    assert (results["travel"].status, results["travel"].turns) == ("done", 3)
    assert workers.prompts("travel")[1:] == [
        "The answer to your question travel-1 (Which currency?), from kim: US dollars.",
        "The answer to your question travel-2 (How many decimals?), from kim: Two."]
    assert [ask.delivered for ask in asks.all()] == [True, True]


def test_asks_that_hold_a_question_of_a_task_the_record_has_not_started_are_refused(tmp_path, repo):
    asks = Asks(tmp_path / "asks.jsonl")
    asks.ask("travel", "kim", "Which currency?")  # left by a run on another record
    with pytest.raises(ValueError, match="under the name of travel, which the record has not started"):
        run(tmp_path, repo, [Task("travel", "Add travel.py.", ("travel.py",))],
            Workers(tmp_path, travel=[[STARTED, COMPLETED]]), asks=asks)
    assert not (tmp_path / "worktrees" / "travel").exists()


def test_a_question_written_after_the_look_at_a_parked_task_is_for_the_turn_after(tmp_path, repo):
    class Late(Asks):
        """The worker asks once more just after the orchestrator read its first question as answered."""

        def of(self, worker):
            held = super().of(worker)
            if held and all(ask.answer is not None for ask in held) and len(self.all()) == 1:
                self.ask(worker, "kim", "How many decimals?")
            return held

    asks = Late(tmp_path / "asks.jsonl")
    workers = Workers(tmp_path, travel=[[STARTED, asking(asks, "kim", "Which currency?"), COMPLETED],
                                        [STARTED, COMPLETED]])
    workers.asks = asks

    def answer(result):
        for ask in result.asks:
            if result.status == "asked" and ask.answer is None and "currency" in ask.question:
                asks.answer(ask.id, "US dollars.")

    result = run(tmp_path, repo, [Task("travel", "Add travel.py.", ("travel.py",))], workers, asks=asks,
                 on_change=answer)["travel"]
    woken = workers.prompts("travel")[1]
    assert "US dollars." in woken and "How many decimals?" not in woken  # one read: what it saw is what it sends
    assert result.status == "asked" and [ask.question for ask in result.asks] == ["How many decimals?"]


def test_a_question_to_a_done_task_is_a_turn_in_its_workers_session_and_its_answer_wakes_the_asker(tmp_path, repo):
    asks, directory = Asks(tmp_path / "asks.jsonl"), tmp_path / "worktrees"
    tasks = [Task("travel", "Add travel.py.", ("travel.py",)),
             Task("report", "Print the total.", ("report.py",), ("travel",))]
    workers = Workers(tmp_path, travel=[[STARTED, writes("travel.py"), COMPLETED],
                                        [STARTED, says("Dollars, two decimals."), COMPLETED]],
                      report=[[STARTED, asking(asks, "travel", "Dollars or cents?"), COMPLETED],
                              [STARTED, writes("report.py"), COMPLETED]])
    workers.asks, heard = asks, []
    done = run(tmp_path, repo, tasks, workers, cap=1, asks=asks, on_change=heard.append)
    [ask] = asks.all()
    assert (ask.to, ask.answer, ask.delivered) == ("travel", "Dollars, two decimals.", True)
    assert [(result.task, result.status) for result in heard] == [
        ("travel", "running"), ("travel", "done"), ("report", "running"), ("report", "asked"),
        ("travel", "answering"), ("travel", "done"), ("report", "running"), ("report", "done")]
    open = Ask("report-1", "report", "travel", "Dollars or cents?")
    assert heard[4] == Result("travel", "answering", directory / "travel", asks=(open,))
    assert heard[5] == Result("travel", "done", directory / "travel", 1, commit=done["travel"].commit,
                              asks=(replace(open, answer="Dollars, two decimals."),))
    assert done["travel"] == heard[1] and done["report"].status == "done" and workers.most == 1
    assert workers.prompts("travel")[1] == ("The worker report asks you: Dollars or cents?\n\n"
                                            "Answer in your reply. Change no file.")
    turns = workers.made["travel"].turns()
    assert len(turns) == 2 and len({turn.session_id for turn in turns}) == 1
    assert workers.prompts("report")[1] == ("The answer to your question report-1 (Dollars or cents?), from "
                                            "travel: Dollars, two decimals.")


def test_a_question_to_a_task_that_is_not_done_waits_and_one_to_no_task_is_the_hosts(tmp_path, repo):
    asks = Asks(tmp_path / "asks.jsonl")
    tasks = [Task("travel", "Add travel.py.", ("travel.py",)), Task("meals", "Add meals.py.", ("meals.py",)),
             Task("report", "Print the total.", ("report.py",), ("travel",))]
    workers = Workers(tmp_path, travel=[[STARTED, asking(asks, "report", "Which columns?"), COMPLETED]],
                      meals=[[STARTED, asking(asks, "travel", "Dollars or cents?"), COMPLETED]])
    workers.asks, heard = asks, []
    ended = run(tmp_path, repo, tasks, workers, asks=asks, on_change=heard.append)
    assert [ended[name].status for name in ("travel", "meals", "report")] == ["asked", "asked", "waiting"]
    assert all(ask.answer is None for ask in asks.all()) and "answering" not in [result.status for result in heard]
    assert len(workers.made["travel"].turns()) == 1  # parked, and sent no question


def test_a_turn_that_leaves_no_answer_is_heard_and_the_question_is_sent_again_only_by_a_later_call(tmp_path, repo):
    asks = Asks(tmp_path / "asks.jsonl")
    tasks = [Task("travel", "Add travel.py.", ("travel.py",)),
             Task("report", "Print the total.", ("report.py",), ("travel",))]
    workers = Workers(tmp_path, travel=[[STARTED, writes("travel.py"), COMPLETED], [STARTED, COMPLETED],
                                        [STARTED, {"exit": 3}], [STARTED, says("Dollars."), COMPLETED]],
                      report=[[STARTED, asking(asks, "travel", "Dollars or cents?"), COMPLETED],
                              [STARTED, writes("report.py"), COMPLETED]])
    workers.asks = asks
    for why in ("its turn said nothing", "its turn is exited: "):
        heard = []
        ended = run(tmp_path, repo, tasks, workers, asks=asks, on_change=heard.append)
        assert (ended["travel"].status, ended["travel"].error, ended["report"].status) == ("done", None, "asked")
        told = [result for result in heard if result.task == "travel"]
        assert [result.status for result in told][-2:] == ["answering", "done"]  # one turn, not one after another
        assert told[-1].error.startswith(f"no answer to report-1 from its turn: {why}")
        assert told[-1].asks == (Ask("report-1", "report", "travel", "Dollars or cents?"),)
    last = run(tmp_path, repo, tasks, workers, asks=asks)
    assert last["report"].status == "done" and asks.all()[0].answer == "Dollars."
    assert len(workers.made["travel"].turns()) == 4


def test_an_answer_the_host_gave_first_stands_and_the_workers_is_dropped(tmp_path, repo):
    asks = Asks(tmp_path / "asks.jsonl")
    tasks = [Task("travel", "Add travel.py.", ("travel.py",)),
             Task("report", "Print the total.", ("report.py",), ("travel",))]
    workers = Workers(tmp_path, travel=[[STARTED, writes("travel.py"), COMPLETED],
                                        [STARTED, says("Cents."), COMPLETED]],
                      report=[[STARTED, asking(asks, "travel", "Dollars or cents?"), COMPLETED],
                              [STARTED, writes("report.py"), COMPLETED]])
    workers.asks, heard = asks, []

    def host(result):
        heard.append(result)
        if result.status == "answering":
            asks.answer(result.asks[0].id, "Dollars, says Kim.")

    assert run(tmp_path, repo, tasks, workers, asks=asks, on_change=host)["report"].status == "done"
    told = next(result for result in heard if result.task == "travel" and result.asks and result.status == "done")
    assert told.error == "no answer to report-1 from its turn: report-1 is answered already"
    assert told.asks[0].answer == "Dollars, says Kim." == asks.all()[0].answer
    assert workers.prompts("report")[1].endswith("from travel: Dollars, says Kim.")


def test_a_question_for_a_worker_is_not_sent_while_every_place_is_taken(tmp_path, repo):
    asks = Asks(tmp_path / "asks.jsonl")
    tasks = [Task("travel", "Add travel.py.", ("travel.py",)),
             Task("report", "Print the total.", ("report.py",), ("travel",)),
             Task("export", "Export it.", ("export.py",), ("travel",))]
    workers = Workers(tmp_path, travel=[[STARTED, writes("travel.py"), COMPLETED],
                                        [STARTED, says("Dollars."), COMPLETED]],
                      report=[[STARTED, asking(asks, "kim", "Which columns?"), COMPLETED],
                              [STARTED, {"wait": 0.3}, writes("report.py"), COMPLETED]],
                      export=[[STARTED, asking(asks, "travel", "Dollars or cents?"), COMPLETED],
                              [STARTED, writes("export.py"), COMPLETED]])
    workers.asks, heard = asks, []

    def host(result):  # Kim answers when the second task is parked: the first is woken into the one slot
        heard.append((result.task, result.status))
        if (result.task, result.status) == ("export", "asked"):
            asks.answer("report-1", "All of them.")

    ended = run(tmp_path, repo, tasks, workers, cap=1, asks=asks, on_change=host)
    assert [result.status for result in ended.values()] == ["done", "done", "done"] and workers.most == 1
    assert heard.index(("travel", "answering")) > heard.index(("report", "done"))


def test_a_question_for_a_worker_waits_for_a_place_and_is_no_second_turn_on_that_worker(tmp_path, repo):
    asks = Asks(tmp_path / "asks.jsonl")
    tasks = [Task("travel", "Add travel.py.", ("travel.py",)),
             Task("report", "Print the total.", ("report.py",), ("travel",)),
             Task("export", "Export it.", ("export.py",), ("travel",))]
    asked = [[STARTED, asking(asks, "travel", "Dollars or cents?"), COMPLETED]]
    workers = Workers(tmp_path, travel=[[STARTED, writes("travel.py"), COMPLETED],
                                        [STARTED, {"wait": 0.3}, says("Dollars."), COMPLETED]],
                      report=[*asked, [STARTED, writes("report.py"), COMPLETED]],
                      export=[*asked, [STARTED, writes("export.py"), COMPLETED]])
    workers.asks, heard = asks, []
    ended = run(tmp_path, repo, tasks, workers, cap=2, asks=asks, on_change=heard.append)
    assert [result.status for result in ended.values()] == ["done", "done", "done"]
    assert [ask.answer for ask in asks.all()] == ["Dollars.", "Dollars."]
    order = [result.status for result in heard if result.task == "travel"]
    assert order == ["running", "done", "answering", "done", "answering", "done"]  # one question at a time
    assert len(workers.made["travel"].turns()) == 3 and workers.most <= 2


def test_the_asked_result_of_a_later_call_holds_the_ask_that_was_answered_between_the_calls(tmp_path, repo):
    asks, heard = Asks(tmp_path / "asks.jsonl"), []
    workers = Workers(tmp_path, travel=[[STARTED, asking(asks, "kim", "Which currency?"), COMPLETED],
                                        [STARTED, writes("travel.py"), COMPLETED]])
    workers.asks, tasks = asks, [Task("travel", "Add travel.py.", ("travel.py",))]
    assert run(tmp_path, repo, tasks, workers, asks=asks)["travel"].status == "asked"
    asks.answer("travel-1", "US dollars.")

    def hear(result):
        heard.extend((result.status, ask.answer) for ask in result.asks)

    assert run(tmp_path, repo, tasks, workers, asks=asks, on_change=hear)["travel"].status == "done"
    assert heard == [("asked", "US dollars."), ("running", "US dollars.")]
