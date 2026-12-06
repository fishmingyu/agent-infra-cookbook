"""Orchestration, offline: four tasks on one repository, a worktree for each worker, two workers at a time.

Kim splits a change to the July report into four tasks. Each names the file its worker may write; all of them read
FORMAT.md, the report's column names, and none may write it. The orchestrator is this program: it gives each task
a git worktree on a branch of its own, starts at most two harnesses at once, and after each turn compares the
files that changed with the ones the task allowed. One worker also edits FORMAT.md and gets the task back; the
last task waits for the other three and starts from their branches merged. A scripted harness stands in for the
Codex CLI, so the example needs git and nothing else, and prints the same lines every time.
"""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from agent.ext.orchestration.harness import Scripted, Worker
from agent.ext.orchestration.tasks import git, read_tasks, run_tasks

CAP = 2
FORMAT = "| column | holds |\n| --- | --- |\n| amount | dollars, two decimals |\n| kind | travel, meals or lodging |\n"
TASKS = [
    {"name": "travel-total", "prompt": "Add travel_total(rows) to travel.py.", "writes": ["travel.py"]},
    {"name": "meals-total", "prompt": "Add meals_total(rows) to meals.py.", "writes": ["meals.py"]},
    {"name": "lodging-total", "prompt": "Add lodging_total(rows) to lodging.py.", "writes": ["lodging.py"]},
    {"name": "export", "prompt": "Add export.py, which prints the three totals.", "writes": ["export.py"],
     "after": ["travel-total", "meals-total", "lodging-total"]},
]
STARTED = {"type": "thread.started", "thread_id": "$session"}
COMPLETED = {"type": "turn.completed", "usage": {"input_tokens": 0, "output_tokens": 0}}


def says(text: str) -> dict:
    return {"type": "item.completed", "item": {"type": "agent_message", "text": text}}


def total(kind: str) -> dict:
    return {"write": f"{kind}.py", "content": f"def {kind}_total(rows):\n"
            f"    return sum(row['amount'] for row in rows if row['kind'] == '{kind}')\n"}


# What each task's scripted harness does, turn by turn. An "until" step waits for a file the example makes when
# another task gets that far, so the four run in the same order every time.
SCRIPTS = {
    "travel-total": [[STARTED, total("travel"), says("travel.py has travel_total()."), COMPLETED]],
    "meals-total": [
        [STARTED, {"until": "travel-total.done"}, total("meals"),
         {"write": "FORMAT.md", "content": FORMAT.replace("amount", "cost")},  # not its file
         says("meals.py is written, and FORMAT.md now says cost."), COMPLETED],
        [STARTED, {"until": "lodging-total.done"}, {"write": "FORMAT.md", "content": FORMAT},
         says("FORMAT.md is as it was."), COMPLETED]],
    "lodging-total": [[STARTED, {"until": "meals-total.back"}, total("lodging"),
                       says("lodging.py has lodging_total()."), COMPLETED]],
    "export": [[STARTED, {"write": "export.py", "content": "from travel import travel_total\n"},
                says("export.py prints the three totals."), COMPLETED]],
}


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
        (directory / "tasks.json").write_text(json.dumps({"tasks": TASKS}), encoding="utf-8")
        for name, turns in SCRIPTS.items():
            (directory / f"{name}.script.json").write_text(json.dumps({"turns": turns}), encoding="utf-8")
        tasks = read_tasks(directory / "tasks.json")
        for task in tasks:
            print(f"task {task.name}: writes {', '.join(task.writes)}"
                  + (f"; after {', '.join(task.after)}" if task.after else ""))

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
                print(f"back to {result.task}: it changed {', '.join(result.refused)}, which is not its file")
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

        run_tasks(tasks, repo, directory / "worktrees", worker, directory / "record.jsonl", cap=CAP, on_change=show)

        def files(checkout: Path) -> str:
            return ", ".join(sorted(path.name for path in checkout.iterdir() if path.name != ".git"))

        print("in export's worktree:", files(directory / "worktrees" / "export"))
        print("in Kim's own checkout, on main:", files(repo))

        def none_starts(task, worktree):
            raise SystemExit(f"{task.name} started again")

        again = run_tasks(tasks, repo, directory / "worktrees", none_starts, directory / "record.jsonl", cap=CAP)
        print("run again on the same record:", ", ".join(f"{name} {result.status}" for name, result in again.items()))


if __name__ == "__main__":
    main()
