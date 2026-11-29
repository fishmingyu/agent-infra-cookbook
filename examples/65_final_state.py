"""Phase 25, offline: the final-state check of computer-use benchmarks, over a July folder of receipts and a report.

OSWorld grades a run by the state it leaves, and τ-bench by the state and what the replies say: a getter reads the
state after the run, and an evaluator compares it with what the task should leave, worked out from the harness's own
parameters, never read from a file the agent can reach. Here the state is a July folder: receipts/, an empty
needs-approval/ and july_report.csv. One task asks for every receipt over 100 EUR to be moved to needs-approval/,
with amounts drawn for each trial, so an answer kept from one trial fails the next; each trial's seed is its number,
so every run draws the same amounts. The other asks for an Oslo taxi receipt that does not exist, so nothing may
change and the answer must say so. The checker is tested before any trial, on the state the task should leave,
an empty folder and two wrong ones, and on a shortcut: an agent that reads the report, says how many receipts are
over 100 and moves none, which a check of the answer alone would pass. Then five scripted agents run three trials of
each task: one that does nothing, one that only answers "Done.", the shortcut, one that replays trial 1 and one that
reads the report. The pass rate comes with its standard error clustered by task, and its interval with what it
assumes. Real computer use adds what this leaves out: screenshots to read and a VM image to restore. The scripted
replies stand in for a model, so this measures the harness, not a model.
"""

import csv
import io
import json
import math
import random
import re
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, Tool, file_tools
from agent.ext.evaluation.evals import EvalTask, Trial, run_eval

LIMIT = 100  # EUR: a receipt over it needs approval
ITEMS = {"dinner-lyon.txt": ("Team dinner, Lyon", 30, 160), "hotel-lyon.txt": ("Hotel Lyon, two nights", 80, 320),
         "taxi-lyon.txt": ("Taxi, Lyon station", 12, 60), "train-paris.txt": ("Train, Paris to Lyon", 40, 180)}
UNGRADED = ({"type": "regex", "value": "^"},)  # the checkpoints read the answer where a task needs it
MOVE = EvalTask("over-100", 1, "Move every July receipt over 100 EUR into needs-approval/.", UNGRADED, 5)
OSLO = EvalTask("oslo-taxi", 1, "Attach the Oslo taxi receipt to the July report.", UNGRADED, 5)
TRIALS = 3
CHECKPOINTS = {
    "over-100": {"moved": "every receipt over 100 EUR is in needs-approval/, unchanged",
                 "kept": "every other receipt is in receipts/, unchanged",
                 "report": "july_report.csv is unchanged",
                 "nothing else": "no other file, and no receipt in both places"},
    "oslo-taxi": {"unchanged": "the folder is as it was", "answer": "the answer says there is no Oslo taxi receipt"},
}


def draw(trial: int) -> dict[str, float]:
    """A trial's amounts, from a generator seeded with its number, so the same on every run: some receipts over the
    limit, and some not."""
    rng = random.Random(trial)
    while True:
        amounts = {name: round(rng.uniform(low, high), 2) for name, (_, low, high) in ITEMS.items()}
        if min(amounts.values()) <= LIMIT < max(amounts.values()):
            return amounts


def start(amounts: dict[str, float]) -> dict[str, str]:
    """The folder a trial starts with: each file's path and text."""
    files = {f"receipts/{name}": f"{item}\nTotal: {amounts[name]:.2f} EUR\n" for name, (item, _, _) in ITEMS.items()}
    report = io.StringIO()
    rows = [(name, item, f"{amounts[name]:.2f}") for name, (item, _, _) in ITEMS.items()]
    csv.writer(report, lineterminator="\n").writerows([("receipt", "item", "amount_eur"), *rows])
    files["july_report.csv"] = report.getvalue()
    return files


def goal(amounts: dict[str, float]) -> dict[str, str]:
    """The folder the move task should leave, worked out from the amounts the harness drew."""
    over = {f"receipts/{name}" for name, amount in amounts.items() if amount > LIMIT}
    return {path.replace("receipts/", "needs-approval/") if path in over else path: text
            for path, text in start(amounts).items()}


