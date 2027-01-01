"""Phase 10, offline: in plan mode the model may read, and write only plan.md; the person approves; then it builds.

Plan mode is one permission rule, not a planner. The `Capabilities` hook reads the mode from the run's context, as
it reads a user elsewhere: in "plan" the model may read and search every file, and write or edit only plan.md; in
"build" it may use every tool. The loop, the tools and the session stay the same. Scripted replies stand in for the
model: in plan mode it reads the export module, tries to fix it at once and is refused, then writes its plan. The
person reads plan.md and approves, and the next turn runs in build mode on the same session, where the model reads
its plan and makes the edit. Everything works in a temporary workspace.
"""

import json
import tempfile
from pathlib import Path

from agent import Agent, JSONSession, ScriptedClient, file_tools
from agent.ext.safety.capabilities import Capabilities
from examples._offline import sequence_chat

EXPORT = '''def total(expenses):
    return sum(expense["amount"] for expense in expenses[1:])


def reminders(expenses):
    """The expenses after the first, which the reminder email lists."""
    return expenses[1:]
'''
PLAN = ("1. total() starts at expenses[1:], so it leaves out the first expense: sum every expense.\n"
        "2. Leave reminders() as it is: it skips the first expense on purpose.\n")
FIX = {"path": "report_export.py", "old_text": "for expense in expenses[1:])", "new_text": "for expense in expenses)"}
STEPS = [
    [("read_file", {"path": "report_export.py"})],
    [("edit_file", FIX)],  # too early: plan mode lets edits reach plan.md only
    [("write_file", {"path": "plan.md", "content": PLAN})],
    "The plan is in plan.md.",
    [("read_file", {"path": "plan.md"})],
    [("edit_file", FIX)],
    "total() now adds every expense; reminders() is unchanged.",
]


def anything(arguments, context):
    return True


def only_the_plan(arguments, context):
    """Plan mode's rule for write_file and edit_file: the path, links followed, is plan.md and nothing else."""
    workspace = context["workspace"]
    return (workspace / arguments["path"]).resolve() == workspace / "plan.md"


def plan_mode(tools):
    """One permission rule keyed by the run's mode: in plan, read anything and write only plan.md; in build, all."""
    rules = {"plan": {"read_file": anything, "search_files": anything,
                      "write_file": only_the_plan, "edit_file": only_the_plan},
             "build": {tool.name: anything for tool in tools}}
    return Capabilities(rules, principal=lambda context: context["mode"])


with tempfile.TemporaryDirectory(prefix="cookbook-plan-mode-") as directory:
    workspace = Path(directory).resolve()
    (workspace / "report_export.py").write_text(EXPORT)
    tools = file_tools(workspace, writable=True)
    agent = Agent(model="offline", tools=tools, hooks=[plan_mode(tools)], client=ScriptedClient(sequence_chat(STEPS)),
                  compact_at=None)
    session = JSONSession()
    turns = [("plan", "total() leaves out the first expense. Plan the fix."),
             ("build", "The plan is approved. Carry it out.")]
    shown_calls = set()  # a run's messages begin with the session's earlier turns
    for mode, task in turns:
        result = agent.run(task, session=session, context={"mode": mode, "workspace": workspace})
        replies = {message["tool_call_id"]: message["content"] for message in result.messages
                   if message["role"] == "tool"}
        for call in (call for message in result.messages for call in message.get("tool_calls") or ()
                     if call["id"] not in shown_calls):
            shown_calls.add(call["id"])
            arguments = json.loads(call["function"]["arguments"])
            reply = replies[call["id"]]
            refused = reply.startswith('{"error"') and json.loads(reply)["error"]["type"] == "Refused"
            shown = f"refused: {json.loads(reply)['error']['message']}" if refused else "allowed"
            print(f"{mode:<5}  {call['function']['name']} {arguments['path']}: {shown}")
        print(f"{mode:<5}  answer: {result.content}")
        if mode == "plan":
            print("plan.md, which the person reads and approves:")
            print("".join(f"  {line}" for line in (workspace / "plan.md").read_text().splitlines(True)), end="")
    print("total() now:", (workspace / "report_export.py").read_text().splitlines()[1].strip())
