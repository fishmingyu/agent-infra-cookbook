"""Run versioned tasks against an agent and report outcomes, pass rates, their standard error and usage.

See docs/phase5-evaluation.md for task files, scoring rules and examples.
"""

from contextlib import nullcontext
from dataclasses import asdict, dataclass, field
import json
import math
from pathlib import Path
import re
import time
from typing import Callable, Iterable

from agent.model.client import ScriptedClient
from agent.errors import APIError, AgentError, MaxTurnsExceeded, TokenBudgetExceeded
from agent.context.session import JSONSession

CHECKS = ("equals", "contains", "regex")
OUTCOMES = ("passed", "failed", "budget_exceeded", "error")


@dataclass(frozen=True)
class EvalTask:
    id: str
    version: int | str
    prompt: str
    expect: tuple[dict, ...] = ()  # checks of the final answer; with none, the run's grader decides
    max_turns: int = 10

    def __post_init__(self):
        if not isinstance(self.id, str) or not self.id:
            raise ValueError("task id must be a nonempty string")
        if isinstance(self.version, bool) or not isinstance(self.version, (int, str)) or self.version == "":
            raise ValueError(f"task {self.id}: version must be an integer or a nonempty string")
        if not isinstance(self.prompt, str) or not self.prompt:
            raise ValueError(f"task {self.id}: prompt must be a nonempty string")
        if type(self.max_turns) is not int or self.max_turns < 1:
            raise ValueError(f"task {self.id}: max_turns must be a positive integer")
        if not isinstance(self.expect, (list, tuple)):
            raise ValueError(f"task {self.id}: expect must be a sequence of checks")
        for check in self.expect:
            if not isinstance(check, dict) or check.get("type") not in CHECKS:
                raise ValueError(f"task {self.id}: each check needs a type among {', '.join(CHECKS)}")
            if not isinstance(check.get("value"), str) or not check["value"]:
                raise ValueError(f"task {self.id}: check value must be a nonempty string")
            if set(check) - {"type", "value", "ignore_case"}:
                raise ValueError(f"task {self.id}: unknown check fields: "
                                 f"{', '.join(sorted(set(check) - {'type', 'value', 'ignore_case'}))}")
            if not isinstance(check.get("ignore_case", False), bool):
                raise ValueError(f"task {self.id}: ignore_case must be true or false")
            if check["type"] == "regex":
                try:
                    re.compile(check["value"])
                except re.error as error:
                    raise ValueError(f"task {self.id}: invalid regex: {error}") from None
        object.__setattr__(self, "expect", tuple(dict(check) for check in self.expect))


@dataclass
class Trial:
    task: str
    version: int | str
    trial: int
    outcome: str
    answer: str | None = None
    failed_checks: list[str] = field(default_factory=list)
    error: str | None = None
    turns: int | None = None
    usage: list[dict | None] = field(default_factory=list)
    compaction_usage: list[dict | None] = field(default_factory=list)  # usage of each summary request
    subagents: list[dict] = field(default_factory=list)  # records of the subagents the trial started
    seconds: float = 0.0
    messages: list[dict] = field(default_factory=list)  # the run's full conversation
    audit: list[dict] = field(default_factory=list)  # run-local execution and request metadata
    environment: object = None  # JSON snapshot supplied by the application after execution/cleanup
    @classmethod
    def from_record(cls, record: dict):
        """Read a saved trial, including summary usage written under its former key."""
        record = dict(record)
        record.pop("source", None)
        if "compactions" in record:
            record.setdefault("compaction_usage", record.pop("compactions"))
        return cls(**record)

    pending_calls: list[dict] = field(default_factory=list)  # calls left unexecuted by the budget


@dataclass
class TaskSummary:
    task: str
    version: int | str
    max_turns: int
    trials: list[Trial]

    def count(self, outcome: str) -> int:
        return sum(trial.outcome == outcome for trial in self.trials)

    @property
    def scored(self) -> int:
        """Trials that count toward pass rates: all but errors."""
        return len(self.trials) - self.count("error")

    def pass_at(self, k: int) -> float | None:
        return pass_at_k(self.scored, self.count("passed"), k)

    def pass_hat(self, k: int) -> float | None:
        return pass_hat_k(self.scored, self.count("passed"), k)


