"""The orchestrator as an agent: the task runner, the asks, the merge queue and a conversation, as tools of one model.

The rest of this package is code with no model in it. It starts harnesses, gives each task a worktree, parks a
task whose worker asked and queues the merges, and it is told what the tasks are, what the answers are and which
harness is asked. `Orchestrator` makes that code the tools of an agent, and the agent is the orchestrator: the
`Agent` a person talks to, which takes those decisions.

- `run_tasks(tasks)` runs a list of tasks the model wrote, each in a worktree of its own (tasks.py), and returns
  where each one stands, with the questions of the tasks that are parked.
- `answer(ask, text)` answers one of those questions (ask.py). The next `run_tasks` wakes its task.
- `merge()` puts the branches of the tasks that are done through the merge queue (integrate.py) and returns
  what was merged and what was stopped, and where.
- `send_worker(worker, prompt)` asks one harness the next question of a conversation (conversation.py).

The tools decide nothing. Each checks what the model wrote, calls the function that was there before and returns
its result as JSON. The agent works in the repository itself through a shell, when the caller adds one beside
these tools: `command_tool(choose(), Policy(repo, writable=True, git=True))`. It reaches the person by ending its
run: a question it cannot answer is its answer, and the person's reply is its next run on the same Session. See
docs/phase27-orchestration.md.
"""

import json
import os
from pathlib import Path
from typing import Callable

from agent.errors import ConfigError
from agent.ext.orchestration.ask import Asks
from agent.ext.orchestration.conversation import Conversation
from agent.ext.orchestration.harness import Worker
from agent.ext.orchestration.integrate import Candidate, integrate
from agent.ext.orchestration.tasks import Result, Task, listed_tasks, run_tasks
from agent.messages import truncate_middle
from agent.tools.registry import Tool
from agent.tools.shell.sandbox import Sandbox

PROBLEM_BYTES = 4000  # of what stopped a candidate, such as a check's output, the most one result carries


