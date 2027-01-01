"""Orchestration, offline: Kim says "merge them", and three branches go through a merge queue, reviewed, merged and
checked one at a time.

Kim asks for the three totals of the July report, and the orchestrator has three workers fill them in, each
on a branch of its own. Her check, check.py, passes on every branch alone. Then she asks for them merged, and the
agent calls its tool `merge`. The code behind it takes the branches one at a time, has another harness review
each in a new session, merges it into a branch of the queue's own and runs the check on the merged files. The
reviewer rejects the first branch, and the check fails once the third is merged with the second, because both count
the hotel breakfast. Each of the two goes back to the worker that wrote it, with the reviewer's answer or the
check's output as the prompt, and passes on its second try. The agent reads where each branch stands and tells
Kim; her checkout is left alone until she takes the queue's branch into it. A scripted model stands in for the
agent's model, and a scripted harness for the Codex CLI and for the reviewer.
"""

import json
from pathlib import Path
import shlex
import sys
from tempfile import TemporaryDirectory

from agent import Agent, JSONSession, ScriptedClient
from agent.ext.orchestration.harness import Scripted, Worker
from agent.ext.orchestration.orchestrator import Orchestrator
from agent.ext.orchestration.tasks import git
from agent.loop import Hook
from agent.tools.shell.command import run as run_command
from agent.tools.shell.sandbox import Policy, Sandbox
from examples._offline import sequence_chat

TRIES = 2
# What Kim says, and what the scripted model answers once each tool has returned.
SAID = ["Fill in the three totals of the July report.", "Merge them."]
TOLD = ["The three totals are filled in, each on a branch of its own.",
        "The three branches are merged on the branch queue. The check passes there. travel-total and meals-total each "
        "went back to its worker once. Your own branch is as you left it."]
REPORT = """ROWS = [
    {"kind": "travel", "amount": 420, "note": "train to the fair"},
    {"kind": "travel", "amount": -60, "note": "refund for the seat upgrade"},
    {"kind": "meals", "amount": 80, "note": "team dinner"},
    {"kind": "lodging", "amount": 600, "note": "three nights"},
    {"kind": "lodging", "amount": 30, "note": "hotel breakfast"},
]
"""
CHECK = """from lodging.total import lodging_total
from meals.total import meals_total
from report import ROWS
from travel.total import travel_total

counted = travel_total(ROWS) + meals_total(ROWS) + lodging_total(ROWS)
held = sum(row["amount"] for row in ROWS)
assert counted <= held, f"the totals count {counted} and the rows hold {held}: a row is counted twice"
"""
# Each task may write its directory and its tests.
TASKS = [{"name": f"{kind}-total", "prompt": f"Fill in {kind}_total(rows) in {kind}/, with its tests.",
          "writes": [f"{kind}/*", f"tests/test_{kind}.py"]} for kind in ("travel", "lodging", "meals")]
STARTED = {"type": "thread.started", "thread_id": "$session"}
COMPLETED = {"type": "turn.completed", "usage": {"input_tokens": 0, "output_tokens": 0}}


def says(text: str) -> dict:
    return {"type": "item.completed", "item": {"type": "agent_message", "text": text}}


def total(kind: str, rows: str = "") -> dict:
    """A step that writes `kind`/total.py: the total of the rows of that kind, or of the rows `rows` picks."""
    rows = rows or f"row['kind'] == '{kind}'"
    return {"write": f"{kind}/total.py", "content": f"def {kind}_total(rows):\n"
            f"    return sum(row['amount'] for row in rows if {rows})\n"}


def test(kind: str) -> dict:
    """A step that writes the test of `kind`: one row of that kind is counted."""
    return {"write": f"tests/test_{kind}.py", "content": f"from {kind}.total import {kind}_total\n\n\n"
            f"def test_{kind}_total():\n    assert {kind}_total([{{'kind': '{kind}', 'amount': 2, 'note': ''}}]) == 2\n"}


# Each worker's turns: the one that wrote its branch and, for two of them, the one it is sent back for.
OWNERS = {
    "travel-total": [
        [STARTED, total("travel", "row['kind'] == 'travel' and row['amount'] > 0"), test("travel"),
         says("travel/ is filled in, with its test."), COMPLETED],
        [STARTED, total("travel"), says("travel_total() counts the refund now."), COMPLETED]],
    "lodging-total": [[STARTED, total("lodging"), test("lodging"), says("lodging/ is filled in, with its test."),
                       COMPLETED]],
    "meals-total": [
        [STARTED, total("meals", "row['kind'] == 'meals' or 'breakfast' in row['note']"), test("meals"),
         says("meals/ is filled in; a breakfast counts as a meal."), COMPLETED],
        [STARTED, total("meals"), says("meals_total() leaves the hotel breakfast to lodging."), COMPLETED]],
}
# What the reviewer answers each time it reads a task's branch.
REVIEWS = {
    "travel-total": ["reject: travel_total() skips the refund, a travel row with a negative amount.",
                     "approve: every travel row is counted."],
    "lodging-total": ["approve: every lodging row is counted."],
    "meals-total": ["approve: the meals rows are counted.", "approve: only the meals rows are counted."],
}