@dataclass
class EvalReport:
    source: str
    trials: int
    tasks: list[TaskSummary]

    def pass_at(self, k: int) -> float | None:
        return _mean(task.pass_at(k) for task in self.tasks)

    def pass_hat(self, k: int) -> float | None:
        return _mean(task.pass_hat(k) for task in self.tasks)

    def standard_error(self) -> float | None:
        """The standard error of pass@1 with each task's trials clustered together; None under two tasks.

        Trials of one task share its difficulty, so they are not independent draws: the task is the unit. With T
        tasks that have a scored trial, p_t the share of task t's scored trials that passed and p̄ their mean
        (pass@1), SE = sqrt(Σ (p_t - p̄)² / (T(T - 1))). That is the cluster-robust (Liang-Zeger) variance of p̄
        with the small-sample factor T / (T - 1).
        """
        rates = [rate for rate in (task.pass_at(1) for task in self.tasks) if rate is not None]
        if len(rates) < 2:
            return None
        mean = sum(rates) / len(rates)
        return math.sqrt(sum((rate - mean) ** 2 for rate in rates) / (len(rates) * (len(rates) - 1)))


def failure_cause(trial: Trial) -> str | None:
    """What a trial's own record says kept it from passing, beside its score; None for a pass.

    The first that holds: "unscored" (an error, such as a lost connection, left no score), "out of turns" and
    "out of tokens" (a budget stopped the run; run_trial records turns only for the turn budget), "stopped" (an
    agent error such as a refusal ended the run without an answer), "no action" (the run answered without
    calling a tool), "tool error: <type>" (the first call whose execution failed, by its error's type, such as
    ModuleNotFoundError), "unverified" (the run acted, its tools worked, and its own done check failed on the
    answer it kept), and "wrong result" (the run acted, its tools worked, and only the trial's check failed).
    """
    if trial.outcome == "passed":
        return None
    if trial.outcome == "error":
        return "unscored"
    if trial.outcome == "budget_exceeded":
        return "out of turns" if trial.turns is not None else "out of tokens"
    if trial.answer is None:
        return "stopped"
    if not any(message.get("tool_calls") for message in trial.messages if message.get("role") == "assistant"):
        return "no action"
    failed = next((entry["call_id"] for entry in trial.audit
                   if entry.get("kind") == "tool_execution" and entry.get("failed")), None)
    if failed is not None:
        content = next((message.get("content") for message in trial.messages
                        if message.get("role") == "tool" and message.get("tool_call_id") == failed), None)
        try:
            kind = json.loads(content)["error"]["type"]
        except (TypeError, ValueError, KeyError):  # a result cut to its size limit keeps no readable type
            return "tool error"
        return f"tool error: {kind}"
    rulings = [entry["check"]["status"] for entry in trial.audit if entry.get("kind") == "done_check"]
    return "unverified" if rulings[-1:] == ["unverified"] else "wrong result"


def load_tasks(path: str | Path) -> list[EvalTask]:
    """Read and validate a task file; invalid content raises ValueError.

    A file may carry a `canary` string beside its tasks, which asks that the file stay out of training corpora;
    it is checked and never sent to the model.
    """
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    if not isinstance(data, dict) or not isinstance(data.get("tasks"), list) or not data["tasks"]:
        raise ValueError("a task file needs a nonempty `tasks` list")
    if set(data) - {"tasks", "canary"}:
        raise ValueError(f"unknown task file fields: {', '.join(sorted(set(data) - {'tasks', 'canary'}))}")
    if "canary" in data and (not isinstance(data["canary"], str) or not data["canary"]):
        raise ValueError("a task file's canary must be a nonempty string")
    tasks, seen = [], set()
    for spec in data["tasks"]:
        task = _task(spec)
        if task.id in seen:
            raise ValueError(f"duplicate task id: {task.id}")
        seen.add(task.id)
        tasks.append(task)
    return tasks


