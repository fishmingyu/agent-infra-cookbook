"""Orchestration, offline: a worker asks a question and ends its turn, the orchestrator passes it to Kim, and
her answer resumes the worker.

Kim asks for three totals in one sentence, and the orchestrator, an agent, writes three tasks and calls `run_tasks`,
one harness at a time. The first worker does not know which currency the travel total uses. It asks Kim through the
orchestrator's `ask` tool, an MCP server its harness was started with, and ends its turn: its process is gone and
its place is free, so the second task starts. That worker asks too, through the same command as a program in its
shell, and the third task runs to its end in the place the two left. `run_tasks` returns the two questions to the
agent. Nothing it was told answers them, so it ends its run with them, and no process runs while Kim reads. Her
reply is the agent's next run on the same Session: it calls `answer` for each question and `run_tasks` again, and
each worker is woken in its own session with the answer as the prompt. A scripted model stands in for the agent's
model and a scripted harness for the Codex CLI.
"""

import json
from pathlib import Path
import shlex
from tempfile import TemporaryDirectory

from agent import Agent, JSONSession, ScriptedClient
from agent.ext.orchestration.ask import Asks
from agent.ext.orchestration.harness import Scripted, Worker
from agent.ext.orchestration.orchestrator import Orchestrator
from agent.ext.orchestration.tasks import git
from agent.loop import Hook
from examples._offline import sequence_chat

SAID = "Add totals for travel, meals and lodging to the July report."

# Each task may write its directory and its tests.
TASKS = [{"name": f"{kind}-total", "prompt": f"Add {kind}_total(rows) in {kind}/, with its tests.",
          "writes": [f"{kind}/*", f"tests/test_{kind}.py"]} for kind in ("travel", "meals", "lodging")]
QUESTIONS = {"travel-total": "Which currency does the travel total use?", "meals-total": "Does a tip count as a meal?"}
ANSWERS = {"travel-total": "US dollars, two decimals.", "meals-total": "Yes, a tip is part of the meal."}
# What Kim replies, and what the scripted model says to her at the end of its two runs.
REPLIED = "US dollars, two decimals. And yes, a tip is part of a meal."
PASSED = ("lodging-total is done. Two workers wait for your answer. travel-total: " + QUESTIONS["travel-total"]
          + " meals-total: " + QUESTIONS["meals-total"])
TOLD = "The three tasks are done, each on a branch of its own."
PROGRAM = 'If you cannot settle a question yourself, run `{line} --to NAME "QUESTION"` and end your turn.'
STARTED = {"type": "thread.started", "thread_id": "$session"}
COMPLETED = {"type": "turn.completed", "usage": {"input_tokens": 0, "output_tokens": 0}}


def says(text: str) -> dict:
    return {"type": "item.completed", "item": {"type": "agent_message", "text": text}}


def total(kind: str) -> dict:
    return {"write": f"{kind}/total.py", "content": f"def {kind}_total(rows):\n    return round(sum(rows), 2)\n"}


def test(kind: str) -> dict:
    return {"write": f"tests/test_{kind}.py", "content": f"from {kind}.total import {kind}_total\n\n\n"
            f"def test_{kind}_total():\n    assert {kind}_total([1.5, 2.25]) == 3.75\n"}


def scripts(asks: Asks) -> dict:
    """What each task's scripted harness does, turn by turn: two ask and end the turn, then do the work."""
    tool = asks.mcp("travel-total")  # the entry its harness would be started with
    return {
        "travel-total": [
            [STARTED, {"mcp": [tool["command"], *tool["args"]], "call": "ask",
                       "arguments": {"to": "kim", "question": QUESTIONS["travel-total"]}},
             says("I asked Kim which currency the total uses."), COMPLETED],
            [STARTED, total("travel"), test("travel"),
             says("travel/ has travel_total(), in dollars with two decimals."), COMPLETED]],
        "meals-total": [
            [STARTED, {"run": [*asks.program("meals-total"), "--to", "kim", QUESTIONS["meals-total"]]},
             says("I asked Kim whether a tip is a meal."), COMPLETED],
            [STARTED, total("meals"), test("meals"), says("meals/ has meals_total(), tips included."), COMPLETED]],
        "lodging-total": [[STARTED, total("lodging"), test("lodging"), says("lodging/ has lodging_total()."),
                           COMPLETED]],
    }


