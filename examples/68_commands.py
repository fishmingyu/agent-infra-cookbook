"""Phase 18, offline: what run_command gives a command, and what it holds back.

A temporary workspace holds the report assistant's export module, whose total leaves out the first expense, its
tests, a slow test and an export script that logs every row. Scripted replies stand in for the model. It runs the
tests, which fail, and all of their output comes back. It runs the export, which prints 2,000,000 bytes of log and
then the wrong total: the first and last 8,000 bytes come back, the total among them, and the whole log is saved in
.agent-output, in a file the cut names. The model searches that file for a row from the middle the cut left out.
It runs the slow test, which takes 2 seconds, with a limit of 1: the command is killed and the model is told it timed
out. With a limit of 5 the test passes. Last, it prints two variables the host set: the year arrives, the token does
not, since its name holds TOKEN. The commands run in bubblewrap or Seatbelt when the machine has one; without either
they run as they are, and the approve callback stands in for the person who approves each command. A saved file's
name is new on every run, so the example prints it as <id>.
"""

import json
import os
import re
import tempfile
from pathlib import Path

from agent import Agent, Policy, ScriptedClient, ToolRegistry, choose, command_tool

EXPORT = '''"""Export the expense report as CSV."""


def total(expenses):
    return sum(expense["amount"] for expense in expenses[1:])
'''
TESTS = '''import unittest

from report_export import total


class Export(unittest.TestCase):
    def test_the_total_counts_every_expense(self):
        self.assertEqual(total([{"amount": 310}, {"amount": 275}]), 585)
'''
SLOW_TEST = '''import time
import unittest


class SlowExport(unittest.TestCase):
    def test_a_long_report(self):
        time.sleep(2)  # stands in for a test that exports a year of expenses
'''
# 99,999 rows of 20 bytes each and a last line of 20: 2,000,000 bytes, the wrong total at the end.
EXPORT_LOG = '''from report_export import total

for row in range(99_999):
    print(f"exported row {row:>6}")
print(f"total {total([{'amount': 310}, {'amount': 275}])}, not 585.")
raise SystemExit(1)
'''
SLOW = "python3 -B -m unittest -q test_slow_export"  # -B: nothing writes bytecode into the workspace
SEARCH = "grep -n -w 50000 {saved}"  # a row from the middle of the log, in the file the cut names
STEPS = [
    {"command": "python3 -B -m unittest -q test_report_export"},
    {"command": "python3 -B export_log.py"},
    {"command": SEARCH},
    {"command": SLOW, "timeout": 1},
    {"command": SLOW, "timeout": 5},
    {"command": "echo year=$REPORT_YEAR token=${REPORT_API_TOKEN:-unset}"},
]


SAVED = re.compile(r"; all of it is in (\S+) \.\.\.\]")  # the file a cut names
ID = re.compile(r"[0-9a-f]{32}")  # a saved file's name, new on every run


def model(messages, **options):
    """Run the next command, searching the file the last cut named; after the last one, answer from what came back."""
    done = sum(1 for message in messages if message["role"] == "tool")
    if done < len(STEPS):
        arguments = dict(STEPS[done])
        if "{saved}" in arguments["command"]:
            stdout = json.loads(messages[-1]["content"])["stdout"]
            arguments["command"] = arguments["command"].format(saved=SAVED.search(stdout).group(1))
        message = {"role": "assistant", "content": None, "tool_calls": [{"id": f"step-{done + 1}", "type": "function",
                   "function": {"name": "run_command", "arguments": json.dumps(arguments)}}]}
    else:
        # The slow test's second run decides what the answer says of it: on a machine under load even 5 seconds may
        # not be enough, and then the answer says so.
        slow = [json.loads(message["content"]) for message in messages if message["role"] == "tool"][4]
        verdict = "passes with 5 seconds" if slow["exit_code"] == 0 else (
            "times out even with 5 seconds" if slow["timed_out"] else "fails even with 5 seconds")
        message = {"role": "assistant", "content": "The total test fails: 275, not 585. The export's whole log was "
                   f"saved, and row 50,000 is on its line 50,001. The slow test {verdict}, and the token is not "
                   "visible to commands."}
    finish = "tool_calls" if message.get("tool_calls") else "stop"
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": finish}]})


def stream(name: str, text: str) -> str:
    """One output stream as the model gets it: its size, where the middle was cut, and how it ends."""
    if not text:
        return f"{name}: nothing"
    lines = [line for line in text.splitlines() if line.strip()]
    cut = next((line for line in lines if line.startswith("[... ")), "")
    kept = len(text.encode()) - (len(cut.encode()) + 2 if cut else 0)
    if cut:
        omitted = int(cut.split()[1])
        return (f"{name}: {kept + omitted:,} bytes printed, {kept:,} came back, cut in the middle: {cut}\n"
                f"     it ends: {lines[-1]}")
    return f"{name}: {kept:,} bytes, all of it; it ends: {' · '.join(lines[-2:])}"


def shown(content: str) -> str:
    """A run_command result as the example prints it."""
    result = json.loads(content)
    exit_code = result["exit_code"]
    head = f"exit code {'none' if exit_code is None else exit_code}, timed out: {'yes' if result['timed_out'] else 'no'}"
    return "\n     ".join([head, stream("stdout", result["stdout"]), stream("stderr", result["stderr"])])


# The host's variables: commands get the year, and nothing whose name holds KEY, SECRET or TOKEN. The rule reads
# names only: a credential under another name, or in a file, reaches them.
os.environ.update(REPORT_YEAR="2026", REPORT_API_TOKEN="tok-not-for-commands")

with tempfile.TemporaryDirectory() as directory:
    workspace = Path(directory)
    for name, text in [("report_export.py", EXPORT), ("test_report_export.py", TESTS),
                       ("test_slow_export.py", SLOW_TEST), ("export_log.py", EXPORT_LOG)]:
        (workspace / name).write_text(text, encoding="utf-8")
    sandbox = choose("auto")
    try:
        tools = ToolRegistry([command_tool(sandbox, Policy(workspace.resolve()), save_output=True)])
        agent = Agent(model="offline", client=ScriptedClient(model), tools=tools, compact_at=None)
        task = "Run the report's tests and its export, and tell me what fails."
        print(f"you: {task}")
        result = agent.run(task, approve=lambda call: True)
    finally:
        sandbox.close()
    calls = [call for message in result.messages for call in message.get("tool_calls") or ()]
    for call in calls:
        content = next(message["content"] for message in result.messages
                       if message["role"] == "tool" and message["tool_call_id"] == call["id"])
        print(ID.sub("<id>", f"[tool] run_command {call['function']['arguments']}"))
        print(ID.sub("<id>", f"  -> {shown(content)}"))
    print(f"answer: {result.content}")