def check_answer(answer: str, expect: Iterable[dict]) -> list[str]:
    """Return a description of every check the answer fails; empty means it passes."""
    failed = []
    for check in expect:
        flags = re.IGNORECASE if check.get("ignore_case") else 0
        value = check["value"]
        if check["type"] == "regex":
            ok = re.search(value, answer, flags) is not None
        else:
            text, wanted = (answer.casefold(), value.casefold()) if flags else (answer, value)
            ok = text == wanted if check["type"] == "equals" else wanted in text
        if not ok:
            failed.append(f"{check['type']} {value!r}")
    return failed


def run_trial(agent, task: EvalTask, trial: int, client=None, subagents=None, *, observe=None, grade=None) -> Trial:
    """Run one fresh attempt at a task and classify its outcome.

    Each trial has its own empty session and compacts before requests, but not
    after the final answer: no later run will use that session. With the agent's
    `subagents`, those still running when the trial ends are cancelled, and the
    trial waits until they stop, so none runs into the next trial and every
    child's usage counts. A token budget's stop counts as `budget_exceeded`, like
    the turn budget's. observe() snapshots JSON environment state after cleanup;
    grade(record) returns additional failed-check descriptions from the trace and
    environment. A grader that raises turns a pass into an error, never a pass;
    another outcome stays, and the grader's error is added to the run's. Grading
    time is excluded from seconds, which measures agent execution and cleanup.
    A task with no check and no grade would pass whatever the run did, so it raises
    ValueError.
    """
    _needs_grading(task, grade)
    params = {"max_turns": task.max_turns, **({"client": client} if client is not None else {})}
    record = Trial(task.id, task.version, trial, "error")
    start = time.monotonic()
    reported = len(subagents.delivered) if subagents is not None else 0
    try:
        try:
            result = agent.run(task.prompt, session=JSONSession(), compact_after_run=False, **params)
        except MaxTurnsExceeded as error:
            record.outcome, record.error, record.turns = "budget_exceeded", str(error), task.max_turns
            record.pending_calls = list(error.pending_calls)
            _keep_usage(record, error)
        except TokenBudgetExceeded as error:
            record.outcome, record.error = "budget_exceeded", str(error)
            _keep_usage(record, error)
        except (APIError, AgentError) as error:
            record.outcome = "failed" if isinstance(error, AgentError) else "error"
            record.error = f"{type(error).__name__}: {error}"
            _keep_usage(record, error)
        else:
            record.answer, record.turns, record.usage = result.content, result.turns, list(result.usage)
            record.compaction_usage, record.messages = list(result.compaction_usage), list(result.messages)
            record.audit = list(result.audit)
            record.failed_checks = check_answer(result.content, task.expect)
            record.outcome = "failed" if record.failed_checks else "passed"
    finally:
        if subagents is not None:
            subagents.close(wait=None)  # until every child has stopped
            record.subagents = subagents.delivered[reported:]
    record.seconds = time.monotonic() - start
    try:
        if observe is not None:
            record.environment = json.loads(json.dumps(observe(), allow_nan=False))
        if grade is not None:
            record.failed_checks.extend(grade(record))
            if record.failed_checks and record.outcome == "passed":
                record.outcome = "failed"
    except Exception as error:  # the outcome is unknown only if the run had passed
        if record.outcome == "passed":
            record.outcome = "error"
        failure = f"outcome grading failed: {type(error).__name__}: {error}"
        record.error = f"{record.error}; {failure}" if record.error else failure
    return record


def _needs_grading(task: EvalTask, grade) -> None:
    if not task.expect and grade is None:
        raise ValueError(f"task {task.id}: needs a check in expect, or a grader")


def _keep_usage(record: Trial, error: APIError | AgentError) -> None:
    if error.run is not None:
        run = error.run
        record.usage, record.messages = list(run.usage), list(run.messages)
        record.audit = list(run.audit)
        record.compaction_usage = list(run.compaction_usage)


