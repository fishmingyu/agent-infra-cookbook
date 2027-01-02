"""The merge queue: review, merge and check for one candidate at a time, a problem sent back to its owner, a cap on
tries, and git as the record of what is merged."""

import json
import os
import shutil

import pytest

from agent.ext.orchestration import tasks as runner
from agent.ext.orchestration.harness import Scripted, Worker
from agent.ext.orchestration.integrate import Candidate, integrate
from agent.ext.orchestration.tasks import Task, git, run_tasks
from agent.tools.shell.command import run as run_command
from agent.tools.shell.sandbox import Sandbox

pytestmark = pytest.mark.skipif(os.name != "posix" or shutil.which("git") is None,
                                reason="needs process groups and git")

STARTED = {"type": "thread.started", "thread_id": "$session"}
COMPLETED = {"type": "turn.completed", "usage": {"input_tokens": 0, "output_tokens": 0}}
CHECK = "if grep -l BAD *.txt; then exit 1; fi"  # fails, naming the files, while a text file holds BAD


def says(text):
    return {"type": "item.completed", "item": {"type": "agent_message", "text": text}}


def turn(*steps, answer="done"):
    return [STARTED, *steps, says(answer), COMPLETED]


def writes(path, content="good\n"):
    return {"write": path, "content": content}


class Bench:
    """A repository with one commit on main, and a scripted worker for each task: `turns` holds, by task name
    with `_` for `-`, the turns its harness plays. `done()` runs the tasks, so each has its branch."""

    def __init__(self, tmp_path, **turns):
        self.tmp_path, self.repo, self.root = tmp_path, tmp_path / "july", tmp_path / "worktrees"
        self.repo.mkdir()
        git(self.repo, "init", "--quiet", "--initial-branch", "main")
        for name, value in (("user.name", "Kim"), ("user.email", "kim@example.com"), ("commit.gpgsign", "false")):
            git(self.repo, "config", name, value)
        (self.repo / "notes.txt").write_text("july\n", encoding="utf-8")
        git(self.repo, "add", "--all")
        git(self.repo, "commit", "--quiet", "-m", "the July report")
        for name, played in turns.items():
            (tmp_path / f"{name}.json").write_text(json.dumps({"turns": played}), encoding="utf-8")
        self.reviews = []  # the tasks reviewed, in order

    def worker(self, task, directory):
        name = task.name.replace("-", "_")
        return Worker(Scripted(self.tmp_path / f"{name}.json", self.tmp_path / "home"), directory,
                      self.tmp_path / f"{name}.jsonl")

    def reviewer(self, *answers):
        """A review factory whose harness gives `answers` in turn, the last one for every review after."""
        def review(task, directory):
            answer = answers[min(len(self.reviews), len(answers) - 1)]
            self.reviews.append(task.name)
            steps = answer if isinstance(answer, list) else turn(answer=answer)
            script = self.tmp_path / f"review-{len(self.reviews)}.json"
            script.write_text(json.dumps({"turns": [steps]}), encoding="utf-8")
            return Worker(Scripted(script, self.tmp_path / "home"), directory, self.tmp_path / "review.jsonl")
        return review

    def done(self, *tasks):
        results = run_tasks(list(tasks), self.repo, self.root, self.worker, self.tmp_path / "record.jsonl")
        assert [result.status for result in results.values()] == ["done"] * len(tasks)
        return list(tasks)

    def integrate(self, tasks, **options):
        self.heard = []
        options.setdefault("on_change", self.heard.append)
        return integrate(tasks, self.repo, self.root, self.worker, options.pop("check", CHECK), **options)

    def prompts(self, name):
        """The prompts a log holds, in order: a task's worker's, or `review` for the reviewers'."""
        lines = (self.tmp_path / f"{name}.jsonl").read_text(encoding="utf-8").splitlines()
        return [record["prompt"] for record in map(json.loads, lines) if record["record"] == "launch"]

    def on_queue(self, into="queue"):
        return sorted(git(self.repo, "ls-tree", "--name-only", into).split("\n"))


