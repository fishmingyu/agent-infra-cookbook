"""Phase 6, offline: keep facts between conversations, one scope per person.

Ada tells the agent her preference in one conversation; the model saves it with
`remember`. In a new conversation, with a new session and a new `Memory` read from
the same file, the fact is in the system prompt. Bo, in his own scope, sees none
of Ada's facts. Scripted replies stand in for the model.
"""

import json
from pathlib import Path
import tempfile

from agent import Agent, JSONSession, ScriptedClient
from agent.ext.memory import Memory


def model(messages, **params):
    print(f"  system: {messages[0]['content']!r}")
    if messages[-1]["content"].startswith("Remember"):  # the person asked to remember something
        text = messages[-1]["content"].removeprefix("Remember: ")
        message = {"role": "assistant", "content": None, "tool_calls": [{"id": "save", "type": "function",
                   "function": {"name": "remember", "arguments": json.dumps({"text": text})}}]}
    elif messages[-1]["role"] == "tool":
        message = {"role": "assistant", "content": "Saved."}
    else:
        message = {"role": "assistant", "content": "Hello."}
    finish = "tool_calls" if message.get("tool_calls") else "stop"
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": finish}]})


def conversation(path: Path, user: str, prompt: str) -> None:
    memory = Memory(path, scope=lambda context: context["user"])  # read again, as a new process would
    agent = Agent(model="offline", client=ScriptedClient(model), tools=memory.tools(), hooks=[memory.hook()],
                  system_prompt="You are a helpful assistant.", compact_at=None)
    print(f"{user}: {prompt}")
    print("  answer:", agent.run(prompt, session=JSONSession(), context={"user": user}).content)


with tempfile.TemporaryDirectory() as directory:
    path = Path(directory) / "memory.json"
    conversation(path, "ada", "Remember: Ada prefers answers in one sentence.")
    conversation(path, "ada", "What is a context window?")
    conversation(path, "bo", "What is a context window?")
    print("file:", path.read_text(encoding="utf-8").replace("\n", ""))
