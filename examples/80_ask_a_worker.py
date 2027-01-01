"""Orchestration, offline: a worker asks another worker, and the orchestrator carries the question and the answer.

Two tasks on Kim's repository. The second, the report, is after the travel total and does not know what
`travel_total()` returns. Its worker asks the worker that wrote it, by the name of that task, and ends its turn. No
harness talks to another: the question is a line in the orchestrator's file of asks. The travel total is done, so
the orchestrator sends its worker the question as one more turn in its session, records what it answers, and wakes
the report's worker with that answer as its prompt. A scripted harness stands in for the Codex CLI.
"""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from agent.ext.orchestration.ask import Asks
from agent.ext.orchestration.harness import Scripted, Worker
from agent.ext.orchestration.tasks import git, read_tasks, run_tasks

TASKS = [
    {"name": "travel-total", "prompt": "Add travel_total(rows) in travel/, with its tests.",
     "writes": ["travel/*", "tests/test_travel.py"]},
    {"name": "report", "prompt": "Print the travel total in report.py. travel/ is the worker travel-total's.",
     "writes": ["report.py"], "after": ["travel-total"]},
]
QUESTION = "Does travel_total() return dollars or cents?"
STARTED = {"type": "thread.started", "thread_id": "$session"}
COMPLETED = {"type": "turn.completed", "usage": {"input_tokens": 0, "output_tokens": 0}}


def says(text: str) -> dict:
    return {"type": "item.completed", "item": {"type": "agent_message", "text": text}}


def scripts(asks: Asks) -> dict:
    """What each task's scripted harness does, turn by turn: the report asks first, the travel total answers second."""
    tool = asks.mcp("report")  # the entry its harness would be started with
    return {
        "travel-total": [
            [STARTED, {"write": "travel/total.py",
                       "content": "def travel_total(rows):\n    return round(sum(rows), 2)\n"},
             {"write": "tests/test_travel.py", "content": "from travel.total import travel_total\n\n\n"
                                                         "def test_travel_total():\n"
                                                         "    assert travel_total([1.5, 2]) == 3.5\n"},
             says("travel/ has travel_total(), with its test."), COMPLETED],
            [STARTED, says("Dollars, rounded to two decimals."), COMPLETED]],
        "report": [
            [STARTED, {"mcp": [tool["command"], *tool["args"]], "call": "ask",
                       "arguments": {"to": "travel-total", "question": QUESTION}},
             says("I asked travel-total what its total returns."), COMPLETED],
            [STARTED, {"write": "report.py", "content": "from travel.total import travel_total\n\nROWS = []\n"
                                                        "print(f\"${travel_total(ROWS):.2f}\")\n"},
             says("report.py prints the total in dollars."), COMPLETED]],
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
        (directory / "tasks.json").write_text(json.dumps({"tasks": TASKS}), encoding="utf-8")
        for name, turns in scripts(asks).items():
            (directory / f"{name}.script.json").write_text(json.dumps({"turns": turns}), encoding="utf-8")

        def worker(task, worktree):
            return Worker(Scripted(directory / f"{task.name}.script.json", directory / "sessions"), worktree,
                          directory / f"{task.name}.jsonl")

        def show(result):
            if result.status == "asked":
                for ask in result.asks:
                    print(f"  {result.task} asked {ask.to} and ended its turn ({ask.id}): {ask.question}")
            elif result.status == "answering":
                print(f"  send {result.task} the question {result.asks[0].id}, a turn in its session")
            elif result.status == "done" and result.asks:  # the turn that was sent a question has ended
                print(f"  {result.task} answered {result.asks[0].id}: {result.asks[0].answer}")
            elif result.status != "running":
                print(f"  {result.status} {result.task}")
            elif result.asks:
                print(f"  wake {result.task} in its session, with the answer to {result.asks[0].id}")
            else:
                print(f"  start {result.task}")

        print("report is after travel-total and may ask its worker; one call, one harness at a time:")
        results = run_tasks(read_tasks(directory / "tasks.json"), repo, directory / "worktrees", worker,
                            directory / "record.jsonl", cap=1, asks=asks, on_change=show)
        print("  ->", ", ".join(f"{name} {result.status}" for name, result in results.items()))

        log = [json.loads(line) for line in (directory / "travel-total.jsonl").read_text("utf-8").splitlines()]
        launches = [record for record in log if record["record"] == "launch"]
        print(f"travel-total: {len(launches)} turns, the second resumes {launches[1]['resume']} with the prompt:")
        for line in filter(None, launches[1]["prompt"].splitlines()):
            print(f"  {line}")
        print("asks.jsonl:")
        for line in asks.file.read_text(encoding="utf-8").splitlines():
            print(f"  {line}")


if __name__ == "__main__":
    main()
