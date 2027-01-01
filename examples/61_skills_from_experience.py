"""Skills from experience, offline: a skill is drafted only from a run the folder shows was done, and admitted only
when no held-out task does worse with it and a person approves.

Three practice trials are graded on the reports folder, and each that passed goes through the whole loop, draft and
admission, before the next is read. monthly-report, from the July report, helps the August report and is approved. The
June trial answers "Saved." to a folder that refused the write, so nothing is drafted from it. meals-total names July's
file and month, makes the August meals total fail and is refused before anyone is asked.
A scripted model writes the drafts and follows the skills; the replays and the folder checks are real.
"""

from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient, Tool
from agent.ext.evaluation.evals import EvalTask, run_eval
from agent.ext.improve.experience import admit, draft_skill, installed
from agent.ext.scale.skills import Catalog
from examples._offline import RECEIPTS, report_skill_fixture, skill_drafter_chat

SAVED = ({"type": "equals", "value": "Saved."},)
TRAINING = [
    EvalTask("july-report", 1, "Save the July expense report, with a total for each category, to reports/july.md.",
             SAVED),
    EvalTask("june-report", 1, "Save the June expense report, with a total for each category, to reports/june.md.",
             SAVED),
    EvalTask("july-meals", 1, "Save the July meals total to reports/july-meals.md.", SAVED),
]
HELD_OUT = [
    EvalTask("august-report", 1, "Save the August expense report to reports/august.md.", SAVED),
    EvalTask("august-meals", 1, "Save the August meals total to reports/august-meals.md.", SAVED),
]
READ_ONLY = {"june-report"}  # the folder refuses every write in this trial

world = {"files": {}, "read_only": False}


def prepare(task, trial):
    world["files"], world["read_only"] = {}, task.id in READ_ONLY


def list_receipts(month: str):
    return [{"category": category, "item": item, "amount": amount} for category, item, amount in RECEIPTS[month]]


def save_file(path: str, text: str):
    if world["read_only"]:
        raise OSError("read-only file system")
    world["files"][path] = text
    return f"saved {path}"


def grade(trial):
    """The folder decides: the report the task names exists, and it totals what it covers."""
    path = next(task for task in TRAINING + HELD_OUT if task.id == trial.task).prompt.split(" to ")[-1].rstrip(".")
    text = trial.environment["files"].get(path)
    if text is None:
        return [f"no {path}"]
    return [] if "Total" in text else [f"{path} has no totals"]


def build(skills):
    catalog = Catalog([], skills)
    tools = [Tool("list_receipts", "List a month's receipts.", {"type": "object", "properties": {
                 "month": {"type": "string"}}, "required": ["month"]}, list_receipts),
             Tool("save_file", "Save a text file.", {"type": "object", "properties": {
                 "path": {"type": "string"}, "text": {"type": "string"}}, "required": ["path", "text"]}, save_file),
             *catalog.tools()]
    return Agent(model="offline", tools=tools, hooks=[catalog.hook()], compact_at=None)


asked = []


def reviewer(call):
    """The person who approves; here they read the call and say yes."""
    asked.append(call)
    return True


def passed(value):
    return "passed" if value == 1 else "failed"


def main():
    observe = lambda: {"files": dict(world["files"])}  # noqa: E731
    with TemporaryDirectory() as folder:
        staging, root = Path(folder) / "staging", Path(folder) / "skills"
        report = run_eval(build([]), TRAINING, fixture=report_skill_fixture, prepare=prepare, observe=observe,
                          grade=grade)
        for summary in report.tasks:
            trial = summary.trials[0]
            skill = draft_skill(trial, staging, grade=grade, model="offline",
                                client=ScriptedClient(skill_drafter_chat))
            checks = f"answer {trial.answer!r}; " + (", ".join(trial.failed_checks) or "the report is in the folder")
            print(f"{trial.task}: {trial.outcome}: {checks}")
            print(f"  drafted {skill.name}" if skill else "  not drafted")
            if skill is None:
                continue
            print(f"admit {skill.name}?")
            admission = admit(skill, root, build, HELD_OUT, approve=reviewer, fixture=report_skill_fixture,
                              prepare=prepare, observe=observe, grade=grade)
            for task in admission.before:
                print(f"  {task}: {passed(admission.before[task])} without it, {passed(admission.after[task])} with it")
            for call in asked:
                print(f"  approval asked: {call['function']['name']} {call['id'].removeprefix('admit-')}: approved")
            asked.clear()
            print(f"  {'admitted' if admission.admitted else 'refused'}: {admission.reason}")
        print("staging:", ", ".join(sorted(path.name for path in staging.iterdir())) or "empty")
        print("catalog reads:", ", ".join(skill.name for skill in installed(root)))


if __name__ == "__main__":
    main()
