"""Orchestration, offline: Kim asks in one sentence, and the orchestrator turns it into four tasks, each for
a worker in a worktree of its own, two workers at a time.

Kim wants three totals and an export added to the July report. The orchestrator is an agent, an `Agent` of this
cookbook: it writes the four tasks, each naming the paths its worker may write, a directory and its tests, and calls
its tool `run_tasks` with them. The tool is code with no model in it. It does the rest, and decides nothing: it gives
each task a git worktree on a branch of its own, starts at most two harnesses at once, and after each turn compares
the files that changed with the paths the task allowed. One worker also edits FORMAT.md and gets the task back; the last task waits for the
other three and starts from their branches merged. The agent reads where each task stands and tells Kim. A scripted
model stands in for the agent's model and a scripted harness for the Codex CLI, so the example needs git and
nothing else, and prints the same lines every time.
"""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient
from agent.ext.orchestration.harness import Scripted, Worker
from agent.ext.orchestration.orchestrator import Orchestrator
from agent.ext.orchestration.tasks import git, read_tasks, run_tasks
from agent.loop import Hook
from examples._offline import sequence_chat

CAP = 2
SAID = "Add totals for travel, meals and lodging, and an export."
FORMAT = "| column | holds |\n| --- | --- |\n| amount | dollars, two decimals |\n| kind | travel, meals or lodging |\n"
TASKS = [
    {"name": f"{kind}-total", "prompt": f"Add {kind}_total(rows) in {kind}/, with its tests.",
     "writes": [f"{kind}/*", f"tests/test_{kind}.py"]} for kind in ("travel", "meals", "lodging")
] + [
    {"name": "export", "prompt": "Add export/, which prints the three totals, with its tests.",
     "writes": ["export/*", "tests/test_export.py"], "after": ["travel-total", "meals-total", "lodging-total"]},
]
# What the scripted model answers once run_tasks has returned: no more than the tool's result says.
TOLD = "The four tasks are done, each on a branch of its own. meals-total took two turns, the others one."
STARTED = {"type": "thread.started", "thread_id": "$session"}
COMPLETED = {"type": "turn.completed", "usage": {"input_tokens": 0, "output_tokens": 0}}


def says(text: str) -> dict:
    return {"type": "item.completed", "item": {"type": "agent_message", "text": text}}


def total(kind: str) -> dict:
    return {"write": f"{kind}/total.py", "content": f"def {kind}_total(rows):\n"
            f"    return sum(row['amount'] for row in rows if row['kind'] == '{kind}')\n"}


def test(kind: str) -> dict:
    return {"write": f"tests/test_{kind}.py", "content": f"from {kind}.total import {kind}_total\n\n\n"
            f"def test_{kind}_total():\n    assert {kind}_total([{{'kind': '{kind}', 'amount': 2}}]) == 2\n"}


# What each task's scripted harness does, turn by turn. An "until" step waits for a file the example makes when
# another task gets that far, so the four run in the same order every time.
SCRIPTS = {
    "travel-total": [[STARTED, total("travel"), test("travel"), says("travel/ has travel_total(), with its test."),
                      COMPLETED]],
    "meals-total": [
        [STARTED, {"until": "travel-total.done"}, total("meals"), test("meals"),
         {"write": "FORMAT.md", "content": FORMAT.replace("amount", "cost")},  # not its file
         says("meals/ is written, and FORMAT.md now says cost."), COMPLETED],
        [STARTED, {"until": "lodging-total.done"}, {"write": "FORMAT.md", "content": FORMAT},
         says("FORMAT.md is as it was."), COMPLETED]],
    "lodging-total": [[STARTED, {"until": "meals-total.back"}, total("lodging"), test("lodging"),
                       says("lodging/ has lodging_total(), with its test."), COMPLETED]],
    "export": [[STARTED, {"write": "export/totals.py", "content": "from travel.total import travel_total\n"},
                {"write": "tests/test_export.py", "content": "from export.totals import travel_total\n"},
                says("export/ prints the three totals, with its test."), COMPLETED]],
}