def run_eval(agent, tasks: Iterable[EvalTask], *, trials: int = 1,
             fixture: Callable[[EvalTask, int], Callable] | None = None,
             record: str | Path | None = None, subagents=None, prepare=None, observe=None, grade=None) -> EvalReport:
    """Run every task `trials` times and summarize the outcomes.

    `fixture(task, trial)` returns the scripted replies for one trial, a function
    a `ScriptedClient` calls; without it
    the agent's model answers. `record` appends one JSON line per finished trial,
    so an interrupted run keeps the trials it completed. `subagents` are the
    agent's, if it has any, whose children each trial cleans up and counts.
    prepare(task, trial) resets application state before execution. observe/grade
    extend run_trial with real environment and trajectory checks; fixture trials
    still measure the harness, not live model quality. A task with no check, in an
    evaluation with no grade, raises ValueError before anything runs.
    """
    if type(trials) is not int or trials < 1:
        raise ValueError("trials must be a positive integer")
    tasks = list(tasks)
    for task in tasks:  # before the first request, and before prepare resets anything
        _needs_grading(task, grade)
    source = f"fixture {getattr(fixture, '__name__', 'fixture')}" if fixture is not None else f"model {agent.model}"
    summaries = []
    # Open the record first, so a bad path fails before any request is made.
    with open(record, "a+b") if record is not None else nullcontext() as file:
        if file is not None and file.seek(0, 2):
            file.seek(-1, 2)
            if file.read(1) != b"\n":
                file.write(b"\n")
        for task in tasks:
            summary = TaskSummary(task.id, task.version, task.max_turns, [])
            for number in range(1, trials + 1):
                if prepare is not None:
                    prepare(task, number)
                client = ScriptedClient(fixture(task, number)) if fixture is not None else None
                trial = run_trial(agent, task, number, client, subagents, observe=observe, grade=grade)
                summary.trials.append(trial)
                if file is not None:
                    file.write((_record_line({"source": source, **asdict(trial)}) + "\n").encode("utf-8"))
                    file.flush()
            summaries.append(summary)
    return EvalReport(source, trials, summaries)


def _record_line(data: dict) -> str:
    """One JSON line; text UTF-8 cannot hold, such as a lone surrogate, is escaped as \\uXXXX instead."""
    line = json.dumps(data, ensure_ascii=False, allow_nan=False)
    try:
        line.encode("utf-8")
    except UnicodeEncodeError:
        line = json.dumps(data, allow_nan=False)
    return line


def pass_at_k(n: int, c: int, k: int) -> float | None:
    """Chance that at least one of k trials passes, estimated from c passes in n (Chen et al. 2021)."""
    if n < k:
        return None
    return 1.0 if n - c < k else 1 - math.comb(n - c, k) / math.comb(n, k)


def pass_hat_k(n: int, c: int, k: int) -> float | None:
    """Chance that all of k trials pass, estimated from c passes in n (τ-bench's pass^k)."""
    return None if n < k else math.comb(c, k) / math.comb(n, k)


def usage_totals(trials: Iterable[Trial]) -> dict:
    """Model and summary requests received, subagents started, and token and cost totals over
    the requests of the agents and their subagents.

    A total is None if any request omits it.
    """
    trials = list(trials)
    children = [child for trial in trials for child in trial.subagents]
    entries = [entry for trial in trials for entry in (*trial.usage, *trial.compaction_usage)]
    entries += [entry for child in children for entry in
                (*child["usage"], *child.get("compaction_usage", child.get("compactions", [])))]
    totals: dict = {"requests": sum(len(trial.usage) for trial in trials),
                    "summaries": sum(len(trial.compaction_usage) for trial in trials),
                    "subagents": len(children)}
    for name in ("prompt_tokens", "completion_tokens", "cost"):
        values = [(entry or {}).get(name) for entry in entries]
        totals[name] = sum(values) if all(type(value) in (int, float) for value in values) else None
    cached = [((entry or {}).get("prompt_tokens_details") or {}).get("cached_tokens") for entry in entries]
    totals["cached_tokens"] = sum(cached) if cached and all(type(value) is int for value in cached) else None
    return totals