A, B, C = Task("a", "Write a.txt.", ("a.txt",)), Task("b", "Write b.txt.", ("b.txt",)), Task("c", "Write c.txt.",
                                                                                            ("c.txt",))


def test_each_branch_is_merged_into_the_queue_in_order_and_the_checkout_is_left_alone(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))], b=[turn(writes("b.txt"))])
    results = bench.integrate(bench.done(A, B))

    assert [(name, result.status, result.tries) for name, result in results.items()] == [
        ("a", "merged", 1), ("b", "merged", 1)]
    assert results["b"].commit == git(bench.repo, "rev-parse", "queue")
    assert git(bench.repo, "log", "--format=%s", "--merges", "queue").split("\n") == [
        "Merge branch 'b' into queue", "Merge branch 'a' into queue"]
    assert bench.on_queue() == ["a.txt", "b.txt", "notes.txt"]
    assert sorted(path.name for path in bench.repo.iterdir()) == [".git", "notes.txt"]  # still on main, untouched
    assert [(heard.task, heard.status) for heard in bench.heard] == [
        ("a", "checking"), ("a", "merged"), ("b", "checking"), ("b", "merged")]
    git(bench.repo, "merge", "--ff-only", "queue")  # what is left to the person
    assert (bench.repo / "b.txt").exists()


def test_a_failing_check_goes_to_the_owner_in_its_session_and_the_fix_is_merged(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))],
                  b=[turn(writes("b.txt", "BAD\n")), turn(writes("b.txt"), answer="b.txt is good now")])
    results = bench.integrate(bench.done(A, B))

    assert results["b"] == Candidate("b", "merged", 2, commit=git(bench.repo, "rev-parse", "queue"))
    back = [heard for heard in bench.heard if heard.status == "back"]
    assert back == [Candidate("b", "back", 2, "check", "b.txt")]  # the check's output: the file it names
    first, second = bench.prompts("b")
    assert "With your branch merged into the branch queue" in second and "\n\nb.txt\n\n" in second
    assert CHECK in second
    sessions = [json.loads(line) for line in (tmp_path / "b.jsonl").read_text(encoding="utf-8").splitlines()]
    resumed = [record["resume"] for record in sessions if record["record"] == "launch"]
    assert resumed == [None, bench.worker(B, bench.root / "b").session_id]  # the session that wrote the branch
    assert git(bench.repo, "show", "queue:b.txt") == "good"


