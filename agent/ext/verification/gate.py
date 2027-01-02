"""A done check: a command of the application's own that the runtime runs on every final answer.

    folder/checks/check_report.py    Kim's check, which the agent's tools cannot change
    folder/work/                     the agent's workspace: file_tools(folder / "work")

    check = DoneCheck("python3 checks/check_report.py", sandbox, Policy(folder))
    result = agent.run("Save July's report to reports/july.csv.", done_check=check)
    result.check["status"]  # "verified", "unverified" or "could_not_run"

The command runs in the policy's workspace under the sandbox, and its exit code decides: 0 passes, a code in `fails`
fails, and anything else, such as a timeout, a signal, a command that is not there or a sandbox that does not start,
means the check could not run, which is never a pass. Join several checks with `&&`: after a new line, a `;` or a `|`
only the last command's code counts, and a check that failed earlier is lost. A failing answer is sent back with the
last lines the command printed. The answer in round `rounds`, or one on the run's last turn, is kept instead and marked
unverified. In "observe" mode the check runs on every answer all the same, and what it found goes to `Run.audit` and to
the `done_check` event, never to the model or the session.

The model cannot call, skip or change the check as long as the command's files lie where the agent's tools cannot
write, as above. The command reads the files that are really there: with an `Overlay`, the agent's changes only after
`layer.commit()`. It may run more than once for one answer, when a run stops and is resumed, so it should only read.
What it runs may be the agent's own, as tests import the agent's module: where `choose()` finds no sandbox that code
runs on the host, and no approval is asked. So give such a check a sandbox whose `isolated` is true. With Docker, give
the check a `choose("docker")` of its own: one object keeps one container, and a check under another policy would stop
the one the agent's commands run in. See docs/phase28-done-check.md.
"""

from typing import Iterable, Mapping, Sequence

from agent.errors import Cancelled
from agent.loop import AnswerView, Verdict
from agent.messages import CHECK, is_request, sends_back
from agent.tools.registry import cancel_requested
from agent.tools.shell.command import MAX_TIMEOUT, run as run_command
from agent.tools.shell.sandbox import Policy, Sandbox

DONE_CHECK = "[Done check] "  # starts each notice about an answer the check did not pass
MARGIN = "| "  # starts each line the command printed, so that none reads as the runtime's words or as another message
STARTED = "[the done check starts]"  # the shell prints it before the command: without it, the sandbox did not start
MODES = ("enforce", "observe")
MAX_LINES = 20  # lines kept of each of the command's two streams in a verdict, and shown to the model: its last ones
MAX_LINE = 300  # characters kept of each


