"""A minimal MCP server over stdio, for the offline example: two tools, a resource and a prompt,
standard library only.

--many-tools adds 98 uppercase aliases for the large-catalog discovery example.
--archive offers two read-only receipt tools instead, for the loading example.

It answers `initialize`, `tools/list`, `tools/call`, `resources/list`,
`resources/read`, `prompts/list` and `prompts/get`, one JSON-RPC message per
line, and exits when its standard input closes. Run it through agent.mcp, as
examples/11_mcp.py does, rather than by hand.
"""

from __future__ import annotations  # started by the machine's own python3, which can be older than uv's

import json
import sys

TOOLS = [
    {"name": "word_count", "description": "Count the words of a text.",
     "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]},
     "annotations": {"readOnlyHint": True}},
    {"name": "shout", "description": "Return a text in capital letters.",
     "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}}, "required": ["text"]}},
]

if "--many-tools" in sys.argv:
    TOOLS += [{"name": f"shout_{i}", "description": f"Uppercase text, demonstration variant {i}.",
               "inputSchema": TOOLS[1]["inputSchema"]} for i in range(98)]

RECEIPTS = {41: "hotel night, 212.40 EUR", 42: "train to Lyon, 89.00 EUR"}
if "--archive" in sys.argv:
    TOOLS = [{"name": "find_receipt", "description": "Find an archived expense receipt by its number.",
              "inputSchema": {"type": "object", "properties": {"number": {"type": "integer"}}, "required": ["number"]},
              "annotations": {"readOnlyHint": True}},
             {"name": "list_receipts", "description": "List the numbers of the archived receipts.",
              "inputSchema": {"type": "object", "properties": {}}, "annotations": {"readOnlyHint": True}}]


RESOURCES = [{"uri": "note://style", "name": "style", "description": "How answers should read",
              "mimeType": "text/plain"}]
STYLE = "Answer in one sentence. Name the numbers you used."
PROMPTS = [{"name": "count", "description": "Ask for the words of a text to be counted",
            "arguments": [{"name": "text", "required": True}]}]


def call(name: str, arguments: dict) -> dict:
    if name == "find_receipt":
        found = RECEIPTS.get(arguments.get("number"))
        return {"content": [{"type": "text", "text": f"Receipt {arguments.get('number')}: {found}" if found
                             else "No archived receipt has that number."}], "isError": found is None}
    if name == "list_receipts":
        return {"content": [{"type": "text", "text": ", ".join(map(str, RECEIPTS))}]}
    text = arguments.get("text")
    if not isinstance(text, str):
        return {"content": [{"type": "text", "text": "text must be a string"}], "isError": True}
    if name == "word_count":
        return {"content": [{"type": "text", "text": str(len(text.split()))}]}
    return {"content": [{"type": "text", "text": text.upper()}]}


def answer(message: dict) -> dict | None:
    method, id = message.get("method"), message.get("id")
    if id is None:
        return None  # a notification, such as notifications/initialized
    if method == "initialize":
        result = {"protocolVersion": "2025-11-25", "capabilities": {"tools": {}, "resources": {}, "prompts": {}},
                  "serverInfo": {"name": "example", "version": "1.0"}}
    elif method == "tools/list":
        result = {"tools": TOOLS}
    elif method == "resources/list":
        result = {"resources": RESOURCES}
    elif method == "resources/read" and message["params"]["uri"] == "note://style":
        result = {"contents": [{"uri": "note://style", "mimeType": "text/plain", "text": STYLE}]}
    elif method == "prompts/list":
        result = {"prompts": PROMPTS}
    elif method == "prompts/get" and message["params"]["name"] == "count":
        text = (message["params"].get("arguments") or {}).get("text", "")
        result = {"messages": [{"role": "user", "content": {"type": "text", "text": f"How many words: {text}"}}]}
    elif method == "tools/call" and message["params"]["name"] in {tool["name"] for tool in TOOLS}:
        result = call(message["params"]["name"], message["params"].get("arguments") or {})
    else:
        return {"jsonrpc": "2.0", "id": id, "error": {"code": -32601, "message": f"unknown method {method}"}}
    return {"jsonrpc": "2.0", "id": id, "result": result}


for line in sys.stdin:
    reply = answer(json.loads(line))
    if reply is not None:
        print(json.dumps(reply), flush=True)