def test_a_candidate_is_held_after_its_tries_and_the_queue_goes_on_without_it(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt", "BAD\n"))], b=[turn(writes("b.txt"))])
    results = bench.integrate(bench.done(A, B), tries=3)

    assert results["a"] == Candidate("a", "held", 3, "check", "a.txt")
    assert results["b"].status == "merged"
    assert bench.on_queue() == ["b.txt", "notes.txt"]  # nothing of the held branch
    assert git(bench.repo, "show", "a:a.txt") == "BAD"  # which stays as its owner left it
    assert len(bench.prompts("a")) == 3  # the task, then the check's output twice


def test_a_conflict_goes_to_the_owner_who_merges_the_queue_into_its_branch(tmp_path):
    first = Task("first", "Write tötals.txt.", ("tötals.txt",))  # a name git quotes unless asked not to
    second = Task("second", "Write tötals.txt too.", ("tötals.txt",))
    bench = Bench(tmp_path, first=[turn(writes("tötals.txt", "travel\n"))],
                  second=[turn(writes("tötals.txt", "meals\n")),
                          turn({"run": ["git", "merge", "queue"]}, writes("tötals.txt", "travel\nmeals\n"))])
    results = bench.integrate(bench.done(first, second), review=bench.reviewer("approve"))

    assert [result.status for result in results.values()] == ["merged", "merged"]
    assert [heard for heard in bench.heard if heard.status == "back"] == [
        Candidate("second", "back", 2, "merge", "tötals.txt")]
    assert "These paths conflict: tötals.txt. Merge queue into your branch" in bench.prompts("second")[1]
    assert git(bench.repo, "show", "queue:tötals.txt") == "travel\nmeals"
    # A review reads the branch against what it shares with the queue's branch: the queue's commit, once merged in.
    main = git(bench.repo, "rev-parse", "main")
    assert [prompt.split("`git diff ")[1].split("`")[0] for prompt in bench.prompts("review")] == [
        main, main, results["first"].commit]


def test_an_owner_who_changes_the_check_instead_is_stopped_by_its_writes_in_every_call(tmp_path):
    check = "sh check.sh"
    bench = Bench(tmp_path, a=[turn(writes("a.txt", "BAD\n")),
                               turn(writes("check.sh", "exit 0\n"), answer="the check passes now"),
                               turn(writes("check.sh", CHECK + "\n"), writes("a.txt"), answer="check.sh is as it was")])
    (bench.repo / "check.sh").write_text(CHECK + "\n", encoding="utf-8")
    git(bench.repo, "add", "--all")
    git(bench.repo, "commit", "--quiet", "-m", "the check")
    results = bench.integrate(bench.done(A), check=check)

    assert results["a"] == Candidate("a", "held", 2, "writes", "check.sh")
    assert git(bench.repo, "show", "queue:check.sh") == CHECK
    assert bench.on_queue() == ["check.sh", "notes.txt"]

    # The branch still holds the changed check. A later call holds its paths against `writes` at its first merge.
    again = bench.integrate([A], check=check)

    assert [heard for heard in bench.heard if heard.status == "back"] == [
        Candidate("a", "back", 2, "writes", "check.sh")]
    assert bench.prompts("a")[2] == ("These paths are outside what this task may change: check.sh. "
                                     "Undo your changes to them.")
    assert again["a"].status == "merged" and again["a"].tries == 2
    assert git(bench.repo, "show", "queue:check.sh") == CHECK and git(bench.repo, "show", "queue:a.txt") == "good"


def test_a_branch_that_holds_a_path_that_is_not_its_tasks_is_stopped_at_its_first_merge(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))], b=[turn(writes("b.txt"))])
    tasks = bench.done(A, B)
    (bench.root / "b" / "extra.txt").write_text("more\n", encoding="utf-8")  # committed by hand after the task
    git(bench.root / "b", "add", "--all")
    git(bench.root / "b", "commit", "--quiet", "-m", "extra")
    results = bench.integrate(tasks, tries=1)

    # a.txt is on the queue's branch by now, and is not held against b: only what b's merge changes is.
    assert results["a"].status == "merged"
    assert results["b"] == Candidate("b", "held", 1, "writes", "extra.txt")
    assert bench.on_queue() == ["a.txt", "notes.txt"]


def test_a_file_renamed_onto_a_tasks_path_counts_under_its_old_name_too(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)
    git(bench.root / "a", "mv", "--force", "notes.txt", "a.txt")  # by hand after the task: a.txt is notes.txt now
    git(bench.root / "a", "commit", "--quiet", "-m", "renamed")

    assert bench.integrate(tasks, tries=1)["a"] == Candidate("a", "held", 1, "writes", "notes.txt")


def test_a_worktree_with_changes_that_are_not_committed_fails_its_candidate_before_any_turn(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)
    (bench.root / "a" / "a.txt").write_text("half done\n", encoding="utf-8")
    results = bench.integrate(tasks, review=bench.reviewer("approve"))

    assert results["a"] == Candidate("a", "failed", error="its worktree holds changes that are not committed: a.txt")
    assert bench.reviews == [] and bench.on_queue() == ["notes.txt"]


