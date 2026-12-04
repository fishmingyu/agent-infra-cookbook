# Worker tasks reference

For the walkthrough, start with
[Several workers on one repository](../phase27-orchestration.md#several-workers-on-one-repository).
The implementation is [tasks.py](../../agent/ext/orchestration/tasks.py); each
worker is a [`Worker`](harness-driver.md).

## Task and read_tasks

`Task(name, prompt, writes=(), after=())` is one change for one worker.
`read_tasks(file)` reads `{"tasks": [{"name", "prompt", "writes", "after"}, ...]}`
and returns the tasks in the file's order. It raises `ConfigError` for:

| In the file | Why |
| --- | --- |
| Anything but that shape, or no file | there is no list of tasks to run |
| A name that is not letters, digits, `-` and `_`, 64 at most, starting with a letter or digit | the name becomes a branch and a directory |
| A name used twice | two tasks would share a branch |
| A task with no prompt | its worker would be asked nothing |
| A `writes` entry that two tasks list | their branches would conflict when merged |
| An `after` that names no task, or tasks that wait for each other | the task could never start |

`writes` entries are `fnmatch` patterns, matched with case, against paths
relative to the repository's root with `/` between parts. `*` also crosses
`/`, so `tests/*` covers `tests/unit/test_a.py`. Two patterns that cover the
same file are not found; only the same entry in two tasks is.

Tasks made in Python are not checked.

## run_tasks

`run_tasks(tasks, repo, root, worker, record, *, cap=2, tries=2, on_change=None)`
returns `{name: Result}` in the order of `tasks`.

| Argument | Default | Contract |
| --- | --- | --- |
| `tasks` | | the tasks, in the order they start as places and `after` allow |
| `repo` | | a git repository; each task starts from the commit it has checked out when the call begins |
| `root` | | the directory under which each task's worktree is made, as `root/<name>` |
| `worker` | | `worker(task, directory)` returns the `Worker` for a task; called once for a task, in the calling thread |
| `record` | | the orchestrator's file, appended to; see [The record](#the-record) |
| `cap` | `2` | how many turns run at once, each on a thread of its own |
| `tries` | `2` | how many turns a task gets before a path outside `writes` refuses it |
| `on_change` | `None` | called with a `Result` when a turn of a task starts and when the task ends, in the calling thread |

For each task, in order:

| Step | With git |
| --- | --- |
| Make the worktree and the branch | `git worktree add -b <name> <root>/<name> <commit>` |
| Merge each task it is `after` | `git merge --no-edit refs/heads/<other>`; on failure the worktree and the branch are removed again |
| Note the starting commit | `git rev-parse HEAD` |
| Send the prompt | the task's prompt, a blank line, and `You may change only these paths: ...` or `You may change no file.` |
| After a completed turn, list what changed | `git add --all`, then `git diff --cached --name-only --no-renames -z <starting commit>` |
| Nothing outside `writes` | `git commit -m <name>` if anything is staged; the task is `done` |
| A path outside `writes` | the next prompt is `These paths are outside what this task may change: ... Undo your changes to them.` |

What it raises:

| Raised | When |
| --- | --- |
| `ValueError` | `cap` or `tries` is below 1 |
| `OSError` | `repo` is not a git repository; the record cannot be read or written |
| whatever `on_change` or `worker` raises, and `KeyboardInterrupt` | at once in the calling thread; the turns that run are interrupted first and waited for |

What a worker's `send()` raises, and what git refuses for one task, fails that
task and no other.

## Result

| Field | Meaning |
| --- | --- |
| `task` | the task's name |
| `status` | `running`, heard by `on_change` alone; `done`, `refused`, `failed` or `waiting` |
| `directory` | the task's worktree; `None` for a task that is `waiting` |
| `turns` | the turns it took in this call; 0 for a task the record showed done |
| `refused` | the paths outside `writes` that its last turn left changed; with `running`, the paths its worker was sent back for |
| `commit` | the commit on its branch once `done` |
| `error` | why it `failed`, or which tasks a `waiting` one is after |

| Status | When |
| --- | --- |
| `done` | a turn completed with nothing changed outside `writes`; a task that changed nothing is done too, at its starting commit |
| `refused` | after `tries` turns a path outside `writes` is still changed; nothing is committed |
| `failed` | a turn ended as anything but `completed`; `send()` raised; git refused the worktree, a merge, the look or the commit |
| `waiting` | a task it is `after` did not get done, so it never started and has no worktree |

## The record

One JSON object on each line, written and synced before the call goes on:

| Line | Written |
| --- | --- |
| `{"task", "status": "started", "base"}` | once the worktree exists; `base` is its starting commit |
| `{"task", "status": "done", "commit", "error": null}` | when the task's commit is made |
| `{"task", "status": "refused" or "failed", "commit": null, "error"}` | when the task ends otherwise |

A later call reads only `started` and `done`. A task with both is returned as
`done` without a turn. A task with `started` alone keeps its worktree and
starting commit and gets `tries` turns again; its worker's log decides which
session it resumes. A line that is cut, or that names a task the call does not
hold, is skipped. A task that is `waiting` has no line.

## changed, outside and add_worktree

`changed(directory, base)` stages everything in the worktree and returns the
sorted paths that differ from the commit `base`. A renamed file is listed
under both names. A file git ignores is not listed.

`outside(paths, writes)` returns the paths no pattern covers.

`add_worktree(repo, directory, branch, start, merge=())` makes the worktree and
returns its starting commit. `git(directory, *arguments)` runs one git command
and raises `OSError` with git's message when it fails.

## The scripted harness

[scripted.py](../../agent/ext/orchestration/scripted.py) takes one more step
for these tests and the example: `{"write": path, "content": text}` replaces a
file under the directory the harness was started in.
