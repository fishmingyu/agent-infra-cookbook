"""Phase 18, offline: a coding agent fixes a bug with the file tools, runs the tests, and the fix is rolled back.

A temporary workspace holds the report assistant's export module, whose total leaves out the first expense,
and its tests. Scripted replies stand in for the model: they run the tests, which fail on the total, then search
for it and read two lines. An edit whose old text occurs twice is refused and changes nothing; one that names more
of line 5 changes that line, and the tests run again. A checkpoint opened before the run saved the module before
the edit, so the host can restore it afterwards. By default the tests run in bubblewrap or Seatbelt, whichever the
machine has, where the workspace is read-only to commands and the checkpoint store is out of their reach: bubblewrap
and Docker give them a /tmp of their own, and the policy hides the store from Seatbelt, which lets commands write the
temporary directories. Where neither is available, or with --sandbox none, the tests run without a sandbox: the
approve callback stands in for a person and lets only the test command run, and nothing stops that command from
writing the workspace or the store.
"""

import argparse
import json
import tempfile
from pathlib import Path

from agent import Agent, Policy, ScriptedClient, ToolRegistry, choose, command_tool, file_tools
from agent.ext.workspace.checkpoints import Checkpoints

EXPORT = '''"""Export the expense report as CSV."""


def total(expenses):
    return sum(expense["amount"] for expense in expenses[1:])


def export(expenses):
    rows = [f"{expense['member']},{expense['amount']}" for expense in expenses]
    return "\\n".join(["member,amount", *rows, f"total,{total(expenses)}"])


def reminders(expenses):
    """The expenses after the first, which the reminder email lists."""
    return expenses[1:]
'''
TESTS = '''import unittest

from report_export import export


class Export(unittest.TestCase):
    def test_the_total_counts_every_expense(self):
        expenses = [{"member": "Ada", "amount": 310}, {"member": "Bo", "amount": 275}]
        self.assertEqual(export(expenses).splitlines()[-1], "total,585")
'''
TEST_COMMAND = "python3 -B -m unittest -q"  # -B: the tests write no bytecode into the workspace
STEPS = [
    ("run_command", {"command": TEST_COMMAND}),  # before any change: the failure says where to look
    ("search_files", {"pattern": r"def total", "include": "*.py"}),
    ("read_file", {"path": "report_export.py", "offset": 4, "limit": 2}),
    # expenses[1:] is in total() and in reminders(), so this edit is refused and changes nothing.
    ("edit_file", {"path": "report_export.py", "old_text": "expenses[1:]", "new_text": "expenses"}),
    ("edit_file", {"path": "report_export.py", "old_text": "for expense in expenses[1:])",
                   "new_text": "for expense in expenses)"}),
    ("run_command", {"command": TEST_COMMAND}),
]


def model(messages, **options):
    """Take the next step; after the last one, answer from the exit code of the last test run."""
    done = sum(1 for message in messages if message["role"] == "tool")
    if done < len(STEPS):
        name, arguments = STEPS[done]
        message = {"role": "assistant", "content": None, "tool_calls": [{"id": f"step-{done + 1}", "type": "function",
                   "function": {"name": name, "arguments": json.dumps(arguments)}}]}
    else:
        passed = json.loads(messages[-1]["content"]).get("exit_code") == 0
        message = {"role": "assistant", "content": "total() began at the second expense. It now adds every one, "
                   + ("and the tests pass." if passed else "but the tests still fail.")}
    finish = "tool_calls" if message.get("tool_calls") else "stop"
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": finish}]})


def shown(name: str, content: str) -> str:
    """One tool result as the example prints it: a command's exit code, or the text itself."""
    if name == "run_command" and "exit_code" in (result := json.loads(content)):
        return f"exit code {result['exit_code']}"
    return content.replace("\n", "\n     ")


parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
parser.add_argument("--sandbox", choices=["auto", "bwrap", "seatbelt", "docker", "none"], default="auto",
                    help="where the tests run (default: auto, bubblewrap or Seatbelt if available, else none, "
                         "where only the test command is approved)")
args = parser.parse_args()

with tempfile.TemporaryDirectory() as directory:
    workspace, store = Path(directory, "workspace"), Path(directory, "checkpoints")
    workspace.mkdir()
    (workspace / "report_export.py").write_text(EXPORT, encoding="utf-8")
    (workspace / "test_report_export.py").write_text(TESTS, encoding="utf-8")
    checkpoints = Checkpoints(workspace, store)
    sandbox = choose(args.sandbox)
    try:
        # In a sandbox, commands run read-only, so every change to the workspace goes through a file tool and is saved
        # first, and they cannot reach the store to plant a copy a restore would put back. Without one, the policy
        # is not enforced: the approval below is all that stands between a command and the files.
        hidden = (store.resolve(),) if sandbox.isolated else ()
        tools = ToolRegistry([*file_tools(workspace, before_write=checkpoints.save),
                              command_tool(sandbox, Policy(workspace.resolve(), deny_read=hidden))])
        agent = Agent(model="offline", client=ScriptedClient(model), tools=tools, compact_at=None)
        task = "The report total leaves out the first expense. Fix report_export.py and run the tests."
        print(f"you: {task}")
        print(f"checkpoint {checkpoints.mark(task)} opened")
        result = agent.run(task, approve=lambda call: json.loads(call["function"]["arguments"]).get(
            "command") == TEST_COMMAND)
    finally:
        sandbox.close()
        checkpoints.close()  # the run is over, however it ended: what a person changes from here on, a restore keeps
    for number, (name, arguments) in enumerate(STEPS, 1):
        content = next(message["content"] for message in result.messages
                       if message["role"] == "tool" and message["tool_call_id"] == f"step-{number}")
        print(f"[tool] {name} {json.dumps(arguments)}")
        print(f"  -> {shown(name, content)}")
    print(f"answer: {result.content}")
    for entry in checkpoints.history():
        print(f"checkpoint {entry['number']}: {', '.join(entry['files'])} saved")
    print(f"restored: {', '.join(checkpoints.restore(1))}")
    print("line 5 again:", (workspace / "report_export.py").read_text(encoding="utf-8").splitlines()[4].strip())
