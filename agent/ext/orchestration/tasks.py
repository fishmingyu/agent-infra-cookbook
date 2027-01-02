"""Tasks for several workers on one git repository: a worktree for each, the files each may change, a few at once.

A `Task` is one change for one worker: a prompt, the paths the worker may write (`writes`) and the tasks it waits
for (`after`). `run_tasks()` gives each task a worktree of the repository on a branch of the task's name, runs at
most `cap` harnesses at once, and after every turn compares the paths that differ from the commit the task started
from with its `writes`:

- Nothing outside `writes` changed: the changes are committed on the task's branch, and the task is `done`.
- Another path changed: the task goes back to its worker, in the same session, with those paths as the prompt. After
  `tries` such looks it is `refused`, and the orchestrator commits nothing.
- The turn did not complete: the task is `failed`, with the turn's status and error.

A task that is `after` others starts once they are done, in a worktree that starts from their branches merged, so
it sees their work. Tasks that write different files merge without conflict; a merge that conflicts fails the task
before any worker runs.

A worker can ask the orchestrator a question and end its turn (`asks`, see ask.py). Its task is then `asked`: no
process runs for it, its slot under the cap goes to another task, and its paths are not compared yet. Once every
question it asked has an answer, the answers are the prompt of its next turn, in the same session. A question
to another task of the call goes to that task's worker once the task is done: one turn in its session, whose
answer is recorded as the answer.

The orchestrator's own file, `record`, keeps where each task stands. Run again on the same record, a task that is
done is not run again, and a task that was started goes on in its worktree and its worker's session. One call at
a time owns a record: it is locked while a call runs, and a second call on it raises OSError.

A worktree separates the repository's tracked files and nothing else: a harness can still write outside it, and
ports, caches and credentials are the host's. `changed()` reads what git sees, so a file git ignores is not
compared. See docs/phase27-orchestration.md.
"""

from concurrent.futures import FIRST_COMPLETED, ThreadPoolExecutor, wait
import contextlib
from dataclasses import dataclass, replace
from fnmatch import fnmatchcase
import json
import os
from pathlib import Path
import re
import shutil
import subprocess
from typing import Callable

try:
    import fcntl
except ImportError:  # not POSIX, where no harness is driven either
    fcntl = None

from agent.errors import ConfigError
from agent.ext.orchestration.ask import Ask, Asks
from agent.ext.orchestration.harness import Worker

NAME = re.compile(r"[A-Za-z0-9][A-Za-z0-9_-]{0,63}")  # a task's name, which is also a branch and a directory
POLL = 0.1  # seconds between looks at the asks while a task is parked, and between interrupts at a stop
ALLOWED = "You may change only these paths: {writes}."
NOTHING = "You may change no file."
REFUSED = "These paths are outside what this task may change: {paths}. Undo your changes to them."
QUESTION = "The worker {worker} asks you: {question}\n\nAnswer in your reply. Change no file."


@dataclass(frozen=True)
class Task:
    """One change for one worker. `writes` are the paths it may change, as fnmatch patterns, so `tests/*` covers
    every path under `tests`; `after` names the tasks that must be done before this one starts."""

    name: str
    prompt: str
    writes: tuple[str, ...] = ()
    after: tuple[str, ...] = ()


@dataclass(frozen=True)
class Result:
    """Where a task stands.

    `status` is `running` while a turn of it runs, and at the end `done`, `refused` (a path outside `writes` is
    still changed after the last try), `failed` (a turn did not complete, or git refused a step), `asked` (its
    worker asked a question that has no answer yet) or `waiting` (a task it is after did not get done, so it never
    started). `turns` counts the turns of this call, `refused` holds the paths outside `writes` that the last turn
    left changed, and `commit` is the branch's commit once `done`. `asks` holds the questions an `asked` task waits
    for and, on a `running` one, the asks whose answers its turn was sent.

    `on_change` also hears a done task as `answering` while its worker is sent another worker's question, which is
    its `asks`, and as `done` again when that turn has ended: `asks` is then the question as it stands, and `error`
    says why the turn left it without an answer, if it did.
    """

    task: str
    status: str
    directory: Path | None = None
    turns: int = 0
    refused: tuple[str, ...] = ()
    commit: str | None = None
    error: str | None = None
    asks: tuple[Ask, ...] = ()