class Orchestrator:
    """The tools of an orchestrator, over one repository.

        orchestrator = Orchestrator(repo, root, worker, "state/tasks.json", "state/record.jsonl",
                                    asks=asks, check="python -m pytest -q")
        lead = Agent(tools=orchestrator.tools())
        lead.run("Add a travel total and a meals total to the July report.", session=session)

    `repo`, `root`, `worker`, `record`, `cap` and `tries` are `run_tasks()`'s own, and `check`, `review` and
    `sandbox` are `integrate()`'s. `tasks` is a file this class keeps the task list in, in the form `read_tasks()`
    reads: a list given in a later call is added to it, so an Orchestrator made again on the same files goes on
    with the same tasks. `asks` is the file of asks the workers were started with, and `talk` a Conversation.
    A tool is offered only when what it needs was given: `run_tasks` with `worker` and the four around it,
    `answer` with `asks`, `merge` with `check`, `send_worker` with `talk`. `on_task` and `on_candidate` are the
    `on_change` of `run_tasks()` and of `integrate()`: they hear what moves while a tool call runs, which the
    model reads only once the call returns.
    """

    def __init__(self, repo=None, root=None, worker: Callable[[Task, Path], Worker] | None = None, tasks=None,
                 record=None, *, cap: int = 2, tries: int = 2, asks: Asks | None = None, check: str | None = None,
                 review: Callable[[Task, Path], Worker] | None = None, sandbox: Sandbox | None = None,
                 talk: Conversation | None = None, on_task: Callable[[Result], None] | None = None,
                 on_candidate: Callable[[Candidate], None] | None = None):
        self.repo, self.root, self.worker, self.record = repo, root, worker, record
        self.tasks = Path(tasks) if tasks is not None else None
        self.cap, self.tries, self.asks, self.check, self.review = cap, tries, asks, check, review
        self.sandbox, self.talk, self.on_task, self.on_candidate = sandbox, talk, on_task, on_candidate
        self._done: list[Task] = []  # the tasks the last run_tasks returned as done, which merge() queues

    def tools(self) -> list[Tool]:
        """The agent's tools: each of run_tasks, answer, merge and send_worker that this Orchestrator was given
        what it needs for."""
        def schema(properties: dict, required: list[str]) -> dict:
            return {"type": "object", "properties": properties, "required": required, "additionalProperties": False}
        text, names = {"type": "string"}, {"type": "array", "items": {"type": "string"}}
        task = schema({"name": {"type": "string", "description": "Letters, digits, - and _: its branch"},
                       "prompt": {"type": "string", "description": "The complete task: the worker sees only this"},
                       "writes": {**names, "description": "The paths it may change; no two tasks share one"},
                       "after": {**names, "description": "Tasks that must be done first; it starts from their work"}},
                      ["name", "prompt", "writes"])
        tools = [] if self.worker is None else [Tool("run_tasks", (
            "Run tasks on the repository, each given to a worker in a checkout and on a branch of its own, "
            f"{self.cap} at a time. `tasks` adds tasks to the list; leave it out to go on with the list as it is. "
            "A worker that changes a path outside its task's `writes` is sent back, and the task is `refused` if "
            "the path stays changed. Returns each task's status once nothing more can run: `done`, `refused`, "
            "`failed`, `waiting` (a task it is after is not done) or `asked` (its worker asked the questions in "
            "`asks` and waits for the answers). A task that is done is not run again."),
            schema({"tasks": {"type": "array", "items": task}}, []), self.run_tasks)]
        if self.asks is not None:
            tools.append(Tool("answer", (
                "Answer one question a worker asked, by the `ask` id run_tasks returned. The worker goes on from "
                "the answer when you call run_tasks again. If you cannot answer, ask the person and answer once "
                "they have replied."), schema({"ask": text, "text": text}, ["ask", "text"]), self.answer))
        if self.worker is not None and self.check is not None:
            tools.append(Tool("merge", (
                "Bring the branches of the tasks that are done onto one branch, one at a time. Each is reviewed, "
                "merged and checked; one that is stopped goes back to its own worker and is tried again. Returns "
                "each task's status: `merged`, `held` (still stopped at its last try: `found` says where, "
                "`problem` what), `failed` or `waiting`. Nothing is merged into the person's own branch."),
                schema({}, []), self.merge))
        if self.talk is not None:
            workers = list(self.talk.workers)
            tools.append(Tool("send_worker", (
                "Ask one worker the next question of the conversation and return its answer. A worker is sent "
                "the earlier questions and answers it has not seen, so write only the new question."),
                schema({"worker": {"type": "string", "enum": workers}, "prompt": text}, ["worker", "prompt"]),
                self.send_worker))
        return tools

    def run_tasks(self, tasks: list | None = None) -> list[dict]:
        """Add `tasks` to the list, run the list and return where each task stands.

        Raises ValueError for tasks `listed_tasks()` refuses, for a task given again under its name with another
        prompt, `writes` or `after`, and when there is no task yet. Raises what `run_tasks()` raises.
        """
        listed = self._listed()
        if tasks is not None:
            if not isinstance(tasks, list) or not all(isinstance(item, dict) for item in tasks):
                raise ValueError("`tasks` is a list of tasks")
            for item in map(_whole, tasks):
                same = [known for known in listed if known["name"] == item["name"]]
                if same and same[0] != item:
                    raise ValueError(f"task {item['name']} is listed already, with another prompt, writes or "
                                     "after: give a changed task a new name")
                if not same:
                    listed.append(item)
        try:
            checked = listed_tasks(listed, "the task list")
        except ConfigError as error:
            raise ValueError(str(error)) from None
        if not checked:
            raise ValueError("there is no task yet: give `tasks`")
        if tasks is not None:
            self._keep(listed)
        results = run_tasks(checked, self.repo, self.root, self.worker, self.record, cap=self.cap, tries=self.tries,
                            asks=self.asks, on_change=self.on_task)
        self._done = [task for task in checked if results[task.name].status == "done"]
        return [_stands(result) for result in results.values()]

    def answer(self, ask: str, text: str) -> dict:
        """Answer the ask `ask` with `text` and return its id and the task that asked.

        Raises ValueError for an id no ask has, an ask that is answered, and an answer that is not text or is
        empty.
        """
        if not isinstance(text, str) or not text.strip():
            raise ValueError("an answer must be text, not empty")
        try:
            answered = self.asks.answer(ask, text)
        except (KeyError, TypeError):
            open_ = [one.id for one in self.asks.all() if one.answer is None]
            raise ValueError(f"no ask {ask!r}; without an answer: {', '.join(open_) or 'none'}") from None
        return {"ask": answered.id, "task": answered.worker}

    def merge(self) -> list[dict]:
        """Put the tasks the last `run_tasks` returned as done through the merge queue; return where each stands.

        Raises ValueError when no task is done, and what `integrate()` raises.
        """
        if not self._done:
            raise ValueError("no task is done: call run_tasks first")
        results = integrate(self._done, self.repo, self.root, self.worker, self.check, tries=self.tries,
                            review=self.review, sandbox=self.sandbox, on_change=self.on_candidate)
        return [_queued(candidate) for candidate in results.values()]

    def send_worker(self, worker: str, prompt: str) -> dict:
        """Ask `worker` the next question of the conversation; return the turn's number, status and answer.

        Raises ValueError for a name with no worker and a prompt that is not text or is empty, and what
        `Conversation.send()` raises.
        """
        if not isinstance(worker, str) or worker not in self.talk.workers:
            raise ValueError(f"unknown worker: {worker}; choose one of {', '.join(self.talk.workers)}")
        if not isinstance(prompt, str) or not prompt.strip():
            raise ValueError("prompt must be text, not empty")
        turn = self.talk.send(worker, prompt)
        return {"turn": turn.number, "worker": turn.harness, "status": turn.status, "answer": turn.answer}

    def _listed(self) -> list[dict]:
        """The task list the file holds, as JSON holds it; empty before the first task."""
        try:
            return [_whole(item) for item in json.loads(self.tasks.read_text(encoding="utf-8"))["tasks"]]
        except FileNotFoundError:
            return []
        except (ValueError, KeyError, TypeError, AttributeError):
            raise ValueError(f"{self.tasks} holds no list of tasks") from None

    def _keep(self, listed: list[dict]) -> None:
        """Write the task list, whole or not at all."""
        self.tasks.parent.mkdir(parents=True, exist_ok=True)
        draft = self.tasks.with_name(self.tasks.name + ".draft")
        draft.write_text(json.dumps({"tasks": listed}, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        os.replace(draft, self.tasks)


def _whole(item: dict) -> dict:
    """A task as the list keeps it: its four fields, `writes` and `after` empty when not given."""
    return {"name": item.get("name"), "prompt": item.get("prompt"), "writes": item.get("writes", []),
            "after": item.get("after", [])}


def _stands(result: Result) -> dict:
    """A task's Result, as the model reads it: only what is set."""
    shown = {"task": result.task, "status": result.status, "turns": result.turns}
    if result.refused:
        shown["refused"] = list(result.refused)
    if result.error:
        shown["error"] = result.error
    asks = [{"ask": ask.id, "to": ask.to, "question": ask.question} for ask in result.asks if ask.answer is None]
    if asks:
        shown["asks"] = asks
    return shown


def _queued(candidate: Candidate) -> dict:
    """A Candidate, as the model reads it: only what is set, and the problem cut to PROBLEM_BYTES."""
    shown = {"task": candidate.task, "status": candidate.status, "tries": candidate.tries}
    if candidate.found:
        shown["found"] = candidate.found
    if candidate.problem:
        shown["problem"] = truncate_middle(candidate.problem, PROBLEM_BYTES)
    if candidate.error:
        shown["error"] = candidate.error
    return shown
