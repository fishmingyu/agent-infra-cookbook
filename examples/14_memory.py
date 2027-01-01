"""Phase 6, offline: keep facts between conversations.

You tell the agent a preference in one conversation; the model saves it with
`remember`, after you approve the save. In a new conversation, with a new
session and a new `Memory` read from the same file, the fact is listed after the
system prompt. Asked to forget it, the model calls `forget`; the list stays for
the rest of that conversation, and the one after it starts without the fact.
Scripted replies stand in for the model.
"""

import json
from pathlib import Path
import tempfile

from agent import Agent, JSONSession, ScriptedClient
from agent.ext.memory.memory import HEADING, Memory


def model(messages, **params):
    print(f"  system: {messages[0]['content']!r}")
    if messages[1]["content"].startswith(HEADING):
        print(f"  listed: {messages[1]['content'].removeprefix(HEADING).strip()!r}")
    last = messages[-1]
    if last["role"] == "tool":
        message = {"role": "assistant", "content": "Done."}
    elif last["content"].startswith(("Remember: ", "Forget fact ")):
        name, arguments = (("remember", {"text": last["content"].removeprefix("Remember: ")})
                           if last["content"].startswith("Remember") else
                           ("forget", {"id": int(last["content"].removeprefix("Forget fact ").rstrip("."))}))
        message = {"role": "assistant", "content": None, "tool_calls": [{"id": "call", "type": "function",
                   "function": {"name": name, "arguments": json.dumps(arguments)}}]}
    else:  # a scripted answer, in one sentence
        message = {"role": "assistant", "content": "The text a model can read at once."}
    finish = "tool_calls" if message.get("tool_calls") else "stop"
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": finish}]})


def approve(call) -> bool:
    print(f"  approve {call['function']['name']}? yes")
    return True


def conversation(path: Path, prompt: str) -> None:
    memory = Memory(path, needs_approval=True)  # read again, as a new process would
    agent = Agent(model="offline", client=ScriptedClient(model), tools=memory.tools(), hooks=[memory.hook()],
                  system_prompt="You are a helpful assistant.", compact_at=None)
    print(f"you: {prompt}")
    print("  answer:", agent.run(prompt, session=JSONSession(), approve=approve).content)


with tempfile.TemporaryDirectory() as directory:
    path = Path(directory) / "memory.json"
    conversation(path, "Remember: The user prefers answers in one sentence.")
    conversation(path, "What is a context window?")
    conversation(path, "Forget fact 1.")
    conversation(path, "What is a context window?")
    print("file:", path.read_text(encoding="utf-8").replace("\n", ""))
