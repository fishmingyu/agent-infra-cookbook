"""Tasks for several workers on one repository: worktrees, the files a task may write, the cap, and the record."""

import json
import os
import shutil
import threading

import pytest

from agent.errors import ConfigError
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
        self.tmp_path, self.made = tmp_path, {}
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
                                       self.tmp_path / f"{name}.jsonl")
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
    results = run(tmp_path, repo, [Task("travel", "Add travel.py.", ("travel.py",)),
                                   Task("export", "Add export.py.", ("export.py",), ("travel",))], workers)
    assert (results["export"].status, results["export"].error) == ("waiting", "after travel, not done")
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

    def count(result):  # a task is told as running only once it has a place under the cap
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


def test_add_worktree_refuses_a_branch_that_exists_and_outside_a_repository(tmp_path, repo):
    head = git(repo, "rev-parse", "HEAD")
    assert add_worktree(repo, tmp_path / "one", "travel", head) == head
    with pytest.raises(OSError, match="git worktree"):
        add_worktree(repo, tmp_path / "two", "travel", head)
    with pytest.raises(OSError, match="git rev-parse"):
        run_tasks([Task("a", "Go.")], tmp_path, tmp_path / "worktrees", Workers(tmp_path), tmp_path / "r.jsonl")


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