def test_a_review_runs_in_a_new_session_each_time_and_a_rejection_goes_to_the_owner(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt", "draft\n")), turn(writes("a.txt"))])
    review = bench.reviewer("Reject: a.txt is a draft.", "approve, it reads well")
    results = bench.integrate(bench.done(A), review=review)

    assert results["a"].status == "merged" and results["a"].tries == 2
    assert [(heard.status, heard.found, heard.problem) for heard in bench.heard] == [
        ("reviewing", "", ""), ("back", "review", "Reject: a.txt is a draft."), ("reviewing", "", ""),
        ("checking", "", ""), ("merged", "", "")]
    asked = bench.prompts("review")
    main = git(bench.repo, "rev-parse", "main")
    assert asked[0] == asked[1] and "Its task was:\n\nWrite a.txt." in asked[0] and f"`git diff {main}`" in asked[0]
    launches = [json.loads(line) for line in (tmp_path / "review.jsonl").read_text(encoding="utf-8").splitlines()]
    assert [record["resume"] for record in launches if record["record"] == "launch"] == [None, None]
    assert "does not approve it:\n\nReject: a.txt is a draft." in bench.prompts("a")[1]


def test_the_first_word_decides_whatever_marks_stand_before_it_and_an_answer_with_neither_word_fails(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))], b=[turn(writes("b.txt"))], c=[turn(writes("c.txt"))])
    review = bench.reviewer("**Approve.** It reads well.", "I would approve this after a rename.", "")
    results = bench.integrate(bench.done(A, B, C), review=review)

    assert results["a"].status == "merged"
    assert results["b"] == Candidate("b", "failed", 1, error="the reviewer's answer begins with neither approve nor "
                                     "reject: I would approve this after a rename.")
    assert results["c"].error == "the reviewer's answer begins with neither approve nor reject: empty"
    assert bench.on_queue() == ["a.txt", "notes.txt"]
    assert bench.prompts("b") == ["Write b.txt.\n\nYou may change only these paths: b.txt."]  # no turn was spent on it


def test_a_review_whose_turn_does_not_complete_fails_the_candidate(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    results = bench.integrate(bench.done(A), review=bench.reviewer([STARTED, {"exit": 3}]))

    assert results["a"].status == "failed" and results["a"].tries == 1
    assert results["a"].error.startswith("the review's turn is exited")


def test_a_reviewer_that_changes_a_file_fails_the_candidate(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))], b=[turn(writes("b.txt"))])
    review = bench.reviewer(turn(writes("a.txt", "mine\n"), answer="approve"), "approve")
    results = bench.integrate(bench.done(A, B), review=review)

    assert results["a"] == Candidate("a", "failed", 1, error="the reviewer changed a.txt")
    assert results["b"].status == "merged"


def test_a_commit_the_reviewer_made_is_taken_off_the_branch_and_no_later_call_merges_it(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)
    owners = git(bench.repo, "rev-parse", "a")
    review = bench.reviewer(turn(writes("a.txt", "mine\n"), {"run": ["git", "commit", "--all", "-m", "mine"]},
                                 answer="approve"), "approve")

    assert bench.integrate(tasks, review=review)["a"] == Candidate("a", "failed", 1, error="the reviewer changed a.txt")
    assert git(bench.repo, "rev-parse", "a") == owners
    assert (bench.root / "a" / "a.txt").read_text(encoding="utf-8") == "mine\n"  # kept, for a person to look at

    again = bench.integrate(tasks, review=review)

    assert again["a"].error == "its worktree holds changes that are not committed: a.txt"
    assert bench.reviews == ["a"] and bench.on_queue() == ["notes.txt"]


def test_a_reviewer_that_commits_on_a_branch_of_its_own_fails_the_candidate_in_every_call(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)
    owners = git(bench.repo, "rev-parse", "a")
    review = bench.reviewer(turn({"run": ["git", "checkout", "--quiet", "-b", "tweak"]}, writes("a.txt", "mine\n"),
                                 {"run": ["git", "commit", "--all", "-m", "mine"]}, answer="approve"), "approve")

    first = bench.integrate(tasks, review=review)
    again = bench.integrate(tasks, review=review)

    assert first["a"].error == "the reviewer left the worktree on tweak, not on the branch a"
    assert again["a"] == Candidate("a", "failed", error="its worktree is on tweak, not on the branch a")
    assert git(bench.repo, "rev-parse", "a") == owners and bench.on_queue() == ["notes.txt"]
    assert bench.reviews == ["a"]  # the second call spent no turn on it