def read_tasks(file) -> list[Task]:
    """The tasks of the JSON file `{"tasks": [{"name", "prompt", "writes", "after"}, ...]}`, in its order.

    Raises ConfigError for a file that is not of that shape, and what `listed_tasks()` raises for its list.
    """
    try:
        listed = json.loads(Path(file).read_text(encoding="utf-8"))["tasks"]
    except (OSError, ValueError, KeyError, TypeError) as error:
        raise ConfigError(f"{file} holds no list of tasks: {error}") from None
    return listed_tasks(listed, file)


def listed_tasks(listed, file="the list") -> list[Task]:
    """The tasks of `listed`, a list of `{"name", "prompt", "writes", "after"}` as JSON holds it, in its order.
    `file` names where the list came from, for the errors.

    Raises ConfigError for a list that is not of that shape, a name that could not be a branch and a directory, a
    name used twice, a path that two tasks may both write, and an `after` that names no task or closes a circle.
    """
    try:
        tasks = [Task(item["name"], item["prompt"], item.get("writes", []), item.get("after", []))
                 for item in listed]
    except (KeyError, TypeError) as error:
        raise ConfigError(f"{file} holds no list of tasks: {error}") from None
    owners: dict[str, str] = {}
    for at, task in enumerate(tasks):
        if not isinstance(task.writes, list) or not isinstance(task.after, list):  # a string would be read by letter
            raise ConfigError(f"task {task.name}: writes and after are lists of names")
        task = tasks[at] = Task(task.name, task.prompt, tuple(task.writes), tuple(task.after))
        if not isinstance(task.name, str) or not NAME.fullmatch(task.name):
            raise ConfigError(f"a task's name is a branch and a directory, letters, digits, - and _: {task.name!r}")
        if not isinstance(task.prompt, str) or not task.prompt.strip():
            raise ConfigError(f"task {task.name} has no prompt")
        if not all(isinstance(path, str) and path for path in (*task.writes, *task.after)):
            raise ConfigError(f"task {task.name}: writes and after are lists of names")
        for path in task.writes:
            if owners.setdefault(path, task.name) != task.name:
                raise ConfigError(f"{path} has two owners, {owners[path]} and {task.name}: give each file one")
    names = [task.name for task in tasks]
    if len(set(names)) != len(names):
        raise ConfigError(f"two tasks share a name in {file}")
    left = {task.name: set(task.after) for task in tasks}
    for name, after in left.items():
        if not after <= set(names):
            raise ConfigError(f"task {name} is after {sorted(after - set(names))}, which {file} does not hold")
    while left:  # a task with nothing left to wait for can start; if none can, the rest wait for each other
        free = [name for name, after in left.items() if not after & set(left)]
        if not free:
            raise ConfigError(f"these tasks wait for each other: {sorted(left)}")
        for name in free:
            del left[name]
    return tasks


def git(directory, *arguments: str) -> str:
    """What `git arguments` prints when run in `directory`. Raises OSError with git's own message when it fails."""
    done = subprocess.run(["git", "-C", str(directory), *arguments], capture_output=True, text=True)
    if done.returncode:
        raise OSError(f"git {arguments[0]}: {(done.stderr or done.stdout).strip()}")
    return done.stdout.strip("\n")