class Trace(Hook):
    """Prints each tool call of the agent, and what the tool returns to it."""

    def before_tool(self, name, arguments, request):
        print(f"the agent calls {name}" + (f" with {len(arguments['tasks'])} tasks" if arguments else ""))

    def after_tool(self, call, message, request):
        returned = [f"{task['task']} {task['status']}" + (f" at try {task['tries']}" if "tries" in task else "")
                    for task in json.loads(message["content"])]
        print(f"{call['function']['name']} returns:", ", ".join(returned))
        return message


def repository(directory: Path) -> Path:
    """Kim's repository: the rows of July, a total for each kind that still returns 0, and her check."""
    repo = directory / "july"
    repo.mkdir()
    git(repo, "init", "--quiet", "--initial-branch", "main")
    for name, value in (("user.name", "Kim"), ("user.email", "kim@example.com"), ("commit.gpgsign", "false")):
        git(repo, "config", name, value)
    (repo / "report.py").write_text(REPORT, encoding="utf-8")
    (repo / "check.py").write_text(CHECK, encoding="utf-8")
    for kind in ("travel", "meals", "lodging"):
        (repo / kind).mkdir()
        (repo / kind / "total.py").write_text(f"def {kind}_total(rows):\n    return 0\n", encoding="utf-8")
    git(repo, "add", "--all")
    git(repo, "commit", "--quiet", "-m", "the July report")
    return repo


def main():
    with TemporaryDirectory() as directory:
        directory = Path(directory).resolve()
        repo, sessions, worktrees = repository(directory), directory / "sessions", directory / "worktrees"
        sessions.mkdir()
        for name, turns in OWNERS.items():
            (directory / f"{name}.script.json").write_text(json.dumps({"turns": turns}), encoding="utf-8")
        python = shlex.quote(sys.executable)
        check = f"{python} -B check.py"  # -B: the check leaves no file behind

        def worker(task, worktree):
            return Worker(Scripted(directory / f"{task.name}.script.json", sessions), worktree,
                          directory / f"{task.name}.jsonl")

        reviewed = {task["name"]: 0 for task in TASKS}

        def review(task, worktree):
            answer = REVIEWS[task.name][reviewed[task.name]]
            reviewed[task.name] += 1
            script = directory / f"{task.name}.review-{reviewed[task.name]}.json"
            script.write_text(json.dumps({"turns": [[STARTED, says(answer), COMPLETED]]}), encoding="utf-8")
            return Worker(Scripted(script, sessions), worktree, directory / "reviews.jsonl")

        def show(candidate):
            if candidate.status == "reviewing":
                print(f"review {candidate.task}")
            elif candidate.status == "checking":
                print(f"check {candidate.task}, merged into the queue's worktree")
            elif candidate.status == "back":
                print(f"back to {candidate.task}, try {candidate.tries} of {TRIES}, from the {candidate.found}: "
                      f"{candidate.problem.splitlines()[-1]}")
            else:
                print(f"{candidate.status} {candidate.task}" + (f": {candidate.error}" if candidate.error else ""))

        orchestrator = Orchestrator(repo, worktrees, worker, directory / "tasks.json", directory / "record.jsonl",
                                    tries=TRIES, check=check, review=review, on_candidate=show)
        model = ScriptedClient(sequence_chat([[("run_tasks", {"tasks": TASKS})], TOLD[0], [("merge", {})], TOLD[1]]))
        lead = Agent(model="offline", client=model, tools=orchestrator.tools(), hooks=[Trace()], compact_at=None)
        session = JSONSession()

        print("Kim:", SAID[0])
        filled = lead.run(SAID[0], session=session).content
        print("the agent:", filled)
        alone = [run_command(check, Sandbox(), Policy(worktrees / task["name"], writable=True)) for task in TASKS]
        print("check.py on each branch alone:", ", ".join(
            f"{task['name']} {'passes' if ran['exit_code'] == 0 else 'fails'}" for task, ran in zip(TASKS, alone)))
        print("Kim:", SAID[1])
        merged = lead.run(SAID[1], session=session).content
        print("the agent:", merged)

        print("on the branch queue:", git(repo, "log", "--merges", "--reverse", "--format=%s", "queue").replace(
            "\n", "; "))
        print("Kim's checkout, on main, is as she left it:", git(repo, "log", "--format=%s", "main"))
        git(repo, "merge", "--ff-only", "queue")
        ran = run_command(check, Sandbox(), Policy(repo, writable=True))
        print("after git merge --ff-only queue in her checkout, check.py",
              "passes" if ran["exit_code"] == 0 else "fails")
        launches = [json.loads(line) for line in (directory / "meals-total.jsonl").read_text("utf-8").splitlines()]
        second = [record for record in launches if record["record"] == "launch"][1]
        print(f"meals-total: 2 turns, the second resumes {second['resume']} with the prompt:")
        for line in second["prompt"].replace(python, "python").splitlines():
            if line and not line.startswith(("Traceback", "  ")):
                print(" ", line)
        reviews = [json.loads(line) for line in (directory / "reviews.jsonl").read_text("utf-8").splitlines()]
        reviews = [record for record in reviews if record["record"] == "launch"]
        new = sum(record["resume"] is None for record in reviews)
        print(f"{len(reviews)} reviews, {new} of them in a new session; the first begins:")
        for line in [line for line in reviews[0]["prompt"].splitlines() if line][:2]:
            print(" ", line)


if __name__ == "__main__":
    main()
