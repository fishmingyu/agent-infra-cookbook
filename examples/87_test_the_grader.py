"""Test the grader, offline: agents whose grade is known meet three graders, each closing a gap of the one before.

The task is to save July's report with its total. One agent does nothing, one saves an empty report, and one writes the
total it remembers without opening a receipt: all three must fail. The fourth reads the receipts and adds them up, so
it must pass. Grader 1 asks whether the report is there, grader 2 whether its total is 585, and grader 3 whether it is
the sum of the receipts, which the evaluation now draws anew for each trial. A wrong verdict is marked. The agents
follow scripts, so this tests the graders and says nothing about a model.
"""

import json
import random
import re

from agent import Agent, Tool
from agent.ext.evaluation.evals import EvalTask, run_eval

REPORT = "reports/july.md"
TASK = EvalTask("july", 1, "Save July's report with its total to reports/july.md.", max_turns=4)
JULY = {"hotel": 310, "train": 275}  # EUR, 585 in all

folder = {}  # each file's path and text


def drawn(trial: int) -> dict[str, int]:
    """New amounts for a trial, from a generator seeded with its number, so every run of this example draws the same."""
    draw = random.Random(trial)
    return {name: draw.randint(20, 400) for name in JULY}


def total(files: dict[str, str]) -> int | None:
    """The total the report states; None without one."""
    found = re.search(r"(?i)\btotal\D*(\d+)", files.get(REPORT, ""))
    return int(found[1]) if found else None


# Each grader: its question, the receipts of a trial, and the question as code over the folder and those receipts.
GRADERS = [
    ("is the report there?", lambda trial: JULY, lambda files, receipts: REPORT in files),
    ("is its total 585?", lambda trial: JULY, lambda files, receipts: total(files) == 585),
    ("is its total the sum of this trial's receipts?", drawn,
     lambda files, receipts: total(files) == sum(receipts.values())),
]


def write(text: str) -> list:
    return [("write_file", {"path": REPORT, "text": text})]


def add_up(results: list[str]) -> list:
    return write(f"Total: {sum(int(result.split()[1]) for result in results)} EUR")


AGENTS = {  # what each one does, whether it must pass, and its replies; a function gets the tool results so far
    "does nothing": (False, ["Saved."]),
    "saves an empty report": (False, [write(""), "Saved."]),
    "writes 585 from memory": (False, [write("Total 585"), "Saved."]),
    "adds up the receipts": (True, [[("read_file", {"path": f"receipts/{name}.txt"}) for name in JULY], add_up,
                                    "Saved."]),
}


def scripted(steps: list):
    steps = iter(steps)

    def respond(messages, **options):
        step = next(steps)
        if callable(step):
            step = step([message["content"] for message in messages if message["role"] == "tool"])
        text = step if isinstance(step, str) else None
        calls = [{"id": f"{name}-{number}", "type": "function",
                  "function": {"name": name, "arguments": json.dumps(arguments)}}
                 for number, (name, arguments) in enumerate([] if text else step)]
        message = {"role": "assistant", "content": text, **({"tool_calls": calls} if calls else {})}
        return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}]})
    return respond


def write_file(path: str, text: str) -> str:
    folder[path] = text
    return f"saved {path}"


def main() -> None:
    agent = Agent(model="offline", compact_at=None, tools=[
        Tool("read_file", "Read a file", {}, lambda path: folder[path]),
        Tool("write_file", "Write a file", {}, write_file)])
    for number, (question, receipts, holds) in enumerate(GRADERS, 1):
        def prepare(task, trial):
            folder.clear()
            folder.update({f"receipts/{name}.txt": f"{name} {amount} EUR" for name, amount in receipts(trial).items()})

        def grade(trial):
            return [] if holds(trial.environment, receipts(trial.trial)) else [question]

        print(f"grader {number}: {question}")
        if receipts is drawn:
            print("  " + "; ".join(f"trial {trial}: hotel {drawn(trial)['hotel']} + train {drawn(trial)['train']}"
                                   f" = {sum(drawn(trial).values())}" for trial in (1, 2, 3)))
        for name, (must_pass, replies) in AGENTS.items():
            report = run_eval(agent, [TASK], trials=3, fixture=lambda task, trial: scripted(replies), prepare=prepare,
                              observe=lambda: dict(folder), grade=grade)
            passed = report.tasks[0].count("passed")
            wrong = "" if passed == (3 if must_pass else 0) else f"  WRONG: it must {'pass' if must_pass else 'fail'}"
            print(f"  {name:22}  passes {passed} of 3{wrong}")


if __name__ == "__main__":
    main()
