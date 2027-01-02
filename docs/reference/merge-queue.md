# Merge queue reference

For the walkthrough, start with
[A merge queue](../phase27-orchestration.md#a-merge-queue). The implementation
is [integrate.py](../../agent/ext/orchestration/integrate.py); the candidates
are the branches [`run_tasks()`](worker-tasks.md) committed.

## integrate

`integrate(tasks, repo, root, worker, check, *, into="queue", tries=2, review=None, sandbox=None, timeout=60.0, on_change=None)`
returns a `Candidate` for each task, by name.

| Argument | Meaning |
| --- | --- |
| `tasks` | the candidates, in the order they are tried, a task that is `after` another once that one is merged; each has the branch `<name>` and the worktree `root/<name>` |
| `repo`, `root`, `worker` | as given to `run_tasks()`; `worker(task, directory)` is called for a candidate the first time it is sent back |
| `check` | a shell command for [`run_command`](../phase5-safety.md), run in the queue's worktree with that worktree writable |
| `into` | the queue's branch; its worktree is `root/<into>` |
| `tries` | entries into the stations for one candidate in this call |
| `review` | `review(task, directory)`, called for every review; its `Worker` gets one turn with `fresh=True` |
| `sandbox` | the `Sandbox` the check runs in; `None` runs it with none |
| `timeout` | seconds for the check, within the shell tool's `MAX_TIMEOUT` (120) |
| `on_change` | called in this thread with each `Candidate` below |

A call does, in order:

1. Checks `tries`, `timeout` and `into`, and that every task has a branch.
2. Makes the queue's worktree on a new branch at the commit `repo` has checked
   out, writes the file `merge-queue` into the worktree's git directory as its
   mark, and runs the check there. When git or the check fails, cannot be run
   or is stopped, the worktree and the branch are removed again and the call
   raises. When the worktree exists and has the mark, it is reset to its
   branch's commit and its untracked files are removed, except those git
   ignores. If `repo` has a commit checked out that the queue's branch lacks,
   it is merged, checked, and committed when the check passes.
3. For each task, as soon as every task it is `after` is merged: `merged` when
   its own branch has no commit the queue's branch lacks; `failed` when its
   worktree holds changes that are not committed; otherwise up to `tries`
   passes through review, merge and check. A task left over when no more can
   be tried is `waiting`.

The result holds the tasks in the order they were given.

| Raises | When |
| --- | --- |
| `ValueError` | `tries` is below 1; `timeout` is outside `(0, 120]`; a task has the name of the queue's branch; `repo` has the branch `into` checked out |
| `OSError` | a task has no branch; the queue's worktree cannot be made; `root/<into>` exists and is not a worktree on the branch `into` with the queue's mark, such as the worktree of a task of that name; the check fails at the commit the queue starts from; the commit `repo` has checked out conflicts with the queue's branch, or fails the check once merged into it (the message holds the check's output) |
| `KeyboardInterrupt` | Ctrl+C, after the turn or the check that ran was stopped |
| what `on_change` raised | at once, also at a station; the candidate it was called for is not failed, and a merge left uncommitted is dropped by the next call |

Any other error while one candidate is tried, such as git refusing a commit,
ends that candidate as `failed`, with `tries` at the try it happened in.

## Candidate

`Candidate(task, status, tries=0, found="", problem="", commit=None, error=None)`.

| `status` | Heard by `on_change` | Meaning |
| --- | --- | --- |
| `reviewing` | before a reviewer's turn | |
| `checking` | after a merge without conflict that changes only the task's paths, before the check | |
| `back` | before the owner's turn | `found` and `problem` are what it is sent for; `tries` is the try this turn begins |
| `merged` | at the end | `commit` is the queue's commit; `tries` is 0 for a branch that was merged before this call. A candidate whose owner, sent back, left its branch with no commit the queue's branch lacks is `merged` too, with no merge made |
| `held` | at the end | stopped at its last try; `found` and `problem` say by what |
| `failed` | at the end | `error` holds why: a turn that did not complete, a reviewer that changed a file or whose answer begins with neither word, a worktree that is not on the task's branch or has changes that are not committed, or git's message |
| `waiting` | at the end | `error` names the tasks it is after that are not merged |

| `found` | `problem` | The owner's prompt |
| --- | --- | --- |
| `review` | the reviewer's answer | `A reviewer read your branch and does not approve it:`, the answer, `Change what it names.` |
| `merge` | the paths that conflict, separated by `, ` | `Your branch does not merge into the branch <into>. These paths conflict: <paths>. Merge <into> into your branch and resolve them.` |
| `check` | the check's standard output, then its standard error, each as the shell tool cut it; after a timeout, `It did not end in <n> seconds.` first; `It exited with code <n> and printed nothing.` when both are empty | `With your branch merged into the branch <into>, <check> fails:`, the output, `The branch <into> holds what was merged before yours. Fix your part of it.` |
| `writes` | the paths the merge changes outside the task's `writes`, separated by `, ` | `These paths are outside what this task may change: <paths>. Undo your changes to them.` |

## The reviewer's prompt

```text
Review the branch <name>, which is checked out here. Its task was:

<the task's prompt>

`git diff <commit>` shows what the branch changed. Change no file. Begin your answer with the word approve or the word reject, then give your reasons.
```

`<commit>` is the commit the branch shares with the queue's branch. The answer
is read without the space around it, without any of ``*_#>`"'`` before its
first word, and in any case: it approves when it begins with `approve` and
rejects when it begins with `reject`. Before the turn, a worktree that is not
on the task's branch, or one with changes that are not committed, fails the
candidate. After the turn, also one that Ctrl+C ended, a branch that is no
longer on the commit it was on is put back there with `git update-ref`. A
worktree the reviewer left on another branch fails the candidate, and
`changed()` compares the worktree with the commit the branch was on: what the
reviewer committed or edited stays in the worktree, not committed, and fails
the candidate in this call and the next.

## What git holds

| Step | Git command | In |
| --- | --- | --- |
| Start a candidate's merge | `reset --hard` and `clean --force -d`, then `merge --no-ff --no-commit refs/heads/<name>` | the queue's worktree |
| A conflict | `diff --name-only --diff-filter=U -z`, then the reset and clean | the queue's worktree |
| The paths the merge changes | `diff --cached --name-only --no-renames -z HEAD`; the reset and clean when one is outside `writes` | the queue's worktree |
| The check passed | `commit --no-edit` | the queue's worktree |
| The check failed | the reset and clean | the queue's worktree |
| After the owner's turn | `add --all` and `commit -m <name>` when anything changed | the candidate's worktree |
| Is it merged? | `rev-list --count refs/heads/<into>..refs/heads/<name>` is 0 | the repository |
| Is the worktree the queue's? | `rev-parse --git-path merge-queue` names a file that exists | the queue's worktree |

Branches are named in full, so a tag with a task's name is never taken for its
branch. Every commit is made with the repository's own git identity,
configuration and hooks; a commit a hook refuses fails its candidate.