def add_worktree(repo, directory, branch: str, start: str, merge: tuple[str, ...] = ()) -> str:
    """Make `directory` a worktree of `repo` on the new branch `branch` and return the commit it starts from.

    The branch starts at the commit `start`, and the branches `merge` are merged into it one by one. Raises OSError
    when git refuses. A branch that exists, or a directory that holds anything, is refused before anything is made,
    and left as it is; when git fails later or is stopped, the worktree and the branch are removed again.
    """
    directory = Path(directory).resolve()  # git would read a relative one from `repo`, not from here
    # Git refuses these two as well. Asked here first, so that the cleanup below removes only what this call made.
    if has_branch(repo, branch):
        raise OSError(f"git worktree: a branch named '{branch}' already exists")
    if directory.exists() and any(directory.iterdir()):
        raise OSError(f"git worktree: '{directory}' already exists")
    try:
        git(repo, "worktree", "add", "-b", branch, str(directory), start)
        for other in merge:  # by its full name: a tag may have the short one, and git would take the tag
            git(directory, "merge", "--no-edit", "-m", f"Merge branch '{other}' into {branch}", f"refs/heads/{other}")
        return git(directory, "rev-parse", "HEAD")
    except BaseException:
        remove_worktree(repo, directory, branch)
        raise


def has_branch(repo, branch: str) -> bool:
    """Whether `repo` has a branch named `branch`; a tag of that name is none."""
    try:
        return bool(git(repo, "rev-parse", "--verify", f"refs/heads/{branch}"))
    except OSError:
        return False


def remove_worktree(repo, directory, branch: str) -> None:
    """Remove the worktree `directory` with all it holds, and the branch `branch`, as far as they are there. What
    cannot be removed stays, and nothing is raised: the error that led here is the one the caller should see."""
    with contextlib.suppress(OSError):  # --force twice, since git locks a worktree while it makes it
        git(repo, "worktree", "remove", "--force", "--force", str(directory))
    shutil.rmtree(directory, ignore_errors=True)  # a stopped git can forget the worktree and leave its files
    with contextlib.suppress(OSError):
        git(repo, "branch", "-D", branch)


def changed(directory, base: str) -> list[str]:
    """The paths in the worktree `directory` that differ from the commit `base`, sorted: files committed since,
    edited, added or deleted. A renamed file counts under both names. Nothing is staged, so the worker finds its
    worktree as it left it."""
    tracked = git(directory, "diff", "--name-only", "--no-renames", "-z", base)
    new = git(directory, "ls-files", "--others", "--exclude-standard", "-z")
    return sorted({path for path in (tracked + new).split("\0") if path})


def outside(paths: list[str], writes: tuple[str, ...]) -> list[str]:
    """The paths that none of `writes` covers: a path is covered by its own name and by a pattern it matches."""
    return [path for path in paths if not any(path == pattern or fnmatchcase(path, pattern) for pattern in writes)]


def branch_of(directory) -> str:
    """The branch the worktree `directory` has checked out, or `HEAD` when it is on a commit and no branch."""
    return git(directory, "rev-parse", "--symbolic-full-name", "HEAD").removeprefix("refs/heads/")


def commit_all(directory, branch: str) -> str:
    """Commit what the worktree `directory` holds on `branch`, when anything changed, and return the branch's commit.
    Raises OSError when the worktree is no longer on `branch`, as after a harness that checked out another."""
    on = branch_of(directory)
    if on != branch:
        raise OSError(f"the worktree is on {on}, not on the branch {branch}")
    git(directory, "add", "--all")
    if git(directory, "status", "--porcelain"):
        git(directory, "commit", "--quiet", "-m", branch)
    return git(directory, "rev-parse", "HEAD")


@dataclass
class _Work:
    """A started task: its worker, where it works, and how far this call got with it."""

    task: Task
    on: Worker
    directory: Path
    base: str  # the commit its paths are compared with
    turns: int = 0
    checks: int = 0  # how often its paths were held against `writes`
    answers: tuple[Ask, ...] = ()  # the asks whose answers the turn that runs was sent
    question: Ask | None = None  # another worker's ask, when the turn that runs is sent to answer it