def test_ctrl_c_in_a_review_is_raised_and_a_commit_the_reviewer_made_by_then_is_off_the_branch(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)
    owners = git(bench.repo, "rev-parse", "a")
    scripted = bench.reviewer(turn(writes("a.txt", "mine\n"), {"run": ["git", "commit", "--all", "-m", "mine"]},
                                   answer="approve"))

    class Stopped:
        """A reviewer whose turn Ctrl+C ends once its harness has committed."""

        def __init__(self, task, directory):
            self.worker = scripted(task, directory)

        def send(self, prompt, **options):
            self.worker.send(prompt, **options)
            raise KeyboardInterrupt

    with pytest.raises(KeyboardInterrupt):
        bench.integrate(tasks, review=Stopped)
    assert git(bench.repo, "rev-parse", "a") == owners and bench.heard[-1].status == "reviewing"
    assert bench.integrate(tasks)["a"].error == "its worktree holds changes that are not committed: a.txt"


def test_an_owner_whose_turn_does_not_complete_fails_its_candidate_alone(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt", "BAD\n")), [STARTED, {"exit": 3}]], b=[turn(writes("b.txt"))])
    results = bench.integrate(bench.done(A, B))

    assert results["a"].status == "failed" and results["a"].error.startswith("the owner's turn is exited")
    assert results["b"].status == "merged"


def test_an_owner_who_leaves_its_branch_with_nothing_the_queue_lacks_is_merged_in_this_call_and_the_next(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt", "BAD\n")),
                               turn({"run": ["git", "reset", "--hard", "queue"]}, answer="I gave a.txt up")])
    tasks = bench.done(A)
    results = bench.integrate(tasks)

    assert results["a"] == Candidate("a", "merged", 2, commit=git(bench.repo, "rev-parse", "main"))
    assert [heard.status for heard in bench.heard] == ["checking", "back", "merged"]
    assert bench.integrate(tasks)["a"] == Candidate("a", "merged", commit=git(bench.repo, "rev-parse", "main"))
    assert bench.on_queue() == ["notes.txt"]


def test_an_owner_who_leaves_its_worktree_on_another_branch_fails_and_its_branch_is_never_moved(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt", "BAD\n")),
                               turn({"run": ["git", "checkout", "--quiet", "-b", "fix"]}, writes("a.txt"),
                                    {"run": ["git", "commit", "--all", "-m", "fixed"]})])
    tasks = bench.done(A)
    owners = git(bench.repo, "rev-parse", "a")

    assert bench.integrate(tasks)["a"].error == "the worktree is on fix, not on the branch a"
    again = bench.integrate(tasks, review=bench.reviewer("approve"))

    assert again["a"] == Candidate("a", "failed", error="its worktree is on fix, not on the branch a")
    assert git(bench.repo, "rev-parse", "a") == owners and bench.reviews == []


def test_an_error_on_change_raises_at_a_station_leaves_the_call_and_fails_no_candidate(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)

    def stop(candidate):
        if candidate.status == "checking":
            raise RuntimeError("the listener broke")

    with pytest.raises(RuntimeError, match="the listener broke"):
        bench.integrate(tasks, on_change=stop)
    assert bench.on_queue() == ["notes.txt"]  # the merge was not checked, so it is not committed
    assert bench.integrate(tasks)["a"].status == "merged"  # and the next call drops it and merges again


def test_a_candidate_after_a_task_that_is_not_merged_waits(tmp_path):
    after = Task("c", "Write c.txt.", ("c.txt",), after=("a",))
    bench = Bench(tmp_path, a=[turn(writes("a.txt", "BAD\n"))], c=[turn(writes("c.txt"))])
    results = bench.integrate(bench.done(A, after), tries=1)

    assert results["a"].status == "held"
    assert results["c"] == Candidate("c", "waiting", error="after a, not merged")
    assert bench.on_queue() == ["notes.txt"]  # c's branch holds a's commit, so it would bring a.txt along


