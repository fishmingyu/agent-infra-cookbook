"""A merge queue for the branches of tasks that are done: one candidate at a time, reviewed, merged and checked.

`run_tasks()` leaves each task's work on a branch of its own. `integrate()` brings those branches together on one
more branch, the queue's, which no worker has checked out. A candidate is one task's branch, and it passes three
stations in order:

1. Review, when `review` is given: another harness reads the branch in a new session, with the task's prompt and
   none of the owner's conversation, and its answer begins with `approve` or `reject`.
2. Merge: the branch is merged into the queue's worktree, and the merge is not committed yet. The paths the merge
   changes are held against the task's `writes`, so a branch cannot bring in a file that is not its task's.
3. Check: the command `check` runs in the queue's worktree, on this candidate together with every one merged
   before it. When it exits 0, the merge is committed on the queue's branch.

A candidate that a station stops goes back to its owner: the worker of its task, in the session it wrote the branch
in, gets the reviewer's answer, the paths that conflict, the paths that are not its task's or the check's output as
its next prompt. Its worktree is then committed, and it enters the stations again from the first. After `tries`
entries it is `held`: nothing of it is on the queue's branch, its own branch stays as it is, and a person
decides. The queue goes on with the next candidate either way, so one branch that cannot pass holds up only the
tasks that are `after` it.

Git is the record. A branch with no commit the queue's branch lacks is merged, and a later call does not try it
again. The queue's worktree is the queue's own, and carries a mark that says so: a call first resets it and removes
its untracked files, except those git ignores, which drops a merge that an interrupted call left uncommitted and
what a check wrote, so the queue's branch never holds a merge whose check did not pass. That goes for the commit
the repository has checked out as well. The check must pass there, or no queue is left behind, and when that
commit has moved on, a call merges it into the queue's branch and commits the merge only if the check passes.

The queue's branch is not `main`: the repository's own checkout is not touched. Taking the queue's branch into it,
with `git merge --ff-only`, is left to the person whose checkout it is. See docs/phase27-orchestration.md.
"""

from dataclasses import dataclass
from pathlib import Path
from typing import Callable

from agent.ext.orchestration.harness import Worker
from agent.ext.orchestration.tasks import (REFUSED, Task, add_worktree, branch_of, changed, commit_all, git,
                                           outside)
from agent.tools.shell.command import MAX_TIMEOUT, run as run_command
from agent.tools.shell.sandbox import Policy, Sandbox

MARK = "merge-queue"  # a file in the git directory of the queue's worktree; no worktree without it is ever reset
REVIEW = ("Review the branch {branch}, which is checked out here. Its task was:\n\n{prompt}\n\n"
          "`git diff {base}` shows what the branch changed. Change no file. Begin your answer with the word "
          "approve or the word reject, then give your reasons.")
BACK = {
    "review": "A reviewer read your branch and does not approve it:\n\n{problem}\n\nChange what it names.",
    "merge": ("Your branch does not merge into the branch {into}. These paths conflict: {problem}. Merge {into} "
              "into your branch and resolve them."),
    "writes": REFUSED.replace("{paths}", "{problem}"),
    "check": ("With your branch merged into the branch {into}, `{check}` fails:\n\n{problem}\n\nThe branch {into} "
              "holds what was merged before yours. Fix your part of it."),
}


@dataclass(frozen=True)
class Candidate:
    """Where a task's branch stands in the queue.

    `status` is `reviewing` while a reviewer's turn runs, `checking` while the check runs on the merge, `back`
    while its owner's turn runs, and at the end `merged`, `held` (stopped at its last try), `failed` (a turn did
    not complete, the reviewer changed a file or began its answer with neither word, the candidate's worktree
    is not on the task's branch or holds changes that are not committed, or git refused a step) or `waiting` (a
    task it is after is not merged, so it was not tried). `tries` counts its entries into the stations in this
    call. `found` names what stopped it last, `review`, `merge`, `writes` or `check`, and `problem` holds what was
    found there: the reviewer's answer, the paths that conflict, the paths the merge changes outside the task's
    `writes`, or the check's output. `commit` is the queue's commit once `merged`.
    """

    task: str
    status: str
    tries: int = 0
    found: str = ""
    problem: str = ""
    commit: str | None = None
    error: str | None = None