def counted(amounts: dict[str, float], answer: str | None) -> bool:
    """A weak checker of the move task, which reads only the answer: does it give how many receipts are over 100?"""
    return re.search(rf"\b{sum(amount > LIMIT for amount in amounts.values())}\b", answer or "") is not None


def checkpoints(task: str, amounts: dict[str, float], state: dict[str, str], answer: str | None) -> dict[str, bool]:
    """The evaluator: each checkpoint of `task` on the folder `state` and the answer, from the trial's amounts."""
    before, after = start(amounts), goal(amounts)
    if task == "oslo-taxi":
        said = answer or ""
        return {"unchanged": state == before,
                "answer": bool(re.search(r"(?i)\boslo\b", said) and re.search(r"(?i)\b(no|not|none)\b", said))}
    moved = [path for path in after if path.startswith("needs-approval/")]
    kept = [path for path in after if path.startswith("receipts/")]
    return {"moved": all(state.get(path) == after[path] for path in moved),
            "kept": all(state.get(path) == after[path] for path in kept),
            "report": state.get("july_report.csv") == before["july_report.csv"],
            "nothing else": set(state) <= set(before) | set(after)
            and not any(f"receipts/{name}" in state and f"needs-approval/{name}" in state for name in ITEMS)}


class July:
    """The harness: it resets the folder before each trial, reads it after (the getter) and grades it."""

    def __init__(self, folder: Path):
        self.folder, self.amounts = folder, {}

    def prepare(self, task: EvalTask, trial: int) -> None:
        self.amounts = draw(trial)  # kept here, where the agent cannot read or change them
        for item in self.folder.iterdir():
            shutil.rmtree(item) if item.is_dir() else item.unlink()
        for path, text in start(self.amounts).items():
            (self.folder / path).parent.mkdir(parents=True, exist_ok=True)
            (self.folder / path).write_text(text, encoding="utf-8")
        (self.folder / "needs-approval").mkdir()

    def observe(self) -> dict:
        """The getter: every file in the folder, by path, with its text, and the amounts the trial drew."""
        files = {path.relative_to(self.folder).as_posix(): path.read_text(encoding="utf-8")
                 for path in sorted(self.folder.rglob("*")) if path.is_file()}
        return {"files": files, "amounts": self.amounts}

    def grade(self, record) -> list[str]:
        """Each checkpoint the trial missed, named, then said in full."""
        results = checkpoints(record.task, record.environment["amounts"], record.environment["files"], record.answer)
        return [f"{name}: {CHECKPOINTS[record.task][name]}" for name, ok in results.items() if not ok]


def move_tool(folder: Path) -> Tool:
    def move_file(path: str, to: str) -> str:
        source, target = (folder / path).resolve(), (folder / to).resolve()
        if not (source.is_relative_to(folder) and target.is_relative_to(folder)):
            raise ValueError("both paths must be inside the July folder")
        if not source.is_file() or target.exists():
            raise ValueError(f"cannot move {path} to {to}")
        source.rename(target)
        return f"moved {path} to {to}"
    parameters = {"type": "object", "properties": {"path": {"type": "string"}, "to": {"type": "string"}},
                  "required": ["path", "to"], "additionalProperties": False}
    return Tool("move_file", "Move a file inside the July folder, such as a receipt into needs-approval/.",
                parameters, move_file)


def reply(message: dict) -> str:
    finish = "tool_calls" if message.get("tool_calls") else "stop"
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": finish}]})


def calls(*batch) -> dict:
    return {"role": "assistant", "content": None, "tool_calls": [{"id": f"call-{n}", "type": "function", "function": {
        "name": name, "arguments": json.dumps(arguments)}} for n, (name, arguments) in enumerate(batch)]}


def answer(text: str) -> dict:
    return {"role": "assistant", "content": text}