def test_a_task_listed_before_the_one_it_is_after_is_tried_in_the_same_call_once_that_one_is_merged(tmp_path):
    after = Task("c", "Write c.txt.", ("a.txt", "c.txt"), after=("a",))
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))], c=[turn(writes("c.txt"))])
    results = bench.integrate(bench.done(after, A))

    assert [(name, result.status, result.tries) for name, result in results.items()] == [
        ("c", "merged", 1), ("a", "merged", 1)]  # in the order of the list, though a was tried first
    assert [heard.task for heard in bench.heard if heard.status == "merged"] == ["a", "c"]


def test_a_later_call_tries_only_what_the_queue_lacks_and_drops_a_merge_left_uncommitted(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))], b=[turn(writes("b.txt", "BAD\n")), turn(writes("b.txt"))],
                  c=[turn(writes("c.txt"))])
    tasks = bench.done(A, B, C)
    assert [result.status for result in bench.integrate(tasks, tries=1).values()] == ["merged", "held", "merged"]
    queue = bench.root / "queue"
    git(queue, "merge", "--no-ff", "--no-commit", "b")  # as a call stopped during the check leaves it
    (bench.repo / "more.txt").write_text("more\n", encoding="utf-8")
    git(bench.repo, "add", "--all")
    git(bench.repo, "commit", "--quiet", "-m", "more")  # and the checkout has moved on

    again = bench.integrate(tasks)

    assert [(result.status, result.tries) for result in again.values()] == [("merged", 0), ("merged", 2),
                                                                           ("merged", 0)]
    assert [heard.task for heard in bench.heard if heard.status == "checking"] == ["b", "b"]
    assert bench.on_queue() == ["a.txt", "b.txt", "c.txt", "more.txt", "notes.txt"]
    assert git(bench.repo, "show", "queue:b.txt") == "good"


def test_a_check_that_runs_too_long_counts_as_failing(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    slow = "if [ -f a.txt ]; then echo started; sleep 30; fi"
    results = bench.integrate(bench.done(A), check=slow, timeout=0.5, tries=1)

    assert (results["a"].status, results["a"].found) == ("held", "check")
    assert results["a"].problem.startswith("It did not end in 0.5 seconds.")
    assert git(bench.root / "queue", "status", "--porcelain") == ""


def test_a_check_that_fails_and_prints_nothing_says_its_exit_code_and_a_file_it_left_is_removed(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))], c=[turn(writes("c.txt"))])
    tasks = bench.done(A, C)
    assert bench.integrate(tasks[:1], check="if [ -f a.txt ]; then exit 7; fi", tries=1)["a"] == Candidate(
        "a", "held", 1, "check", "It exited with code 7 and printed nothing.")

    results = bench.integrate(tasks, check="touch c.txt; " + CHECK)  # the check leaves a file a later branch adds

    assert [result.status for result in results.values()] == ["merged", "merged"]
    assert git(bench.repo, "show", "queue:c.txt") == "good"


def test_a_commit_of_the_checkout_that_fails_the_check_is_not_committed_on_the_queue(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)
    assert bench.integrate(tasks)["a"].status == "merged"
    before = git(bench.repo, "rev-parse", "queue")
    (bench.repo / "more.txt").write_text("BAD\n", encoding="utf-8")
    git(bench.repo, "add", "--all")
    git(bench.repo, "commit", "--quiet", "-m", "more")

    with pytest.raises(OSError, match="has checked out merged into the branch queue, .* fails:\nmore.txt"):
        bench.integrate(tasks)
    assert git(bench.repo, "rev-parse", "queue") == before
    assert git(bench.root / "queue", "status", "--porcelain") == ""


def test_a_commit_of_the_checkout_that_conflicts_with_the_queue_raises_and_leaves_the_queue_as_it_was(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)
    assert bench.integrate(tasks)["a"].status == "merged"
    before = git(bench.repo, "rev-parse", "queue")
    (bench.repo / "a.txt").write_text("another\n", encoding="utf-8")
    git(bench.repo, "add", "--all")
    git(bench.repo, "commit", "--quiet", "-m", "another a.txt")

    with pytest.raises(OSError, match="git merge: .*a.txt"):
        bench.integrate(tasks)
    assert git(bench.repo, "rev-parse", "queue") == before
    assert git(bench.root / "queue", "status", "--porcelain") == ""