class Trace(Hook):
    """Prints each tool call of the agent, and what run_tasks returns to it."""

    def before_tool(self, name, arguments, request):
        if name == "answer":
            print(f"the agent calls answer for {arguments['ask']}: {arguments['text']}")
        elif "tasks" in arguments:
            print(f"the agent calls run_tasks with {len(arguments['tasks'])} tasks, one harness at a time:")
        else:
            print("the agent calls run_tasks again, with no new task:")

    def after_tool(self, call, message, request):
        if call["function"]["name"] == "run_tasks":
            print("  ->", ", ".join(f"{task['task']} {task['status']}" for task in json.loads(message["content"])))
        return message


def repository(directory: Path) -> Path:
    repo = directory / "july"
    repo.mkdir()
    git(repo, "init", "--quiet", "--initial-branch", "main")
    for name, value in (("user.name", "Kim"), ("user.email", "kim@example.com"), ("commit.gpgsign", "false")):
        git(repo, "config", name, value)
    (repo / "report.py").write_text("ROWS = []\n", encoding="utf-8")
    git(repo, "add", "--all")
    git(repo, "commit", "--quiet", "-m", "the July report")
    return repo


def main():
    with TemporaryDirectory() as directory:
        directory = Path(directory).resolve()
        repo, asks = repository(directory), Asks(directory / "asks.jsonl")
        line = shlex.join(asks.program("meals-total"))  # a harness with no MCP server is told the program instead
        told = [{**task, "prompt": f"{task['prompt']}\n\n{PROGRAM.format(line=line)}"}
                if task["name"] == "meals-total" else task for task in TASKS]
        for name, turns in scripts(asks).items():
            (directory / f"{name}.script.json").write_text(json.dumps({"turns": turns}), encoding="utf-8")
        print("travel-total can call the MCP tool ask; meals-total can run the program ask.py in its shell")

        def worker(task, worktree):
            return Worker(Scripted(directory / f"{task.name}.script.json", directory / "sessions"), worktree,
                          directory / f"{task.name}.jsonl")

        def show(result):
            if result.status == "asked":
                for ask in (ask for ask in result.asks if ask.answer is None):  # the others wait to be sent
                    print(f"  {result.task} asked {ask.to} and ended its turn ({ask.id}): {ask.question}")
            elif result.status != "running":
                print(f"  {result.status} {result.task}")
            elif result.asks:
                print(f"  wake {result.task} in its session, with the answer to {result.asks[0].id}")
            else:
                print(f"  start {result.task}")

        orchestrator = Orchestrator(repo, directory / "worktrees", worker, directory / "tasks.json",
                                    directory / "record.jsonl", cap=1, asks=asks, on_task=show)
        # The scripted model's replies: the tasks, the questions passed to Kim, her answers by their ids, the end.
        answers = [("answer", {"ask": f"{name}-1", "text": text}) for name, text in ANSWERS.items()]
        model = ScriptedClient(sequence_chat([[("run_tasks", {"tasks": told})], PASSED,
                                              answers, [("run_tasks", {})], TOLD]))
        lead = Agent(model="offline", client=model, tools=orchestrator.tools(), hooks=[Trace()], compact_at=None)
        session = JSONSession()  # the agent's own: Kim's reply is its next run on it

        print("Kim:", SAID)
        passed = lead.run(SAID, session=session).content
        print("the agent:", passed)
        print(f"no harness runs, and {asks.file.name} holds what was asked; Kim answers:")
        print("Kim:", REPLIED)
        told_kim = lead.run(REPLIED, session=session).content
        print("the agent:", told_kim)

        log = [json.loads(line) for line in (directory / "travel-total.jsonl").read_text("utf-8").splitlines()]
        launches = [record for record in log if record["record"] == "launch"]
        print(f"travel-total: {len(launches)} turns, the second resumes {launches[1]['resume']} with the prompt:")
        print(f"  {launches[1]['prompt']}")


if __name__ == "__main__":
    main()