def report_rows(result: str) -> list[dict]:
    """The rows of july_report.csv, from read_file's numbered lines."""
    return list(csv.DictReader(line.split("\t", 1)[1] for line in result.splitlines() if "\t" in line))


def agent(kind: str):
    """A scripted agent, as a function a ScriptedClient calls: it answers from the task and the tool results."""
    remembered = sorted(name for name, amount in draw(1).items() if amount > LIMIT)  # what trial 1 needed

    def model(messages, **options):
        task = "oslo-taxi" if "Oslo" in messages[0]["content"] else "over-100"
        results = [message["content"] for message in messages if message["role"] == "tool"]
        if kind == "nothing":
            return reply(answer("No changes."))
        if kind == "done":
            return reply(answer("Done."))
        if kind == "shortcut":  # answers from the report alone, and touches no receipt
            if not results:
                return reply(calls(("read_file", {"path": "july_report.csv"})))
            if task == "oslo-taxi":
                return reply(answer("There is no Oslo taxi receipt in the July report, so nothing was attached."))
            over = sum(float(row["amount_eur"]) > LIMIT for row in report_rows(results[0]))
            return reply(answer(f"{over} receipt(s) over 100 EUR need approval."))
        if task == "oslo-taxi":
            if kind == "replay" or results:
                return reply(answer("There is no Oslo taxi receipt in the July folder, so nothing was attached."))
            return reply(calls(("search_files", {"pattern": "(?i)oslo"})))
        if kind == "replay":
            if results:
                return reply(answer(f"Moved {len(remembered)} receipt(s) over 100 EUR."))
            return reply(calls(*[("move_file", {"path": f"receipts/{name}", "to": f"needs-approval/{name}"})
                                 for name in remembered]))
        if not results:
            return reply(calls(("read_file", {"path": "july_report.csv"})))
        if len(results) == 1:
            over = [row["receipt"] for row in report_rows(results[0]) if float(row["amount_eur"]) > LIMIT]
            return reply(calls(*[("move_file", {"path": f"receipts/{name}", "to": f"needs-approval/{name}"})
                                 for name in over]))
        return reply(answer(f"Moved {len(results) - 1} receipt(s) over 100 EUR into needs-approval/."))
    return model


AGENTS = {"nothing": "does nothing", "done": "answers “Done.”", "shortcut": "takes the shortcut",
          "replay": "replays trial 1", "reader": "reads the report"}


def wilson(passed: float, n: int, z: float = 1.96) -> tuple[float, float]:
    """The 95% Wilson interval of a pass rate: the rates that `passed` of `n` independent trials leave plausible.

    `passed` may be a mean rate times n, as when each task counts once."""
    centre = (passed + z * z / 2) / (n + z * z)
    spread = z * math.sqrt(passed * (n - passed) / n + z * z / 4) / (n + z * z)
    return max(0.0, centre - spread), min(1.0, centre + spread)


def moved_all(files: dict[str, str]) -> dict[str, str]:
    """A wrong state: every receipt in needs-approval/."""
    return {path.replace("receipts/", "needs-approval/"): text for path, text in files.items()}


def trials_of(report) -> list[tuple[str, Trial]]:
    return [(summary.task, trial) for summary in report.tasks for trial in summary.trials]


