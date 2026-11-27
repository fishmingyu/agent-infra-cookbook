"""Phase 5, offline: approve a command, reject another, see a write outside the workspace land, and a metadata
address refused. With --sandbox auto the commands run in bubblewrap or Seatbelt, where one is available: nobody is
asked, and the write outside the workspace stops in the sandbox. Without one, the first line says every command
needs approval, and that write lands. Where bubblewrap is installed but cannot start, as on hosts that restrict user
namespaces, auto finds none; with Docker running, --sandbox docker shows the stop: the write exits 2.

Scripted model replies call run_command three times and get_text once, in a temporary
workspace. The approve callback stands in for a person: it allows everything but rm.
"""

import argparse
import json
import tempfile
from pathlib import Path

from agent import Agent, Policy, ScriptedClient, ToolRegistry, choose, command_tool
from examples._offline import safety_chat

parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
parser.add_argument("--sandbox", choices=["auto", "bwrap", "seatbelt", "docker", "none"], default="none",
                    help="where run_command runs (default: none, so each command asks)")
args = parser.parse_args()
approvals = {}


def approve(call: dict) -> bool:
    command = json.loads(call["function"]["arguments"])["command"]
    approvals[call["id"]] = not command.startswith("rm ")
    return approvals[call["id"]]


# The workspace is a folder in a temporary directory, so ../outside.txt is outside it and goes with the directory.
# The directory is made under the home directory, where no sandbox lets a command write; each lets it write to /tmp.
with tempfile.TemporaryDirectory(dir=Path.home(), prefix=".cookbook-safety-") as directory:
    workspace = Path(directory).resolve() / "project"
    workspace.mkdir()
    sandbox = choose(args.sandbox)
    try:
        tools = ToolRegistry([*ToolRegistry.from_file(), command_tool(sandbox, Policy(workspace, writable=True))])
        agent = Agent.from_files(tools=tools, compact_at=None)
        result = agent.run("Make a note, delete it, then read the cloud metadata.",
                           approve=approve, client=ScriptedClient(safety_chat()))
    finally:
        sandbox.close()
    print(f"Sandbox: {sandbox.name}" + ("" if sandbox.isolated else "; every command needs approval"))
    calls = {call["id"]: call for message in result.messages for call in message.get("tool_calls") or []}
    tool_messages = [message for message in result.messages if message["role"] == "tool"]
    for number, message in enumerate(tool_messages, 1):
        function = calls[message["tool_call_id"]]["function"]
        print(f"[tool {number}] {function['name']} {function['arguments']}")
        if message["tool_call_id"] in approvals:
            print(f"  approved: {'yes' if approvals[message['tool_call_id']] else 'no'}")
        print(f"  -> {message['content']}")
    print(f"answer: {result.content}")
    print(f"notes.txt still exists: {(workspace / 'notes.txt').exists()}")
    print(f"outside write landed: {(workspace.parent / 'outside.txt').exists()}")