class DoneCheck:
    """A `done_check` for an Agent or for one run. It holds no state, so several runs may share one."""

    def __init__(self, command: str, sandbox: Sandbox, policy: Policy, *, rounds: int = 3, mode: str = "enforce",
                 timeout: float = 60.0, fails: Iterable[int] = (1,)):
        """`rounds` is how many answers to one request are checked before a failing one is kept. `timeout` is in
        seconds, 120 at most. `fails` are the exit codes that say the work is not done, such as (1, 2) for pytest,
        which ends with 2 when a test file does not import."""
        if not command.strip():
            raise ValueError("command must not be empty")  # a shell with nothing to do ends with 0
        if rounds < 1:
            raise ValueError("rounds must be a positive integer")  # nothing would ever be sent back
        if mode not in MODES:
            raise ValueError(f"mode must be one of: {', '.join(MODES)}")  # a misspelt "observe" would enforce
        if not 0 < timeout <= MAX_TIMEOUT:
            raise ValueError(f"timeout must be a number of seconds in (0, {MAX_TIMEOUT}]")  # no check would ever run
        self.command, self.sandbox, self.policy = command, sandbox, policy
        self.rounds, self.mode, self.timeout, self.fails = rounds, mode, timeout, frozenset(fails)

    def __call__(self, answer: AnswerView) -> Verdict:
        found, number = self.examine(), next_round(answer.history)
        details = {"round": number, "rounds": self.rounds, "command": self.command, **found}
        if self.mode == "observe":
            return Verdict("observed", details=details)
        if found["result"] == "passed":
            return Verdict("verified", details=details)
        again = number < self.rounds and not answer.last_turn
        status = "could_not_run" if found["result"] != "failed" else "refused" if again else "unverified"
        return Verdict(status, _told(status, details), details)

    def examine(self) -> dict:
        """Run the command once: {result, exit_code, timed_out, lines}, with result "passed", "failed" or
        "could_not_run". Call it before the run to see the check fail: a check that cannot fail proves nothing.

        It raises nothing: whatever keeps the command from starting or from ending is a check that could not run,
        a cancelled run included, whose answer is then kept. Only Ctrl+C stops the run here."""
        try:
            if cancel_requested():
                raise Cancelled("the run was cancelled before this command started")
            ran = run_command(f"echo '{STARTED}' >&2; {self.command}", self.sandbox, self.policy, timeout=self.timeout)
        except Exception as error:
            return {"result": "could_not_run", "exit_code": None, "timed_out": False,
                    "lines": _last_lines(f"{type(error).__name__}: {error}")}
        before, started, errors = ran["stderr"].partition(f"{STARTED}\n")
        code = ran["exit_code"] if started else None  # a sandbox that does not start ends with 1 too
        return {"result": "passed" if code == 0 else "failed" if code in self.fails else "could_not_run",
                "exit_code": code, "timed_out": ran["timed_out"],
                "lines": _last_lines(ran["stdout"]) + _last_lines(errors if started else before)}


def next_round(history: Sequence[Mapping]) -> int:
    """The round of the answer that follows `history`: one more than the refusal it answers, else 1.

    It is read from the stored conversation, so a session that another process resumes goes on counting. The way
    back to that refusal passes tool batches, other notices, summaries and an answer that the output check, or a
    refusal without a round, sent back. A request, a steering input included, or an earlier answer that stood ends it
    and starts a new count.
    """
    sent_back = False  # whether the entry after the one looked at sent it back
    for entry in reversed(history):
        if sends_back(entry) and "round" in entry.get(CHECK, ()):
            return entry[CHECK]["round"] + 1
        stood = entry["role"] == "assistant" and not entry.get("tool_calls") and not sent_back
        if stood or is_request(entry):
            return 1
        sent_back = sends_back(entry)
    return 1


def _last_lines(printed: str) -> list[str]:
    """The last MAX_LINES lines of `printed` that are not blank, each cut after MAX_LINE characters. Every line ending
    Python knows splits them, so none is left inside a line to start another without its margin."""
    lines = [line for line in printed.splitlines() if line.strip()][-MAX_LINES:]
    return [line if len(line) <= MAX_LINE else f"{line[:MAX_LINE]} [... cut]" for line in lines]


def _told(status: str, found: dict) -> str:
    """What the model reads: how the check ended, and what the command printed, each line of it behind MARGIN."""
    code = found["exit_code"]
    ended = "timed out" if found["timed_out"] else "no exit code" if code is None else f"exit code {code}"
    failed = f"the application's check failed in round {found['round']} of {found['rounds']} ({ended})"
    left = "round" if found["round"] >= found["rounds"] else "turn"
    said = {"refused": f"Your answer was not accepted: {failed}.",
            "unverified": f"The answer that follows is unverified: {failed}, and no {left} was left to fix it.",
            "could_not_run": f"The answer that follows is unchecked: the application's check could not run ({ended})."}
    about = "say what is known" if status == "could_not_run" else "are the last it printed, standard output first"
    printed = f'The lines after "|" {about}.' if found["lines"] else "It printed nothing."
    lines = [f"{DONE_CHECK}{said[status]} {printed}", *(MARGIN + line for line in found["lines"])]
    return "\n".join([*lines, *(["Fix what it reports, then answer again."] if status == "refused" else [])])
