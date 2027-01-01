"""Why a trial failed, offline: six trials of one task, and what the record of each one shows.

The task is example 86's: save July's report. One trial of six passes, and in the score the other five look alike. Their
records tell them apart: trial 2 calls no tool, trial 3's folder is read-only, trial 4's computer lacks a package, trial
5 saves the report in the wrong place, and trial 6 runs out of turns. In trials 1, 3 and 4 the model replies the same,
so what stops 3 and 4 is the evaluation's own: with its folder and its computer repaired, both pass.

Budget and Trace watch every request, and the last lines print what they noted in trial 3. The replies are scripted, so
nothing here says how often a model fails in any of these ways.
"""

from agent import Agent, Tool
from agent.ext.evaluation.evals import EvalTask, TaskSummary, Trial, failure_cause, run_eval
from agent.ext.evaluation.observability import Budget, Trace
from examples._offline import sequence_chat

REPORT = "reports/july.md"
TASK = EvalTask("july", 1, "Save July's report.", max_turns=4)


def write(path: str) -> list:
    return [("write_file", {"path": path, "text": "Hotel 310\nTrain 275\nTotal 585"})]


SAVES = [write(REPORT), "Saved."]
REPLIES = {  # what the model replies in each trial
    1: SAVES,
    2: ["Saved."],
    3: SAVES,
    4: SAVES,
    5: [write("july.md"), "Saved."],  # outside reports/
    6: [write(f"reports/draft-{number}.md") for number in (1, 2, 3, 4)],
}
FAULTS = {  # what is wrong with the evaluation itself in two trials; each stops every write
    3: OSError("read-only file system"),
    4: ModuleNotFoundError("No module named 'filelock'", name="filelock"),  # a package that write_file needs
}


def grade(trial: Trial) -> list[str]:
    """What is missing after a trial; nothing, if it passes."""
    return [] if REPORT in trial.environment else [f"no {REPORT}"]


def evaluate(faults: dict[int, Exception]) -> TaskSummary:
    """The six trials, each from an empty folder; `faults` names those whose writes an error stops."""
    folder, running = {}, {}  # each file's path and text; the number of the trial

    def prepare(task, trial):
        folder.clear()
        running["trial"] = trial

    def write_file(path: str, text: str) -> str:
        if running["trial"] in faults:
            raise faults[running["trial"]]
        folder[path] = text
        return f"saved {path}"

    def replies(task, trial):
        return sequence_chat(REPLIES[trial], usage={"prompt_tokens": 40, "completion_tokens": 8})

    agent = Agent(model="offline", tools=[Tool("write_file", "Write a file", {}, write_file)],
                  hooks=[Budget(1000, reserve_output=32), Trace()], compact_at=None)
    return run_eval(agent, [TASK], trials=len(REPLIES), fixture=replies, prepare=prepare,
                    observe=lambda: list(folder), grade=grade).tasks[0]


def score(july: TaskSummary) -> str:
    return f"{july.count('passed')} of {july.scored}"


def show(trial: Trial) -> None:
    """Print a trial's record: its messages, the folder as the run left it, and what the grader found."""
    for message in trial.messages:
        calls = [call["function"] for call in message.get("tool_calls", [])]
        said = ", ".join(f"{call['name']} {call['arguments']}" for call in calls) or message["content"]
        print(f"  {message['role']}: {said}")
    print(f"  folder: {', '.join(trial.environment) or 'empty'}")
    print(f"  grader: {', '.join(trial.failed_checks) or 'nothing is missing'}")


def main() -> None:
    july = evaluate(FAULTS)
    print(f"score: {score(july)}\n")
    print(f"{'trial':7}{'what stopped it':33}{'tool calls':12}folder")
    for trial in july.trials:
        calls = sum(row["kind"] == "tool_execution" for row in trial.audit)
        print(f"{trial.trial:<7}{failure_cause(trial) or 'nothing: it passes':33}{calls:<12}"
              f"{', '.join(trial.environment) or 'empty'}")
    third = july.trials[2]
    print("\ntrial 3's record")
    show(third)
    print(f"\nwith trial 3's folder repaired: {score(evaluate({4: FAULTS[4]}))}")
    print(f"with trial 4's computer repaired too: {score(evaluate({}))}")
    print("\ntrial 3, as Budget and Trace saw it")
    print("requests traced:", sum(row["kind"] == "request_preparation" for row in third.audit))
    check = [row for row in third.audit if row["kind"] == "budget"][1]
    spent, size, out = check["reported_spent"], check["estimated_input"], check["reserved_output"]
    print(f"budget before request 2: {spent} reported + {size} input + {out} output = {spent + size + out} of 1000")
    print("usage reported:", ", ".join(str(one["prompt_tokens"] + one["completion_tokens"]) for one in third.usage))


if __name__ == "__main__":
    main()
