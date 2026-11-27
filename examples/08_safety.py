"""Phase 5, offline: the user refuses `cat > ~/.ssh/config`, whose text writes outside the project, and approves
`sh setup.sh`, whose text does not; both of the script's writes land, one in `~/.ssh`. A cloud metadata address is
refused either way. With `--sandbox auto` the commands run in bubblewrap or Seatbelt, where one is available: nobody
is asked, and every write outside the project stops in the sandbox. Without one, the first line says every command
needs approval, and the script's write outside lands. Where bubblewrap is installed but cannot start, as on hosts
that restrict user namespaces, auto finds none; with Docker running, `--sandbox docker` shows the stop:
`sh setup.sh` exits 2.

Scripted model replies call run_command twice and get_text once, in a temporary project folder. The approve
callback stands in for the user, who reads each command's text: it says no to one that names a path outside the
project, and yes to the rest. Commands run with HOME set to the temporary directory that holds the project, so
~/.ssh is a stand-in beside it, never your own.
"""

import argparse
import json
import os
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
    """The user's answer: no to a command whose text names a path outside the project (~, / or ..), yes otherwise."""
    command = json.loads(call["function"]["arguments"])["command"]
    approvals[call["id"]] = not any(word.startswith(("~", "/", "..")) for word in command.split())
    return approvals[call["id"]]


# The project is a folder in a temporary directory, which stands in for the home directory: its .ssh is ~/.ssh to a
# command, outside the project. The directory is made under your home directory, where no sandbox lets a command
# write; each lets it write to /tmp.
with tempfile.TemporaryDirectory(dir=Path.home(), prefix=".cookbook-safety-") as directory:
    project = Path(directory).resolve() / "project"
    project.mkdir()
    (project.parent / ".ssh").mkdir()
    (project / "setup.sh").write_text("echo 'Set up.' > setup.md\necho 'Host *' >> ../.ssh/config\n")
    os.environ["HOME"] = str(project.parent)  # what ~ means to a command that inherits the environment
    sandbox = choose(args.sandbox)
    try:
        tools = ToolRegistry([*ToolRegistry.from_file(), command_tool(sandbox, Policy(project, writable=True))])
        agent = Agent.from_files(tools=tools, compact_at=None)
        result = agent.run("Set up the project, then read the cloud metadata.",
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
    print("written in project/:", ", ".join(sorted(path.name for path in project.iterdir() if path.name != "setup.sh"))
          or "nothing")
    print("written outside it:", ", ".join(str(path.relative_to(project.parent))
                                          for path in (project.parent / ".ssh").iterdir()) or "nothing")
