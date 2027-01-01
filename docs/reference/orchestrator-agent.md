# Orchestrator agent reference

For the walkthrough, start with
[The orchestrator as an agent](../phase27-orchestration.md#the-orchestrator-as-an-agent).
The implementation is
[orchestrator.py](../../agent/ext/orchestration/orchestrator.py). Each tool
calls a function that has a reference of its own:
[`run_tasks()`](worker-tasks.md), [`Asks`](worker-asks.md),
[`integrate()`](merge-queue.md) and [`Conversation`](harness-conversation.md).

## Orchestrator

`Orchestrator(repo=None, root=None, worker=None, tasks=None, record=None, *, cap=2, tries=2, asks=None, check=None, review=None, sandbox=None, talk=None, on_task=None, on_candidate=None)`

| Argument | Meaning |
| --- | --- |
| `repo`, `root`, `worker`, `record`, `cap`, `tries` | as `run_tasks()` takes them; `tries` is also the queue's. Without `worker` no `run_tasks` and no `merge` tool is offered |
| `tasks` | a file the task list is kept in, as `{"tasks": [...]}`; made with its directory on the first list |
| `asks` | the `Asks` the workers were started with; without it no `answer` tool is offered and no task is parked |
| `check`, `review`, `sandbox` | as `integrate()` takes them; without `check` no `merge` tool is offered |
| `talk` | a `Conversation`; without it no `send_worker` tool is offered. `Orchestrator(talk=talk)` offers that tool alone |
| `on_task`, `on_candidate` | the `on_change` of `run_tasks()` and of `integrate()`: each hears what moves while a tool call runs, which the model reads only when the call returns |

`tools()` returns the `Tool`s for the lead `Agent`, in the order below.
Arguments come from the model, so each tool checks them; a refused call is
the tool's error, which the model reads, and changes nothing.

None of them lets the model read or edit the repository itself. For that the
caller adds a shell to the list: `Agent(tools=[*orchestrator.tools(),
command_tool(choose(), Policy(repo, writable=True, git=True))])`, as
[A shell for the orchestrator](../phase27-orchestration.md#a-shell-for-the-orchestrator)
describes.

## run_tasks

| Argument | Meaning |
| --- | --- |
| `tasks` | optional: a list of `{"name", "prompt", "writes", "after"}`, with `after` optional |

A call does, in order:

1. Reads the list the file holds. A task given under a new name is added. A
   task given again under its name must have the same prompt, `writes` and
   `after`.
2. Checks the whole list as `read_tasks()` checks a file.
3. Writes the file, when `tasks` was given: to a draft beside it, then renamed
   over it.
4. Calls `run_tasks()` with the list, the record and `asks`, and waits for it.

It returns a list with one entry for each task, in the list's order:

| Field | Set |
| --- | --- |
| `task`, `status`, `turns` | always; `turns` counts this call's |
| `refused` | the paths outside `writes` the last turn left changed |
| `error` | why a task is `failed` or `waiting` |
| `asks` | for an `asked` task, each question with no answer: `ask` (its id), `to` and `question` |

| Refused with | When |
| --- | --- |
| `` `tasks` is a list of tasks `` | `tasks` is not a list of objects |
| `task <name> is listed already, ...` | a known name with another prompt, `writes` or `after` |
| what `read_tasks()` says of a file | a name that is no branch, an empty prompt, a path with two owners, an `after` that names no task or closes a circle |
| `there is no task yet: give \`tasks\`` | the list is empty |

What `run_tasks()` raises, such as `OSError` for a record another call holds,
is the tool's error too.

## answer

| Argument | Meaning |
| --- | --- |
| `ask` | the id of an ask, as `run_tasks` returned it |
| `text` | the answer, not empty |

It calls `Asks.answer()` and returns `{"ask", "task"}`, the task being the one
that asked. It starts no turn: the next `run_tasks` call sends the answer.
An id no ask has is refused with the ids that have no answer; an ask that is
answered is refused as `Asks.answer()` refuses it.

## merge

It takes no argument. It calls `integrate()` with the tasks the last
`run_tasks` call returned as `done`, and returns one entry for each:

| Field | Set |
| --- | --- |
| `task`, `status`, `tries` | always |
| `found` | the station that stopped it last: `review`, `merge`, `writes` or `check` |
| `problem` | what was found there, cut in the middle to `PROBLEM_BYTES` (4000) |
| `error` | why a candidate is `failed` or `waiting` |

With no task done, it is refused with `no task is done: call run_tasks first`.

## send_worker

| Argument | Meaning |
| --- | --- |
| `worker` | a name of `talk.workers` |
| `prompt` | the next question, not empty |

It calls `Conversation.send()` and returns `{"turn", "worker", "status", "answer"}`;
`answer` is null for a turn that did not complete.
