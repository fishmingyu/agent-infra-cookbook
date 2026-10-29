"""Phase 5, offline: start an MCP server over stdio and let the agent call its tools.

examples/mcp_server.py is the server: word_count, marked read-only, and shout.
Scripted model replies call both. The server is trusted, so word_count runs
without asking and shout asks first; the approve callback stands in for a person.
"""

import json
from pathlib import Path
import sys

from agent import Agent, ScriptedClient
from agent.tools.mcp import StdioServer
from examples._common import print_agent_result

SERVER = Path(__file__).with_name("mcp_server.py")
asked = []


def approve(call: dict) -> bool:
    asked.append(call["function"]["name"])
    return True


def scripted(**kwargs):
    calls = [("mcp__example__word_count", {"text": "the quick brown fox"}), ("mcp__example__shout", {"text": "done"})]
    if kwargs["messages"][-1]["role"] == "tool":
        message = {"role": "assistant", "content": "The text has 4 words, and the server shouted DONE."}
        return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": "stop"}]})
    message = {"role": "assistant", "content": None, "tool_calls": [
        {"id": name, "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)}}
        for name, arguments in calls]}
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": "tool_calls"}]})


server = StdioServer("example", sys.executable, [str(SERVER)], trusted=True)
server.start()
try:
    print(f"server: {server.server_info['name']} {server.server_info['version']}, protocol {server.protocol_version}")
    for tool in server.tools():
        print(f"tool: {tool.name}" + ("  (asks first)" if tool.needs_approval else ""))
    agent = Agent(tools=server.tools(), compact_at=None)
    result = agent.run("Count the words of 'the quick brown fox', then shout done.",
                       approve=approve, client=ScriptedClient(scripted))
finally:
    server.close()
print("asked to approve:", asked)
print_agent_result(result)