def run_tasks(tasks: list[Task], repo, root, worker: Callable[[Task, Path], Worker], record, *, cap: int = 2,
              tries: int = 2, asks: Asks | None = None,
              on_change: Callable[[Result], None] | None = None) -> dict[str, Result]:
    """Run `tasks` on the git repository `repo`, each in a worktree of its own, `cap` harnesses at a time.

    A task's worktree is the directory `root/<name>`, on a new branch `<name>` that starts from the commit `repo`
    has checked out, with the branches of the tasks it is `after` merged in. `worker(task, directory)` returns the
    Worker whose turns run there; give each task a log of its own. The first prompt is the task's, followed by the
    paths it may change. After a turn that completed, `changed()` is held against `writes`: with nothing outside,
    the changes are committed and the task is done; otherwise the worker gets the paths outside as its next
    prompt, and after `tries` such checks the task is refused. Tasks start in the order given, as slots under the
    cap and the tasks they are after allow.

    With `asks`, a task whose worker has asked a question when its turn completes is parked instead: it is `asked`,
    its slot is free, and nothing is compared. The worker of a task asks under the task's name, so start it with
    `asks.env(task.name)` or `asks.mcp(task.name)`. A parked task goes on, before a new one starts, once all its
    asks have answers: they are its next prompt, and they count as delivered when that turn completes. The asks
    are read again every POLL seconds while a task is parked, so an answer written from another thread or
    process wakes its task while other turns run. When nothing runs and no parked task has its answers, the call
    returns, with those tasks `asked`; answer them and call again on the same record and the same asks.

    An open ask whose `to` is the name of another task is answered by that task's worker, once the task is done
    and a slot is free: `worker(task, directory)` is called for it again, and the question is one turn in its
    session. What that turn answers is recorded as the ask's answer, and wakes the task that asked as any answer
    does. A turn that does not complete or says nothing records none; the ask stays open for the host, and is
    sent again only by a later call. Nothing compares or commits what such a turn changes.

    Returns each task's Result, by name. `on_change` hears a Result when a turn of a task starts, when a task is
    parked and when it ends, in this thread, so it may answer an ask: of the `asks` of an `asked` Result, those
    whose `answer` is None. `record` is a file this function appends to:
    on a later call with the same file, a task it shows done is returned as done and not run, and a task it shows
    started keeps its worktree and the commit it started from, with `tries` checks again. One that had asked is
    parked from the start, which `on_change` hears, and goes on from the answers; any other is sent the task's
    prompt again.

    Raises ValueError for a `cap` or `tries` below 1, or for asks that hold a question under the name of a task
    the record has not started: the file is another record's, or a worker asked under another task's name. Give
    the record a file of asks of its own, or take that line out of the file. Raises OSError when `repo` is no
    git repository, the record cannot be read or written, or another call of this function holds the record. An
    error raised here, by `worker`, by `on_change` or by Ctrl+C in this thread interrupts the turns that run,
    waits for them and is raised then; those tasks stay started in the record. What a worker's `send()` raises,
    such as ValueError for a log with a turn that never ended, fails its task alone.
    """
    if cap < 1 or tries < 1:
        raise ValueError("cap and tries must be at least 1")
    root = Path(root).resolve()
    head = git(repo, "rev-parse", "HEAD")
    journal = _Record(record)
    results, bases = journal.read({task.name: root / task.name for task in tasks})  # and holds it, until the end
    waiting = [task for task in tasks if task.name not in results]
    running: dict = {}  # each turn that runs, as a future, and the work it is a turn of
    parked: dict[str, _Work] = {}  # by task, the work whose worker asked and ended its turn
    named = {task.name: task for task in tasks}
    sent: set[str] = set()  # the asks this call has sent to another task's worker

    def tell(result: Result) -> None:
        if on_change is not None:
            on_change(result)

    def end(task: Task, status: str, **fields) -> None:
        results[task.name] = Result(task.name, status, **fields)
        journal.write({"task": task.name, "status": status, "commit": fields.get("commit"),
                       "error": fields.get("error")})
        tell(results[task.name])

    def turn(work: _Work, prompt: str, refused: tuple = (), answers: tuple = ()) -> None:
        work.turns, work.answers = work.turns + 1, answers
        running[pool.submit(work.on.send, prompt)] = work
        tell(Result(work.task.name, "running", work.directory, work.turns, refused, asks=answers))

    def start(task: Task) -> None:
        directory = root / task.name
        if task.name not in bases:
            try:
                base = add_worktree(repo, directory, task.name, head, task.after)
            except OSError as error:
                return end(task, "failed", directory=directory, error=str(error))
            journal.write({"task": task.name, "status": "started", "base": base})
            bases[task.name] = base
        work = _Work(task, worker(task, directory), directory, bases[task.name])
        allowed = ALLOWED.format(writes=", ".join(task.writes)) if task.writes else NOTHING
        turn(work, f"{task.prompt}\n\n{allowed}")

    def park(work: _Work) -> None:  # no process runs for it now, so its slot is free
        parked[work.task.name] = work
        tell(Result(work.task.name, "asked", work.directory, work.turns, asks=tuple(asks.of(work.task.name))))

    def check(future) -> None:
        work = running.pop(future)
        if work.question is not None:
            return answered(work, future)
        task, asked, refused, commit, error = work.task, False, (), None, None
        try:
            ended = future.result()
            if ended.status != "completed":
                error = f"turn {work.turns} is {ended.status}: {ended.error}"
            else:
                for ask in work.answers:  # the turn they were the prompt of completed: they are delivered
                    asks.deliver(ask.id)
                asked = asks is not None and asks.of(task.name)  # what it asked and has not been sent yet
                if not asked:
                    work.checks += 1
                    refused = tuple(outside(changed(work.directory, work.base), task.writes))
                    if not refused:
                        commit = commit_all(work.directory, task.name)
        except Exception as problem:  # the worker's or git's: this task fails, and the others go on
            error = str(problem) or type(problem).__name__
        if asked:
            return park(work)
        if refused and work.checks < tries and error is None:
            return turn(work, REFUSED.format(paths=", ".join(refused)), refused)
        end(task, "refused" if refused else "done" if error is None else "failed", directory=work.directory,
            turns=work.turns, refused=refused, commit=commit, error=error)

    def answers(name: str) -> tuple:
        """The asks a parked task waits for, once every one of them has an answer; none before."""
        held = tuple(asks.of(name))  # read once: an ask written after this read is for the turn after
        return held if all(ask.answer is not None for ask in held) else ()

    def finished(name: str) -> bool:
        return name in results and results[name].status == "done"

    def route() -> None:
        """Send each open ask that names a task that is done to that task's worker: one turn for one ask."""
        for ask in [ask for name in parked for ask in asks.of(name) if ask.answer is None and ask.id not in sent]:
            if len(running) == cap:
                return
            if finished(ask.to) and all(work.task.name != ask.to for work in running.values()):
                sent.add(ask.id)
                to, directory = named[ask.to], root / ask.to
                work = _Work(to, worker(to, directory), directory, bases[to.name], question=ask)
                running[pool.submit(work.on.send, QUESTION.format(worker=ask.worker, question=ask.question))] = work
                tell(Result(to.name, "answering", directory, asks=(ask,)))

    def answered(work: _Work, future) -> None:
        """Record what a done task's worker answered to the ask it was sent; with no answer, say why."""
        id, why = work.question.id, None
        try:
            ended = future.result()
            if ended.status != "completed":
                why = f"its turn is {ended.status}: {ended.error}"
            elif not (ended.answer or "").strip():
                why = "its turn said nothing"
            else:
                asks.answer(id, ended.answer)
        except Exception as problem:  # the worker's, or an answer someone else gave first
            why = str(problem) or type(problem).__name__
        now = tuple(ask for ask in asks.all() if ask.id == id)
        tell(replace(results[work.task.name], asks=now, error=why and f"no answer to {id} from its turn: {why}"))

    with journal, ThreadPoolExecutor(max_workers=cap) as pool:
        if asks is not None:
            before = [task for task in waiting if asks.of(task.name)]
            if new := [task.name for task in before if task.name not in bases]:
                raise ValueError(f"the asks hold a question under the name of {', '.join(new)}, which the record "
                                 "has not started: give the record a file of asks of its own, or take that line out")
            for task in before:  # it asked in an earlier call: it is parked, and goes on from the answers
                waiting.remove(task)
                park(_Work(task, worker(task, root / task.name), root / task.name, bases[task.name]))
        try:
            while True:
                for name in list(parked):
                    if len(running) == cap:
                        break
                    if ready := answers(name):
                        turn(parked.pop(name), "\n\n".join(ask.prompt() for ask in ready), answers=ready)
                if parked:
                    route()
                for task in [task for task in waiting if all(map(finished, task.after))]:
                    if len(running) == cap:
                        break
                    waiting.remove(task)
                    start(task)
                if not running:
                    break  # nothing runs: what is left waits for an answer, or is after a task that is not done
                for future in wait(running, timeout=POLL if parked else None, return_when=FIRST_COMPLETED).done:
                    check(future)
        except BaseException:
            while wait(running, timeout=POLL).not_done:  # asked again: a turn that has not begun hears no interrupt
                for work in running.values():
                    work.on.interrupt()
            raise
    for name, work in parked.items():
        results[name] = Result(name, "asked", work.directory, work.turns, asks=tuple(asks.of(name)))
    for task in waiting:
        late = [name for name in task.after if not finished(name)]
        results[task.name] = Result(task.name, "waiting", error=f"after {', '.join(late)}, not done")
        tell(results[task.name])
    return {task.name: results[task.name] for task in tasks}


