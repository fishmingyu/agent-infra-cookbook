"""Phase 5, offline: start an MCP server over stdio and let the agent use its tools, a resource and a prompt.

examples/mcp_server.py is the server: word_count, marked read-only, and shout;
a resource with a style guide; a prompt that asks for a count. The prompt,
filled in, is the request. Scripted model replies read the resource, then call
both tools. The server is trusted, so word_count runs without asking and shout
asks first; the approve callback stands in for a person.
"""

import json
from pathlib import Path
import sys

from agent import Agent, ScriptedClient
from agent.mcp import McpServers, StdioServer
from examples._common import print_agent_result

SERVER = Path(__file__).with_name("mcp_server.py")
asked = []


def approve(call: dict) -> bool:
    asked.append(call["function"]["name"])
    return True


def scripted(**kwargs):
    done = [message["tool_call_id"] for message in kwargs["messages"] if message["role"] == "tool"]
    if not done:
        calls = [("read_mcp_resource", {"server": "example", "uri": "note://style"})]
    elif len(done) == 1:
        calls = [("mcp__example__word_count", {"text": "the quick brown fox"}),
                 ("mcp__example__shout", {"text": "done"})]
    else:
        message = {"role": "assistant", "content": "The text has 4 words, and the server shouted DONE."}
        return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": "stop"}]})
    message = {"role": "assistant", "content": None, "tool_calls": [
        {"id": name, "type": "function", "function": {"name": name, "arguments": json.dumps(arguments)}}
        for name, arguments in calls]}
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": "tool_calls"}]})


with McpServers([StdioServer("example", sys.executable, [str(SERVER)], trusted=True)]) as servers:
    [server] = servers.servers
    print(f"server: {server.server_info['name']} {server.server_info['version']}, protocol {server.protocol_version}")
    for tool in servers.tools():
        print(f"tool: {tool.name}" + ("  (asks first)" if tool.needs_approval else ""))
    for resource in server.resources():
        print(f"resource: {resource['uri']}  {resource['description']}")
    [(_, prompt)] = servers.prompts()
    [request] = servers.get_prompt("example", prompt["name"], {"text": "the quick brown fox"})
    print(f"prompt {prompt['name']}: {request['content']!r}")
    agent = Agent(tools=[*servers.tools(), *servers.resource_tools()], compact_at=None)
    result = agent.run(request["content"], approve=approve, client=ScriptedClient(scripted))
print("asked to approve:", asked)
print_agent_result(result)
