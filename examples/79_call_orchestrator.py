"""Orchestration, offline: a worker asks the orchestrator a question, ends its turn, and is resumed with the answer.

Three tasks on Kim's repository, one harness at a time. The first worker does not know which currency the travel
total uses. It asks Kim through the orchestrator's `ask` tool, an MCP server its harness was started with, and ends
its turn: its process is gone and its place is free, so the second task starts. That worker asks too, through the
same command as a program in its shell, and the third task runs to its end in the place the two left. Then nothing
runs while Kim reads the two questions in one file. Her answers wake each worker in its own session, with the answer
as the prompt. A scripted harness stands in for the Codex CLI.
"""

import json
from pathlib import Path
import shlex
from tempfile import TemporaryDirectory

from agent.ext.orchestration.ask import Asks
from agent.ext.orchestration.harness import Scripted, Worker
from agent.ext.orchestration.tasks import git, read_tasks, run_tasks

TASKS = [
    {"name": "travel-total", "prompt": "Add travel_total(rows) to travel.py.", "writes": ["travel.py"]},
    {"name": "meals-total", "prompt": "Add meals_total(rows) to meals.py.", "writes": ["meals.py"]},
    {"name": "lodging-total", "prompt": "Add lodging_total(rows) to lodging.py.", "writes": ["lodging.py"]},
]
QUESTIONS = {"travel-total": "Which currency does the travel total use?", "meals-total": "Does a tip count as a meal?"}
ANSWERS = {"travel-total": "US dollars, two decimals.", "meals-total": "Yes, a tip is part of the meal."}
PROGRAM = 'If you cannot settle a question yourself, run `{line} --to NAME "QUESTION"` and end your turn.'
STARTED = {"type": "thread.started", "thread_id": "$session"}
COMPLETED = {"type": "turn.completed", "usage": {"input_tokens": 0, "output_tokens": 0}}


def says(text: str) -> dict:
    return {"type": "item.completed", "item": {"type": "agent_message", "text": text}}


def total(kind: str) -> dict:
    return {"write": f"{kind}.py", "content": f"def {kind}_total(rows):\n    return round(sum(rows), 2)\n"}


def scripts(asks: Asks) -> dict:
    """What each task's scripted harness does, turn by turn: two ask and end the turn, then do the work."""
    tool = asks.mcp("travel-total")  # the entry its harness would be started with
    return {
        "travel-total": [
            [STARTED, {"mcp": [tool["command"], *tool["args"]], "call": "ask",
                       "arguments": {"to": "kim", "question": QUESTIONS["travel-total"]}},
             says("I asked Kim which currency the total uses."), COMPLETED],
            [STARTED, total("travel"), says("travel.py has travel_total(), in dollars with two decimals."), COMPLETED]],
        "meals-total": [
            [STARTED, {"run": [*asks.program("meals-total"), "--to", "kim", QUESTIONS["meals-total"]]},
             says("I asked Kim whether a tip is a meal."), COMPLETED],
            [STARTED, total("meals"), says("meals.py has meals_total(), tips included."), COMPLETED]],
        "lodging-total": [[STARTED, total("lodging"), says("lodging.py has lodging_total()."), COMPLETED]],
    }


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
        (directory / "tasks.json").write_text(json.dumps({"tasks": told}), encoding="utf-8")
        for name, turns in scripts(asks).items():
            (directory / f"{name}.script.json").write_text(json.dumps({"turns": turns}), encoding="utf-8")
        tasks = read_tasks(directory / "tasks.json")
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

        def run() -> str:
            results = run_tasks(tasks, repo, directory / "worktrees", worker, directory / "record.jsonl", cap=1,
                                asks=asks, on_change=show)
            return ", ".join(f"{name} {result.status}" for name, result in results.items())

        print("first run, one harness at a time:")
        print("  ->", run())
        print(f"no harness runs, and {asks.file.name} holds what was asked; Kim answers:")
        for ask in asks.all():
            asks.answer(ask.id, ANSWERS[ask.worker])
            print(f"  {ask.id}: {ANSWERS[ask.worker]}")
        print("second run, on the same record:")
        print("  ->", run())

        log = [json.loads(line) for line in (directory / "travel-total.jsonl").read_text("utf-8").splitlines()]
        launches = [record for record in log if record["record"] == "launch"]
        print(f"travel-total: {len(launches)} turns, the second resumes {launches[1]['resume']} with the prompt:")
        print(f"  {launches[1]['prompt']}")


if __name__ == "__main__":
    main()
