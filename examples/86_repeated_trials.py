"""Repeated trials, offline: the same task three times, and the share that passes.

Each trial starts with an empty folder and a new Session. When the run is over, a grader, a function of the app's,
looks in the folder; what the answer says decides nothing. In trials 1 and 3 the model saves July's report. In trial 2
it calls no tool and answers "Saved." all the same. A live model can differ from one trial to the next, since it draws
its words; here the replies are scripted to differ, so the run says nothing about a model.
"""

from agent import Agent, Tool
from agent.ext.evaluation.evals import EvalTask, run_eval
from examples._offline import sequence_chat

REPORT = "reports/july.md"
TASK = EvalTask("july", 1, "Save July's report.", max_turns=4)
WRITE = [("write_file", {"path": REPORT, "text": "Hotel 310\nTrain 275\nTotal 585"})]
REPLIES = {1: [WRITE, "Saved."], 2: ["Saved."], 3: [WRITE, "Saved."]}  # what the model replies in each trial

folder = {}  # each file's path and text


def write_file(path: str, text: str) -> str:
    folder[path] = text
    return f"saved {path}"


def grade(trial) -> list[str]:
    """What is missing after a trial; nothing, if it passes."""
    return [] if REPORT in trial.environment else [f"no {REPORT}"]


def main() -> None:
    agent = Agent(model="offline", tools=[Tool("write_file", "Write a file", {}, write_file)], compact_at=None)
    report = run_eval(agent, [TASK], trials=3, fixture=lambda task, trial: sequence_chat(REPLIES[trial]),
                      prepare=lambda task, trial: folder.clear(), observe=lambda: dict(folder), grade=grade)
    july = report.tasks[0]
    for trial in july.trials:
        print(f"trial {trial.trial}: answers {trial.answer!r}, the folder holds "
              f"{', '.join(trial.environment) or 'nothing'}: {trial.outcome}")
    print(f"pass rate: {july.count('passed')} of {july.scored}, {july.pass_at(1):.0%}")
    print(f"at least one of 3 passes, pass@3: {july.pass_at(3):.0%}")
    print(f"all 3 pass, pass^3: {july.pass_hat(3):.0%}")


if __name__ == "__main__":
    main()