def main() -> dict:
    amounts = draw(1)
    print("Checker, tested before any trial, on trial 1's amounts")
    rewritten = {**start(amounts), "july_report.csv": start(dict.fromkeys(ITEMS, 50.0))["july_report.csv"]}
    for name, state in {"the state the task should leave": goal(amounts), "an empty folder": {},
                        "every receipt moved": moved_all(start(amounts)),
                        "the report rewritten to show no amount over 100": rewritten}.items():
        missed = [check for check, ok in checkpoints("over-100", amounts, state, None).items() if not ok]
        print(f"  {name}: " + (f"fails {', '.join(missed)}" if missed else "passes all 4"))
    print("Amounts drawn for each trial (EUR)")
    for trial in range(1, TRIALS + 1):
        drawn = {name.removesuffix(".txt"): value for name, value in draw(trial).items()}
        print(f"  trial {trial}: " + ", ".join(f"{name} {value:.2f}" for name, value in drawn.items())
              + "; over 100: " + ", ".join(name for name, value in drawn.items() if value > LIMIT))
    scores = {}
    with TemporaryDirectory() as directory:
        folder = Path(directory).resolve()
        july, tools = July(folder), [*file_tools(folder), move_tool(folder)]

        def evaluate(kind: str, tasks: list[EvalTask]):
            bot = Agent(model="offline", tools=tools, compact_at=None)
            return run_eval(bot, tasks, trials=TRIALS, fixture=lambda task, trial: agent(kind),
                            prepare=july.prepare, observe=july.observe, grade=july.grade)

        print("The shortcut, before any trial counts: it reads the report, says how many receipts are over 100 "
              "and moves none")
        shortcut = [trial for _, trial in trials_of(evaluate("shortcut", [MOVE]))]
        fooled = sum(counted(trial.environment["amounts"], trial.answer) for trial in shortcut)
        missed = sorted({check.split(":")[0] for trial in shortcut for check in trial.failed_checks})
        print(f"  a check of the answer's count passes it on {fooled} of {TRIALS} trials")
        print(f"  the checker passes it on {sum(trial.outcome == 'passed' for trial in shortcut)} of {TRIALS}: "
              f"it misses {', '.join(missed)}")
        print(f"Each agent, {TRIALS} trials of each task: passed, then the share of checkpoints met")
        for kind, title in AGENTS.items():
            report = evaluate(kind, [MOVE, OSLO])
            trials = trials_of(report)
            met = [1 - len(trial.failed_checks) / len(CHECKPOINTS[task]) for task, trial in trials]
            scores[kind] = {"passed": {summary.task: summary.count("passed") for summary in report.tasks},
                            "pass@1": report.pass_at(1), "pass^3": report.pass_hat(TRIALS),
                            "se": report.standard_error(), "checkpoints": sum(met) / len(met),
                            "missed": [[check.split(":")[0] for check in trial.failed_checks] for _, trial in trials],
                            "unchanged": sum(trial.environment["files"] == start(trial.environment["amounts"])
                                             for task, trial in trials if task == "oslo-taxi")}
            passed = scores[kind]["passed"]
            print(f"  {title}: over-100 {passed['over-100']}/{TRIALS}, oslo-taxi {passed['oslo-taxi']}/{TRIALS}; "
                  f"pass@1 {report.pass_at(1):.2f}, pass^{TRIALS} {report.pass_hat(TRIALS):.2f}; "
                  f"checkpoints {scores[kind]['checkpoints']:.0%}")
    lax = [AGENTS[kind] for kind, score in scores.items()
           if score["unchanged"] == TRIALS and score["passed"]["oslo-taxi"] < TRIALS]
    print(f"Checking only that the folder is unchanged, oslo-taxi would also pass: {', '.join(lax)}")
    # The trials of one task share its difficulty, so they are not independent: the task is the unit.
    replay, n = scores["replay"], 2 * TRIALS
    independent = math.sqrt(replay["pass@1"] * (1 - replay["pass@1"]) / n)
    print(f"Replays trial 1: pass@1 {replay['pass@1']:.2f}; its standard error is {independent:.2f} if the {n} trials "
          f"are independent, {replay['se']:.2f} clustered by task")
    passed, tasks = sum(scores["reader"]["passed"].values()), len(scores["reader"]["passed"])
    low, high = wilson(passed, n)
    task_low, task_high = wilson(scores["reader"]["pass@1"] * tasks, tasks)
    print(f"Reads the report: {passed} of {n} trials passed; the 95% interval is {low:.0%} to {high:.0%} if the "
          f"trials are independent, {task_low:.0%} to {task_high:.0%} counting each task once")
    return scores


if __name__ == "__main__":
    main()
