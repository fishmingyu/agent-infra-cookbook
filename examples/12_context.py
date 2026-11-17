"""Phase 6, offline: one hook at the three places the loop calls it.

Guard adds a fact the application knows to each request without storing it,
refuses a write to config.env before it runs, and masks the key in a result
before the model reads it. The same task then runs with no hook. Scripted
replies stand in for the model and print the system prompt each request carried.
"""

from dataclasses import replace
import json
import re

from agent import Agent, Hook, JSONSession, ScriptedClient, Tool

FILES = {}


def read_file(path: str) -> str:
    return FILES.get(path, f"no file {path}")


def write_file(path: str, text: str) -> str:
    FILES[path] = text
    return f"wrote {path}"


PATH = {"path": {"type": "string"}}
TOOLS = [Tool("read_file", "Read a file", {"type": "object", "properties": PATH, "required": ["path"]}, read_file),
         Tool("write_file", "Write a file", {"type": "object", "properties": {**PATH, "text": {"type": "string"}},
                                             "required": ["path", "text"]}, write_file)]


class Guard(Hook):
    """Add a known fact to each request, refuse writes to config.env, and mask keys in results."""

    def before_request(self, request):
        # For this request only; the session never stores the line.
        return replace(request, system=f"{request.system} The user prefers short answers.")

    def before_tool(self, name, arguments, request):
        if name == "write_file" and arguments.get("path") == "config.env":  # the model's value, not yet checked
            return "config.env may not be written"
        return None

    def after_tool(self, call, message, request):
        return {**message, "content": re.sub(r"sk-[\w-]+", "[key masked]", message["content"])}  # what the model reads


def model(messages, tools=(), **params):
    print(f"  request: system {messages[0]['content']!r}")
    if messages[-1]["role"] == "tool":  # the results are back
        message = {"role": "assistant", "content": " | ".join(m["content"] for m in messages if m["role"] == "tool")}
    else:
        calls = [("read_file", {"path": "config.env"}), ("write_file", {"path": "config.env", "text": "API_KEY="})]
        message = {"role": "assistant", "content": None, "tool_calls": [
            {"id": f"call-{i}", "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)}}
            for i, (name, arguments) in enumerate(calls)]}
    finish = "tool_calls" if message.get("tool_calls") else "stop"
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": finish}]})


for hooks in ([Guard()], []):
    FILES.clear()
    FILES.update({"config.env": "API_KEY=sk-live-1234"})
    print("hooks=[Guard()]:" if hooks else "hooks=[]:")
    agent = Agent(model="offline", client=ScriptedClient(model), tools=TOOLS, system_prompt="You manage files.",
                  hooks=hooks, compact_at=None)
    session = JSONSession()
    result = agent.run("Check the config, then clear its key.", session=session)
    print("  answer:", result.content)
    print("  stored:", [item["role"] for item in session.get_items()])
    print("  files:", FILES)