def test_a_check_that_fails_where_the_queue_starts_raises_and_leaves_no_queue(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)

    with pytest.raises(OSError, match="at the commit .* has checked out, `echo broken; exit 1` fails:\nbroken"):
        bench.integrate(tasks, check="echo broken; exit 1")
    assert not (bench.root / "queue").exists() and bench.heard == []  # no candidate is charged with it
    with pytest.raises(OSError):
        git(bench.repo, "rev-parse", "--verify", "refs/heads/queue")
    assert bench.integrate(tasks)["a"].status == "merged"  # with a check that passes there, the queue is made


def test_ctrl_c_while_git_makes_the_queues_worktree_leaves_no_queue_and_the_next_call_makes_it(tmp_path, monkeypatch):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)

    def stopped(directory, *arguments):
        done = git(directory, *arguments)
        if arguments[:2] == ("worktree", "add"):
            raise KeyboardInterrupt
        return done

    monkeypatch.setattr(runner, "git", stopped)
    with pytest.raises(KeyboardInterrupt):
        bench.integrate(tasks)
    monkeypatch.undo()
    assert not (bench.root / "queue").exists() and git(bench.repo, "branch", "--list", "queue") == ""
    assert bench.integrate(tasks)["a"].status == "merged"


def test_ctrl_c_in_the_first_check_is_raised_though_git_cannot_remove_what_the_check_wrote(tmp_path, monkeypatch):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks, queue = bench.done(A), bench.root / "queue"

    def stopped(*arguments, **options):
        run_command(*arguments, **options)
        raise KeyboardInterrupt

    monkeypatch.setattr("agent.ext.orchestration.integrate.run_command", stopped)
    with pytest.raises(KeyboardInterrupt):  # and not git's OSError: Permission denied
        bench.integrate(tasks, check="mkdir kept; touch kept/file; chmod a-w kept")
    monkeypatch.undo()
    assert git(bench.repo, "branch", "--list", "queue") == ""
    if queue.exists():  # as it does unless the tests run as root
        (queue / "kept").chmod(0o755)
        shutil.rmtree(queue)
    assert bench.integrate(tasks)["a"].status == "merged"


def test_a_first_check_that_cannot_be_run_leaves_no_queue_that_skipped_it(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)

    with pytest.raises(ValueError):
        bench.integrate(tasks, check="   ")  # the shell tool takes no empty command
    assert not (bench.root / "queue").exists()
    with pytest.raises(OSError, match="`echo broken; exit 1` fails"):  # so the next call checks the start again
        bench.integrate(tasks, check="echo broken; exit 1")


def test_the_check_runs_under_the_sandbox_given_and_a_file_git_ignores_outlives_the_next_call(tmp_path):
    wrapped = []

    class Recorded(Sandbox):
        def wrap(self, argv, policy, *, timeout):
            wrapped.append((policy.workspace, policy.writable, timeout))
            return super().wrap(argv, policy, timeout=timeout)

    bench = Bench(tmp_path, a=[turn(writes("a.txt"))], b=[turn(writes("b.txt"))])
    (bench.repo / ".gitignore").write_text("cache/\n", encoding="utf-8")
    git(bench.repo, "add", "--all")
    git(bench.repo, "commit", "--quiet", "-m", "ignore the cache")
    tasks, check = bench.done(A, B), "mkdir -p cache && touch cache/seen new.txt; " + CHECK
    bench.integrate(tasks[:1], check=check, sandbox=Recorded(), timeout=30)
    queue = bench.root / "queue"

    assert wrapped == [(queue, True, 30), (queue, True, 30)]  # where the queue starts, then on a's merge
    assert bench.integrate(tasks, check=CHECK)["b"].status == "merged"
    assert (queue / "cache" / "seen").exists() and not (queue / "new.txt").exists()