class Trace(Hook):
    """Prints the agent's call of run_tasks, and what the tool returns to it."""

    def before_tool(self, name, arguments, request):
        print(f"the agent calls {name} with {len(arguments['tasks'])} tasks:")
        for task in arguments["tasks"]:
            print(f"task {task['name']}: writes {', '.join(task['writes'])}"
                  + (f"; after {', '.join(task['after'])}" if task.get("after") else ""))

    def after_tool(self, call, message, request):
        returned = [f"{task['task']} {task['status']} in {task['turns']} turn{'s' if task['turns'] > 1 else ''}"
                    for task in json.loads(message["content"])]
        print(f"{call['function']['name']} returns:", ", ".join(returned))
        return message


def repository(directory: Path) -> Path:
    """Kim's repository: the report, and the contract every task reads."""
    repo = directory / "july"
    repo.mkdir()
    git(repo, "init", "--quiet", "--initial-branch", "main")
    for name, value in (("user.name", "Kim"), ("user.email", "kim@example.com"), ("commit.gpgsign", "false")):
        git(repo, "config", name, value)
    (repo / "FORMAT.md").write_text(FORMAT, encoding="utf-8")
    (repo / "report.py").write_text("ROWS = []\n", encoding="utf-8")
    git(repo, "add", "--all")
    git(repo, "commit", "--quiet", "-m", "the July report")
    return repo


def main():
    with TemporaryDirectory() as directory:
        directory = Path(directory).resolve()
        repo, sessions = repository(directory), directory / "sessions"
        sessions.mkdir()
        for name, turns in SCRIPTS.items():
            (directory / f"{name}.script.json").write_text(json.dumps({"turns": turns}), encoding="utf-8")

        def worker(task, worktree):
            return Worker(Scripted(directory / f"{task.name}.script.json", sessions), worktree,
                          directory / f"{task.name}.jsonl")

        running = set()

        def show(result):
            if result.status == "running" and result.turns == 1:
                running.add(result.task)
                where = result.directory.relative_to(directory)
                print(f"start {result.task} in {where}, on branch {result.task}: {len(running)} of {CAP} running")
            elif result.status == "running":
                print(f"back to {result.task}: it changed {', '.join(result.refused)}, outside what its task may write")
                (sessions / f"{result.task}.back").touch()
            elif result.status == "done":
                running.discard(result.task)
                files = git(result.directory, "show", "--name-only", "--format=", result.commit)
                print(f"done {result.task} in {result.turns} turn{'s' if result.turns > 1 else ''}: "
                      f"{', '.join(files.splitlines())} committed on its branch")
                (sessions / f"{result.task}.done").touch()
            else:
                running.discard(result.task)
                print(f"{result.status} {result.task}: {result.error or ', '.join(result.refused)}")

        # The orchestrator: an agent whose tools are the functions that run the workers.
        orchestrator = Orchestrator(repo, directory / "worktrees", worker, directory / "tasks.json",
                                    directory / "record.jsonl", cap=CAP, on_task=show)
        model = ScriptedClient(sequence_chat([[("run_tasks", {"tasks": TASKS})], TOLD]))
        lead = Agent(model="offline", client=model, tools=orchestrator.tools(), hooks=[Trace()], compact_at=None)
        print("Kim:", SAID)
        answer = lead.run(SAID).content
        print("the agent:", answer)

        def files(checkout: Path) -> str:
            return ", ".join(sorted(path.name + ("/" if path.is_dir() else "") for path in checkout.iterdir()
                                    if path.name != ".git"))

        print("in export's worktree:", files(directory / "worktrees" / "export"))
        print("in Kim's own checkout, on main:", files(repo))

        def none_starts(task, worktree):
            raise SystemExit(f"{task.name} started again")

        tasks = read_tasks(directory / "tasks.json")  # the list the agent wrote, which the orchestrator kept
        again = run_tasks(tasks, repo, directory / "worktrees", none_starts, directory / "record.jsonl", cap=CAP)
        print("run again on the same record:", ", ".join(f"{name} {result.status}" for name, result in again.items()))


if __name__ == "__main__":
    main()
