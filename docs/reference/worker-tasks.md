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

`listed_tasks(listed, file)` makes the same checks on a list that is already
read, such as the one a model wrote as a
[tool's arguments](orchestrator-agent.md#run_tasks); `file` names the list in the
errors. Tasks made in Python are not checked.

## run_tasks

`run_tasks(tasks, repo, root, worker, record, *, cap=2, tries=2, asks=None, on_change=None)`
returns `{name: Result}` in the order of `tasks`.

| Argument | Default | Contract |
| --- | --- | --- |
| `tasks` | | the tasks, in the order they start as slots and `after` allow |
| `repo` | | a git repository; each task starts from the commit it has checked out when the call begins |
| `root` | | the directory under which each task's worktree is made, as `root/<name>`; a relative one is read from the directory of the call |
| `worker` | | `worker(task, directory)` returns the `Worker` for a task; called once for a task, and once more for each question its worker is sent, in the calling thread |
| `record` | | the orchestrator's file, appended to; see [The record](#the-record) |
| `cap` | `2` | how many turns run at once, each on a thread of its own |
| `tries` | `2` | how many times a task's paths are compared before a path outside `writes` refuses it |
| `asks` | `None` | an [`Asks`](worker-asks.md); with it a task whose worker asked is parked until its answers are there, and an ask whose `to` names a task that is done is sent to that task's worker. While a task is parked the file is read again every 0.1 seconds |
| `on_change` | `None` | called with a `Result` when a turn of a task starts, when a task is parked and when it ends, in the calling thread. The `asks` of an `asked` Result can hold one that is answered and not yet sent: answer those whose `answer` is `None` |

For each task, in order:

| Step | With git |
| --- | --- |
| Make the worktree and the branch | `git worktree add -b <name> <root>/<name> <commit>`; a branch of that name, or a directory there that holds anything, fails the task and is left as it is |
| Merge each task it is `after` | `git merge --no-edit refs/heads/<other>`; when this or the step before fails or is stopped, the worktree and the branch are removed again |
| Note the starting commit | `git rev-parse HEAD` |
| Send the prompt | the task's prompt, a blank line, and `You may change only these paths: ...` or `You may change no file.` |
| After a completed turn, with `asks` | mark the answers the turn was sent as delivered; a worker with an ask still not delivered parks its task, and the steps below wait |
| List what changed | `git diff --name-only --no-renames -z <starting commit>` and `git ls-files --others --exclude-standard -z`; nothing is staged |
| Nothing outside `writes` | `git add --all` and `git commit -m <name>` if anything changed; the task is `done`. A worktree that is no longer on the task's branch fails the task |
| A path outside `writes` | the next prompt is `These paths are outside what this task may change: ... Undo your changes to them.` |

What it raises:

| Raised | When |
| --- | --- |
| `ValueError` | `cap` or `tries` is below 1; `asks` hold a question under the name of a task the record has not started: the file is another record's, or a worker asked under another task's name. Give the record a file of asks of its own, or take that line out |
| `OSError` | `repo` is not a git repository; the record cannot be read or written, or another call holds it, which is found before any worktree is made |
| whatever `on_change` or `worker` raises, and `KeyboardInterrupt` | at once in the calling thread; the turns that run are interrupted first and waited for |

What a worker's `send()` raises, and what git refuses for one task, fails that
task and no other.

## Result

| Field | Meaning |
| --- | --- |
| `task` | the task's name |
| `status` | `running` or `answering`, heard by `on_change` alone; `done`, `refused`, `failed`, `asked` or `waiting` |
| `directory` | the task's worktree; `None` for a task that is `waiting` |
| `turns` | the turns it took in this call; 0 for a task the record showed done |
| `refused` | the paths outside `writes` that its last turn left changed; with `running`, the paths its worker was sent back for |
| `commit` | the commit on its branch once `done` |
| `error` | why it `failed`, or which tasks a `waiting` one is after; on the `done` that `on_change` hears after `answering`, why the turn left the question without an answer |
| `asks` | the asks an `asked` task waits for; with `running`, the asks whose answers the turn was sent; with `answering`, the question its worker is sent, and on the `done` after it the same question as it then stands |

| Status | When |
| --- | --- |
| `done` | a turn completed with nothing changed outside `writes`; a task that changed nothing is done too, at its starting commit |
| `refused` | after `tries` looks a path outside `writes` is still changed; the orchestrator commits nothing |
| `failed` | a turn ended as anything but `completed`; `send()` raised; git refused the worktree, a merge, the look or the commit; the worktree is on another branch |
| `asked` | its worker asked a question that has no answer, and nothing else can run; see [Worker asks](worker-asks.md) |
| `waiting` | a task it is `after` did not get done, so it never started and has no worktree |

## A question for another task's worker

With `asks`, an open ask of a parked task whose `to` is the name of a task
that is done is sent to that task's worker when a slot is free, before a new
task starts: the prompt is `The worker <worker> asks you: <question>`,
followed by `Answer in your reply. Change no file.`, and the turn resumes the
worker's session. One question is one turn, and a worker answers one at a
time.

| The turn | Then |
| --- | --- |
| completes with an answer | `asks.answer()` records it, and the task that asked wakes as from any answer |
| completes with no text, ends as anything else, or `send()` raises | the ask stays open; `on_change` hears the task as `done` with `error` |
| completes after someone else answered | the first answer stands, and `error` says so |

An ask is sent once in a call; a later call sends an open one again. The
turn counts in neither task's `turns`. Nothing compares or commits what it
changes, and the returned `Result` of the task that answered is unchanged.

## The record

One JSON object on each line, written and synced before the call goes on:

| Line | Written |
| --- | --- |
| `{"task", "status": "started", "base"}` | once the worktree exists; `base` is its starting commit |
| `{"task", "status": "done", "commit", "error": null}` | when the task's commit is made |
| `{"task", "status": "refused" or "failed", "commit": null, "error"}` | when the task ends otherwise |

A later call reads only `started` and `done`. A task with both is returned as
`done` without a turn. A task with `started` alone keeps its worktree and
starting commit and gets `tries` looks again; its worker's log decides which
session it resumes. With `asks`, a started task that has an ask not delivered
is not sent its prompt again: it is parked when the call begins, which
`on_change` hears, and stays `asked` with no turn or goes on from its answers
before any new task starts. A line that is cut, or that names a task the call does not hold,
is skipped, and the next line is written on a line of its own. A task that is
`waiting` has no line, and `asked` is not written: the file of asks shows it.

The record is opened for appending when the call begins, so it exists from
then on. It is locked with `flock` from then until the call returns or
raises: a second call on the same file raises `OSError`. The lock ends with
its process. On a file system that has no locks the record is not locked.

## changed, outside and add_worktree

`changed(directory, base)` returns the sorted paths in the worktree that
differ from the commit `base`, and stages nothing. A renamed file is listed
under both names. A file git ignores is not listed.

`outside(paths, writes)` returns the paths that no entry covers. An entry
covers the path of the same name and every path it matches as a pattern, so a
name with `[` in it still covers itself.

`commit_all(directory, branch)` commits what the worktree holds, when anything
changed, and returns the branch's commit. It raises `OSError` when the
worktree is on another branch.

`add_worktree(repo, directory, branch, start, merge=())` makes the worktree and
returns its starting commit. It raises `OSError` before it makes anything when
the branch exists or the directory holds anything; when git fails after that or
is stopped, `remove_worktree(repo, directory, branch)` removes both again.
`git(directory, *arguments)` runs one git command and raises `OSError` with
git's message when it fails.

## The scripted harness

[scripted.py](../../agent/ext/orchestration/scripted.py) stands in for a
harness that edits files, runs commands and calls an MCP tool, with the steps
`write`, `run` and `mcp` of [its table](harness-driver.md#the-scripted-harness).
