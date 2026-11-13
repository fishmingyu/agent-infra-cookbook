"""Phase 6, offline: one hook at the three places the loop calls it.

Guard adds today's date to each request without storing it, refuses a write
outside drafts/ before it runs, and keeps a log of every call and whether it
ran. The same task then runs with no hook. Scripted replies stand in for the
model and print the system prompt each request carried.
"""

from dataclasses import replace
import json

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
    """Add the date to each request, refuse writes outside drafts/, and log every call."""

    def __init__(self):
        self.log = []

    def before_request(self, request):
        return replace(request, system=f"{request.system} Today is Friday.")  # for this request; never stored

    def before_tool(self, name, arguments, request):
        path = arguments.get("path")  # the model's value, not yet checked against the schema
        if name == "write_file" and not (isinstance(path, str) and path.startswith("drafts/")):
            return "only files under drafts/ may be written"
        return None

    def after_tool(self, call, message, request):
        ran = request.run.audit[-1]["ran"]  # the loop's record of this call
        self.log.append(f"{call['function']['name']} {'ran' if ran else 'refused'}")
        return message


def model(messages, tools=(), **params):
    print(f"  request: system {messages[0]['content']!r}")
    if messages[-1]["role"] == "tool":  # the results are back
        message = {"role": "assistant", "content": " | ".join(m["content"] for m in messages if m["role"] == "tool")}
    else:
        calls = [{"path": "config.env", "text": "API_KEY="}, {"path": "drafts/plan.md", "text": "Ship on Monday."}]
        message = {"role": "assistant", "content": None, "tool_calls": [
            {"id": f"call-{i}", "type": "function", "function": {"name": "write_file", "arguments": json.dumps(arguments)}}
            for i, arguments in enumerate(calls)]}
    finish = "tool_calls" if message.get("tool_calls") else "stop"
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": finish}]})


for hooks in ([Guard()], []):
    FILES.clear()
    FILES.update({"drafts/plan.md": "Ship on Friday.", "config.env": "API_KEY=sk-live-1234"})
    print("hooks=[Guard()]:" if hooks else "hooks=[]:")
    agent = Agent(model="offline", client=ScriptedClient(model), tools=TOOLS, system_prompt="You manage files.",
                  hooks=hooks, compact_at=None)
    session = JSONSession()
    result = agent.run("Check the config, then move the plan to Monday.", session=session)
    print("  answer:", result.content)
    print("  stored:", [item["role"] for item in session.get_items()])
    print("  log:", hooks[0].log if hooks else "no hook")
    print("  files:", FILES)