def format_report(report: EvalReport) -> str:
    """A plain-text report: one block per task, then the mean pass rates over tasks, the standard error of pass@1
    clustered by task, and the trials that did not pass counted by their failure_cause()."""
    n = report.trials
    rates = [("pass@1", "pass_at", 1)]
    if n > 1:  # pass^1 equals pass@1
        rates += [(f"pass@{n}", "pass_at", n), (f"pass^{n}", "pass_hat", n)]

    def rate(value):
        return "-" if value is None else f"{value:.2f}"

    def number(value, fmt="{}"):
        return "?" if value is None else fmt.format(value)

    def task_rates(task):
        return "  ".join(f"{label} {rate(getattr(task, name)(k))}" for label, name, k in rates)

    def mean_rates():
        # A task with fewer than k scored trials has no estimate; say how many tasks a mean covers.
        shown = []
        for label, name, k in rates:
            defined = sum(getattr(task, name)(k) is not None for task in report.tasks)
            value = rate(getattr(report, name)(k))
            shown.append(f"{label} {value}" if defined == len(report.tasks)
                         else f"{label} {value} ({defined} of {len(report.tasks)} tasks)")
        return "  ".join(shown)

    lines = [f"source: {report.source}", f"trials per task: {n}", ""]
    for task in report.tasks:
        totals = usage_totals(task.trials)
        lines += [
            f"{task.task} v{task.version}  max_turns {task.max_turns}",
            "  " + "  ".join(f"{outcome} {task.count(outcome)}" for outcome in OUTCOMES),
            f"  {task_rates(task)}",
            f"  requests {totals['requests']}"
            + (f"  summaries {totals['summaries']}" if totals["summaries"] else "")
            + (f"  subagents {totals['subagents']}" if totals["subagents"] else "")
            + f"  prompt tokens {number(totals['prompt_tokens'])}"
            + (f" (cached {totals['cached_tokens']})" if totals["cached_tokens"] else "")
            + f"  completion tokens {number(totals['completion_tokens'])}  cost {number(totals['cost'], '${:.6f}')}",
        ]
        for trial in task.trials:
            if trial.outcome != "passed":
                detail = ", ".join(trial.failed_checks) or trial.error
                lines.append(f"  trial {trial.trial}: {trial.outcome}: {detail}")
    covered = sum(task.pass_at(1) is not None for task in report.tasks)
    lines += ["", f"mean over tasks: {mean_rates()}",
              f"standard error of pass@1, clustered by task: {rate(report.standard_error())}"
              + ("" if covered == len(report.tasks) else f" ({covered} of {len(report.tasks)} tasks)")]
    causes: dict[str, int] = {}
    for trial in (trial for task in report.tasks for trial in task.trials):
        if (cause := failure_cause(trial)) is not None:
            causes[cause] = causes.get(cause, 0) + 1
    if causes:
        lines.append("not passed, by trace: " + ", ".join(f"{cause} {count}" for cause, count in causes.items()))
    return "\n".join(lines)


def _task(spec) -> EvalTask:
    if not isinstance(spec, dict):
        raise ValueError("each task must be an object")
    unknown = set(spec) - {"id", "version", "prompt", "max_turns", "expect"}
    if unknown:
        raise ValueError(f"task {spec.get('id')}: unknown fields: {', '.join(sorted(unknown))}")
    if not spec.get("expect"):  # a file brings no grader of its own
        raise ValueError(f"task {spec.get('id')}: expect needs at least one check")
    return EvalTask(spec.get("id"), spec.get("version"), spec.get("prompt"), spec.get("expect"),
                    spec.get("max_turns", 10))


def _mean(values: Iterable[float | None]) -> float | None:
    defined = [value for value in values if value is not None]
    return sum(defined) / len(defined) if defined else None