class _Record:
    """The orchestrator's file: one JSON object on each line, for a task that started and for one that ended.

    `read()` locks the file as this call's own, and leaving the `with` block lets it go. The lock goes with its
    process, also one that is killed.
    """

    def __init__(self, file):
        self.file, self.cut, self.held = Path(file), False, None

    def __enter__(self):
        return self

    def __exit__(self, kind, error, trace) -> None:
        self.held.close()  # which lets the lock go

    def read(self, directories: dict[str, Path]) -> tuple[dict[str, Result], dict[str, str]]:
        """The tasks of `directories` the file shows done, as Results, and the commit each started task started
        from. A line that is not a record of one of those tasks is skipped, since a crash can cut the last one."""
        results, bases = {}, {}
        self.held = open(self.file, "a+", encoding="utf-8")  # made now: a record that cannot be written stops the
        try:                                                 # call before it makes a worktree
            if fcntl is not None:
                fcntl.flock(self.held, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except BlockingIOError:
            self.held.close()
            raise OSError(f"another call of run_tasks() holds the record {self.file}") from None
        except OSError:
            pass  # a file system with no locks: nothing fences a second call there
        self.held.seek(0)
        text = self.held.read()
        self.cut = bool(text) and not text.endswith("\n")
        for line in text.splitlines():
            try:
                entry = json.loads(line)
                name, status = entry["task"], entry["status"]
            except (ValueError, KeyError, TypeError):
                continue
            if not isinstance(name, str) or name not in directories:
                continue
            if status == "started" and isinstance(entry.get("base"), str):
                bases[name] = entry["base"]
            elif status == "done" and isinstance(entry.get("commit"), str) and name in bases:
                results[name] = Result(name, "done", directories[name], commit=entry["commit"])
        return results, bases

    def write(self, entry: dict) -> None:
        with open(self.file, "a", encoding="utf-8") as file:
            file.write(("\n" if self.cut else "") + json.dumps(entry) + "\n")  # never onto a line a crash cut
            self.cut = False
            file.flush()
            os.fsync(file.fileno())
