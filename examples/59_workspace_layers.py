"""Phase 18, offline: an agent fixes the July report in an upper layer; its diff is read before any of it lands.

A temporary workspace holds the July expense report, whose total leaves out Lena's 310. The file tools write to an
Overlay kept outside the workspace, so the report there stays as it was until a commit. Scripted replies stand in
for the model. In the first run it makes the report add up by deleting Lena's row: the diff shows that, and the
layer is discarded. In the second it corrects the total line, and the layer is committed.
"""

import difflib
import json
import tempfile
from pathlib import Path

from agent import Agent, ScriptedClient, ToolRegistry, file_tools
from agent.ext.workspace.overlay import Overlay

REPORT = "member,category,amount\nLena,travel,310\nBo,meals,275\nOmar,software,420\ntotal,,695\n"
RUNS = [
    ("The July total looks wrong. Make the report add up.",
     [("read_file", {"path": "july_report.csv"}),
      ("edit_file", {"path": "july_report.csv", "old_text": "Lena,travel,310\n", "new_text": ""})],
     "The rows now add up to the total, 695."),
    ("Keep every row. Correct the total line instead.",
     [("read_file", {"path": "july_report.csv"}),
      ("edit_file", {"path": "july_report.csv", "old_text": "total,,695", "new_text": "total,,1005"})],
     "The total now counts every row: 310 + 275 + 420 = 1005."),
]


def model(steps: list, answer: str):
    """A model that takes `steps` one tool call at a time, then gives `answer`."""
    def respond(messages, **options):
        done = sum(1 for message in messages if message["role"] == "tool")
        if done < len(steps):
            name, arguments = steps[done]
            message = {"role": "assistant", "content": None, "tool_calls": [{"id": f"call-{done + 1}",
                       "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)}}]}
        else:
            message = {"role": "assistant", "content": answer}
        finish = "tool_calls" if message.get("tool_calls") else "stop"
        return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": finish}]})
    return respond


def last_line(workspace: Path) -> str:
    """The report's last line as the workspace holds it, whatever the layer holds."""
    return (workspace / "july_report.csv").read_text(encoding="utf-8").splitlines()[-1]


def show_diff(overlay: Overlay, workspace: Path) -> None:
    """The layer's changes as the person reviews them: each path, then its lines, workspace first."""
    for entry in overlay.diff():
        print(f"diff: {entry['path']} {entry['change']}")
        before = (workspace / entry["path"]).read_text(encoding="utf-8").splitlines()
        after = overlay.source(workspace / entry["path"]).read_text(encoding="utf-8").splitlines()
        for line in difflib.unified_diff(before, after, lineterm="", n=0):
            if line.startswith(("-", "+")) and not line.startswith(("---", "+++")):
                print(f"  {line}")


with tempfile.TemporaryDirectory() as directory:
    workspace, store = Path(directory).resolve() / "workspace", Path(directory).resolve() / "layer"
    workspace.mkdir()
    (workspace / "july_report.csv").write_text(REPORT, encoding="utf-8")
    overlay = Overlay(workspace, store)
    tools = ToolRegistry(file_tools(workspace, layer=overlay))
    for number, (task, steps, answer) in enumerate(RUNS, 1):
        print(f"run {number}")
        print(f"you: {task}")
        agent = Agent(model="offline", client=ScriptedClient(model(steps, answer)), tools=tools, compact_at=None)
        result = agent.run(task)
        results = [message["content"] for message in result.messages if message["role"] == "tool"]
        for (name, arguments), content in zip(steps, results):
            print(f"[tool] {name} {json.dumps(arguments)}")
            print("  -> " + content.replace("\n", "\n     "))
        print(f"answer: {result.content}")
        print(f"in the workspace: {last_line(workspace)}")
        show_diff(overlay, workspace)
        if number == 1:
            print(f"discarded: {', '.join(overlay.discard())}")
        else:
            print(f"committed: {', '.join(overlay.commit())}")
        print(f"in the workspace: {last_line(workspace)}")