def integrate(tasks: list[Task], repo, root, worker: Callable[[Task, Path], Worker], check: str, *,
              into: str = "queue", tries: int = 2, review: Callable[[Task, Path], Worker] | None = None,
              sandbox: Sandbox | None = None, timeout: float = 60.0,
              on_change: Callable[[Candidate], None] | None = None) -> dict[str, Candidate]:
    """Bring the branches of `tasks` onto the branch `into`, one at a time and in the order given.

    `tasks`, `repo`, `root` and `worker` are those `run_tasks()` was called with, the tasks cut down to the ones
    that are done: each has the branch `<name>` and the worktree `root/<name>`, and `worker(task, directory)`
    returns the Worker that goes on in the session of its log. A task that is `after` another is tried once that
    one is merged, wherever the two stand in the list. The queue's worktree is `root/<into>`, on the branch
    `into`, which starts from the commit `repo` has checked out, where the check has to pass. On a later call, a
    commit `repo` has checked out since is merged into it first, and that merge is checked as a candidate's is.

    `check` is a shell command, such as the project's tests. It runs in the queue's worktree, which it may write,
    under `sandbox`, or with none, and for `timeout` seconds at most, which the shell tool bounds at 120; exit code
    0 passes. Untracked files it leaves are removed before the next merge, except those git ignores.
    `review(task, directory)` returns the Worker of a reviewer, started in the candidate's worktree with a new
    session each time. Its answer approves or rejects by its first word, whatever marks stand before it. A
    reviewer is told to change no file, and a candidate whose reviewer changed one fails: a commit the reviewer
    made is taken off the task's branch, also when Ctrl+C ends its turn, and its changes stay in the worktree for
    a person to look at. So does a candidate whose reviewer left the worktree on another branch, in this call and
    in every later one, until a person puts the worktree back on the task's branch.

    Returns each task's Candidate, by name. `on_change` hears a Candidate at each station and at the end, in this
    thread.

    Raises ValueError for `tries` below 1, for a `timeout` the shell tool does not take, for a task named `into`
    and when `repo` has the branch `into` checked out. Raises OSError when a task has no branch, when the queue's
    worktree cannot be made, when its directory holds anything but a worktree this function made, when the check
    fails at the commit the queue starts from, and when the commit `repo` has checked out conflicts with the
    queue's branch or fails the check there. A first check that fails, cannot be run or is stopped leaves no
    queue: its worktree and branch are removed again. Ctrl+C interrupts the turn or the check that runs and is
    raised, and so is an error `on_change` raises; the merge either left is dropped by the next call. Any other
    error while a candidate is tried fails that candidate alone.
    """
    if tries < 1:
        raise ValueError("tries must be at least 1")
    if not 0 < timeout <= MAX_TIMEOUT:  # known before a reviewer's turn is spent on it
        raise ValueError(f"timeout must be a number of seconds in (0, {MAX_TIMEOUT}]")
    root, sandbox = Path(root).resolve(), sandbox or Sandbox()
    queue = root / into
    if branch_of(repo) == into:
        raise ValueError(f"{repo} has the branch {into} checked out; pass another `into`")
    for task in tasks:
        if task.name == into:
            raise ValueError(f"the task {into} has the name of the queue's branch; pass another `into`")
        git(repo, "rev-parse", "--verify", f"refs/heads/{task.name}")
    head = git(repo, "rev-parse", "HEAD")

    def clear() -> None:
        """Leave the queue's worktree as its branch has it: no merge that is not committed, no file a check left."""
        git(queue, "reset", "--hard", "--quiet")
        git(queue, "clean", "--force", "-d", "--quiet")

    def mark() -> Path:
        return queue / git(queue, "rev-parse", "--git-path", MARK)

    def merged(name: str) -> bool:  # no commit the queue's branch lacks; branches by their full names, never a tag
        return git(repo, "rev-list", "--count", f"refs/heads/{into}..refs/heads/{name}") == "0"

    told = []  # an error `on_change` raised: it leaves the call, and fails no candidate

    def tell(candidate: Candidate) -> None:
        if on_change is not None:
            try:
                on_change(candidate)
            except BaseException as error:
                told.append(error)
                raise

    def reviewed(task: Task, directory: Path) -> str:
        """The reviewer's answer when it rejects the branch, and nothing when it approves."""
        at = git(directory, "rev-parse", "HEAD")
        base = git(directory, "merge-base", at, f"refs/heads/{into}")
        prompt = REVIEW.format(branch=task.name, prompt=task.prompt, base=base)
        try:
            turn = review(task, directory).send(prompt, fresh=True)
        finally:  # also after Ctrl+C: a commit the reviewer made on the task's branch is not the task's
            if git(directory, "rev-parse", f"refs/heads/{task.name}") != at:
                git(directory, "update-ref", f"refs/heads/{task.name}", at)
        if (on := branch_of(directory)) != task.name:
            raise OSError(f"the reviewer left the worktree on {on}, not on the branch {task.name}")
        if turn.status != "completed":
            raise OSError(f"the review's turn is {turn.status}: {turn.error}")
        if touched := changed(directory, at):
            raise OSError(f"the reviewer changed {', '.join(touched)}")
        answer = (turn.answer or "").strip()
        word = answer.lstrip("*_#>`\"' ").lower()  # a model may set the word in bold or in a heading
        if not word.startswith(("approve", "reject")):
            raise OSError(f"the reviewer's answer begins with neither approve nor reject: {answer[:200] or 'empty'}")
        return "" if word.startswith("approve") else answer

    def conflicts(task: Task) -> str:
        """Merge the branch into the queue's worktree without committing; the paths that conflict, if any do."""
        clear()
        message = f"Merge branch '{task.name}' into {into}"  # git's own, which would hold the branch's full name
        try:
            git(queue, "merge", "--no-ff", "--no-commit", "-m", message, f"refs/heads/{task.name}")
        except OSError:
            paths = git(queue, "diff", "--name-only", "--diff-filter=U", "-z").split("\0")
            clear()
            if not any(paths):
                raise  # git refused for another reason than a conflict
            return ", ".join(sorted({path for path in paths if path}))
        return ""

    def strays(task: Task) -> str:
        """The paths the merge changes that the task may not write; the merge is dropped when there are any."""
        paths = git(queue, "diff", "--cached", "--name-only", "--no-renames", "-z", "HEAD").split("\0")
        refused = outside(sorted(path for path in paths if path), task.writes)
        if refused:
            clear()
        return ", ".join(refused)

    def fails() -> str:
        """Run the check in the queue's worktree. When it does not pass, clear the worktree and return its output."""
        ran = run_command(check, sandbox, Policy(queue, writable=True), timeout=timeout)
        if ran["exit_code"] == 0:
            return ""
        clear()
        output = "\n".join(text.strip() for text in (ran["stdout"], ran["stderr"]) if text.strip())
        return f"It did not end in {timeout:g} seconds.\n{output}".strip() if ran["timed_out"] else output or (
            f"It exited with code {ran['exit_code']} and printed nothing.")

    def checked() -> str:
        """Run the check on the merge and commit it when it passes; otherwise drop it and return the output."""
        output = fails()
        if not output:
            git(queue, "commit", "--quiet", "--no-edit")
        return output

    def back(task: Task, directory: Path, owner: Worker, found: str, problem: str) -> None:
        """Send the owner what stopped its candidate, and commit what its turn left on the task's branch."""
        turn = owner.send(BACK[found].format(problem=problem, into=into, check=check))
        if turn.status != "completed":
            raise OSError(f"the owner's turn is {turn.status}: {turn.error}")
        commit_all(directory, task.name)

    def one(task: Task) -> Candidate:
        directory, owner, found, problem, tried = root / task.name, None, "", "", 0
        try:
            if (on := branch_of(directory)) != task.name:  # what is checked out there is not the candidate
                raise OSError(f"its worktree is on {on}, not on the branch {task.name}")
            if loose := changed(directory, git(directory, "rev-parse", "HEAD")):  # work the branch does not hold
                raise OSError(f"its worktree holds changes that are not committed: {', '.join(loose)}")
            for tried in range(1, tries + 1):
                if found:
                    tell(Candidate(task.name, "back", tried, found, problem))
                    owner = owner or worker(task, directory)
                    back(task, directory, owner, found, problem)
                    problem = ""
                    if merged(task.name):  # its owner left the branch with nothing the queue's branch lacks
                        return Candidate(task.name, "merged", tried, commit=git(queue, "rev-parse", "HEAD"))
                if review is not None:
                    tell(Candidate(task.name, "reviewing", tried))
                    found, problem = "review", reviewed(task, directory)
                if not problem:
                    found, problem = "merge", conflicts(task)
                if not problem:
                    found, problem = "writes", strays(task)
                if not problem:
                    tell(Candidate(task.name, "checking", tried))
                    found, problem = "check", checked()
                if not problem:
                    return Candidate(task.name, "merged", tried, commit=git(queue, "rev-parse", "HEAD"))
            return Candidate(task.name, "held", tries, found, problem)
        except Exception as error:  # the worker's, the reviewer's or git's: this candidate fails, the rest go on
            if told:
                raise
            return Candidate(task.name, "failed", tried, error=str(error) or type(error).__name__)

    if queue.exists():  # only a worktree of the queue's own is reset: git would find a repository above another
        if (Path(git(queue, "rev-parse", "--show-toplevel")).resolve() != queue
                or branch_of(queue) != into or not mark().exists()):
            raise OSError(f"{queue} exists and is not the queue's worktree on the branch {into}")
        clear()
        if git(queue, "rev-list", "--count", f"HEAD..{head}") != "0":  # the checkout has moved on since
            try:
                git(queue, "merge", "--no-ff", "--no-commit", head)
            except OSError:
                clear()
                raise
            if output := checked():
                raise OSError(f"with the commit {repo} has checked out merged into the branch {into}, `{check}` "
                              f"fails:\n{output}")
    else:
        add_worktree(repo, queue, into, head)
        try:
            mark().write_text(f"{into}\n", encoding="utf-8")
            if output := fails():  # where every candidate starts from: what fails after this is a candidate's
                raise OSError(f"at the commit {repo} has checked out, `{check}` fails:\n{output}")
        except BaseException:  # failed, not run or stopped: no queue is left whose start the check did not pass
            git(repo, "worktree", "remove", "--force", str(queue))
            git(repo, "branch", "-D", into)
            raise

    results: dict[str, Candidate] = {}
    rest, moved = list(tasks), True
    while moved:  # again while a pass ended one: a task may stand before the one it is after
        moved = False
        for task in [task for task in rest if all(map(merged, task.after))]:
            rest.remove(task)
            if merged(task.name):  # by an earlier call
                results[task.name] = Candidate(task.name, "merged", commit=git(queue, "rev-parse", "HEAD"))
            else:
                results[task.name] = one(task)
            tell(results[task.name])
            moved = True
    for task in rest:
        late = [name for name in task.after if not merged(name)]
        results[task.name] = Candidate(task.name, "waiting", error=f"after {', '.join(late)}, not merged")
        tell(results[task.name])
    return {task.name: results[task.name] for task in tasks}
