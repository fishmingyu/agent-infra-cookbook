"""Phase 6, offline: hooks shape each request from the run's context, and guard and rewrite tool calls.

One agent serves a viewer and an editor. A hook writes the system prompt for the
person, offers an editor both tools and a viewer only read_file, and reminds the
model of the files attached to this run without storing the reminder. Another
refuses writes outside drafts/ and masks keys in tool results. Scripted replies
stand in for the model and print what each request offered.
"""

from dataclasses import replace
import json
import re

from agent import Agent, Hook, JSONSession, ScriptedClient, Tool, run_context

FILES = {"drafts/plan.md": "Ship on Friday.", "config.env": "API_KEY=sk-live-1234"}


def read_file(path: str) -> str:
    return FILES.get(path, f"no file {path}")


def write_file(path: str, text: str) -> str:
    FILES[path] = text
    return f"wrote {path} for {run_context()['name']}"  # a tool reads the run's context too


PATH = {"path": {"type": "string"}}
TOOLS = [Tool("read_file", "Read a file", {"type": "object", "properties": PATH, "required": ["path"]}, read_file),
         Tool("write_file", "Write a file", {"type": "object", "properties": {**PATH, "text": {"type": "string"}},
                                             "required": ["path", "text"]}, write_file)]


class ForThePerson(Hook):
    """What the model sees depends on who it works for; nothing here is stored."""

    def before_request(self, request):
        person = request.context
        tools = request.tools if person["role"] == "editor" else request.tools.only(["read_file"])
        system = f"{request.system} You help {person['name']}, whose role is {person['role']}."
        attached = {"role": "user", "content": f"(Attached: {', '.join(person['attached'])})"}
        return replace(request, system=system, tools=tools, messages=[*request.messages, attached])


class Guard(Hook):
    """Refuse writes outside drafts/, and keep keys out of the conversation."""

    def before_tool(self, name, arguments, request):
        path = arguments.get("path")  # the model's value, not yet checked against the schema
        if name == "write_file" and not (isinstance(path, str) and path.startswith("drafts/")):
            return "only files under drafts/ may be written"
        return None

    def after_tool(self, call, message, request):
        return {**message, "content": re.sub(r"sk-[\w-]+", "[key masked]", message["content"])}


def model(messages, tools=(), **params):
    offered = [tool["function"]["name"] for tool in tools]
    print(f"  request: tools {offered}, system {messages[0]['content']!r}, last {messages[-1]['content']!r}")
    if messages[-2]["role"] == "tool":  # the results are back; the reminder comes after them
        message = {"role": "assistant", "content": " | ".join(m["content"] for m in messages if m["role"] == "tool")}
    else:
        calls = [("read_file", {"path": "config.env"})]
        if "write_file" in offered:
            calls += [("write_file", {"path": "config.env", "text": "API_KEY="}),
                      ("write_file", {"path": "drafts/plan.md", "text": "Ship on Monday."})]
        message = {"role": "assistant", "content": None, "tool_calls": [
            {"id": f"call-{i}", "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)}}
            for i, (name, arguments) in enumerate(calls)]}
    finish = "tool_calls" if message.get("tool_calls") else "stop"
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": finish}]})


agent = Agent(model="offline", client=ScriptedClient(model), tools=TOOLS, system_prompt="You manage files.",
              hooks=[ForThePerson(), Guard()], compact_at=None)
for person in ({"name": "Ada", "role": "viewer", "attached": ["notes.txt"]},
               {"name": "Bo", "role": "editor", "attached": ["plan.md", "todo.md"]}):
    print(f"{person['name']}, {person['role']}:")
    session = JSONSession()
    result = agent.run("Check the config, then move the plan to Monday.", session=session, context=person)
    print("  answer:", result.content)
    print("  stored:", [item["role"] for item in session.get_items()])
print("files:", FILES)
