"""An agent in one file, with Python's standard library and nothing else.

    export OPENROUTER_API_KEY=sk-or-...
    python3 one_file_agent.py

It works in the folder you start it in, and asks you before it runs a command: that question is all that stands
between the model and your files. docs/one-file-agent.md writes this file in four steps, and says what a real agent
adds to it.
"""

import json
import os
import subprocess
from urllib.request import Request, urlopen

URL = "https://openrouter.ai/api/v1/chat/completions"
MODEL = os.environ.get("OPENROUTER_MODEL", "deepseek/deepseek-v4.1-flash")
SYSTEM = f"You are a coding assistant, working in {os.getcwd()}. Look with your tool before you answer."

# What the model sees of a tool: its name, what it does, and the arguments it takes. The function under it is what runs.
TOOLS = [{"type": "function", "function": {
    "name": "run_command",
    "description": "Run a shell command and return what it prints.",
    "parameters": {"type": "object", "properties": {"command": {"type": "string"}}, "required": ["command"]},
}}]


def run_command(command):
    if input(f"  run {command!r}? [y/N] ").strip().lower() != "y":
        return "The user said no."
    done = subprocess.run(command, shell=True, capture_output=True, text=True, timeout=60)
    return f"exit code {done.returncode}\n{done.stdout}{done.stderr}"[:20_000]


def call_tool(call):
    """Run one call the model asked for. An error is a result too: the model reads it and can try again."""
    try:
        function = {"run_command": run_command}[call["function"]["name"]]
        return function(**json.loads(call["function"]["arguments"]))
    except Exception as error:
        return f"{type(error).__name__}: {error}"


def ask(messages):
    """Send all the messages to the model and return its reply, which is one more message."""
    body = json.dumps({"model": MODEL, "messages": messages, "tools": TOOLS}).encode()
    headers = {"Authorization": f"Bearer {os.environ['OPENROUTER_API_KEY']}", "Content-Type": "application/json"}
    with urlopen(Request(URL, body, headers), timeout=120) as response:
        return json.load(response)["choices"][0]["message"]


def run(messages, max_turns=10):
    """Ask, run the calls and ask again with their results, until a reply has no call: that is the answer."""
    for _ in range(max_turns):
        reply = ask(messages)
        calls = reply.get("tool_calls")
        if not calls:
            messages.append(reply)
            return reply["content"]
        results = [{"role": "tool", "tool_call_id": call["id"], "content": call_tool(call)} for call in calls]
        messages += [reply, *results]
    raise RuntimeError(f"no answer after {max_turns} requests")


if __name__ == "__main__":
    messages = [{"role": "system", "content": SYSTEM}]  # all the agent remembers, sent whole with every request
    while text := input("you: "):  # an empty line ends the conversation
        messages.append({"role": "user", "content": text})
        print("agent:", run(messages))