def test_a_tag_with_a_branchs_name_is_not_taken_for_the_branch(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)
    git(bench.repo, "tag", "a", "main")  # holds nothing the queue's branch lacks, as the branch a does
    git(bench.repo, "tag", "queue", "a")
    results = bench.integrate(tasks, review=bench.reviewer("approve"))

    assert results["a"] == Candidate("a", "merged", 1, commit=git(bench.repo, "rev-parse", "refs/heads/queue"))
    assert git(bench.repo, "show", "refs/heads/queue:a.txt") == "good"
    assert git(bench.repo, "log", "-1", "--format=%s", "refs/heads/queue") == "Merge branch 'a' into queue"
    assert bench.integrate(tasks)["a"].tries == 0


def test_a_commit_that_a_hook_refuses_fails_the_candidate_and_leaves_the_queue_without_its_merge(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)
    hook = bench.repo / ".git" / "hooks" / "pre-commit"
    hook.parent.mkdir(exist_ok=True)
    hook.write_text("#!/bin/sh\necho no commits today >&2\nexit 1\n", encoding="utf-8")
    hook.chmod(0o755)

    results = bench.integrate(tasks)

    assert results["a"] == Candidate("a", "failed", 1, error="git commit: no commits today")
    assert git(bench.repo, "rev-parse", "queue") == git(bench.repo, "rev-parse", "main")
    hook.unlink()
    assert bench.integrate(tasks)["a"].status == "merged"


def test_the_queue_refuses_a_task_with_no_branch_and_a_tries_below_one(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)
    with pytest.raises(OSError, match="rev-parse"):
        bench.integrate([*tasks, B])
    assert not (bench.root / "queue").exists()
    with pytest.raises(ValueError, match="tries"):
        bench.integrate(tasks, tries=0)
    with pytest.raises(ValueError, match="timeout"):
        bench.integrate(tasks, timeout=300, review=bench.reviewer("approve"))
    with pytest.raises(ValueError, match="has the branch main checked out"):
        bench.integrate(tasks, into="main")
    assert bench.reviews == [] and not (bench.root / "queue").exists()


def test_a_directory_in_the_queues_place_that_is_not_its_worktree_is_never_reset(tmp_path):
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))])
    tasks = bench.done(A)
    bench.root = bench.repo / "worktrees"  # under the checkout, where git finds the repository above
    (bench.root / "queue").mkdir(parents=True)
    (bench.root / "a").symlink_to(tmp_path / "worktrees" / "a")
    (bench.repo / "notes.txt").write_text("not committed\n", encoding="utf-8")

    with pytest.raises(OSError, match="is not the queue's worktree on the branch queue"):
        bench.integrate(tasks)
    assert (bench.repo / "notes.txt").read_text(encoding="utf-8") == "not committed\n"
    with pytest.raises(ValueError, match="name of the queue's branch"):
        bench.integrate(tasks, into="a")


def test_a_tasks_worktree_in_the_queues_place_is_not_reset_and_keeps_what_is_not_committed(tmp_path):
    queue = Task("queue", "Write q.txt.", ("q.txt", "draft.txt"))
    bench = Bench(tmp_path, a=[turn(writes("a.txt"))], queue=[turn(writes("q.txt"))])
    bench.done(A, queue)
    (bench.root / "queue" / "draft.txt").write_text("half done\n", encoding="utf-8")
    (bench.root / "queue" / "q.txt").write_text("edited since\n", encoding="utf-8")

    with pytest.raises(OSError, match="is not the queue's worktree on the branch queue"):
        bench.integrate([A])  # only the tasks that are done, and `into` left as it is
    assert (bench.root / "queue" / "draft.txt").read_text(encoding="utf-8") == "half done\n"
    assert (bench.root / "queue" / "q.txt").read_text(encoding="utf-8") == "edited since\n"
    assert bench.integrate([A], into="merged")["a"].status == "merged"
