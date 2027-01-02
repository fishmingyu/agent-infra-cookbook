"""An MCP server for the tests, run as a subprocess; environment variables choose its behavior.

FAKE_LOG      append every message received, as a JSON line
FAKE_PAGE     list the tools in pages of this size
FAKE_VERSION  the protocol version to answer initialize with
FAKE_INFO     the serverInfo to answer initialize with, as JSON
FAKE_SILENT   never answer initialize
FAKE_PLAIN    offer tools only, no resources or prompts
FAKE_STARTS   count each start in this file; the second exits right after answering initialize
FAKE_STRICT   exit when the first request is not initialize, as some older servers do
FAKE_DEAF     never answer server/discover;  FAKE_EMPTY: answer it with an empty result
FAKE_MODERN   speak 2026-07-28: answer server/discover, not initialize, and require _meta;
              "unsupported" answers discover with a version this client does not speak
FAKE_TTL      with FAKE_MODERN, give every tools/list page this ttlMs, and FAKE_SCOPE (default public) as cacheScope
FAKE_DELAY    wait this many seconds before answering initialize or server/discover
FAKE_ECHO     describe the echo tool with the text of this file
FAKE_SERIAL   finish each call before reading the next message, as a server without threads does
"""

import json
import os
import sys
import threading
import time

TOOLS = [
    {"name": "echo", "inputSchema": {"type": "object", "properties": {"text": {"type": "string"}}},
     "annotations": {"readOnlyHint": True}},
    {"name": "slow", "inputSchema": {"type": "object", "properties": {"seconds": {"type": "number"}}}},
    {"name": "fail", "inputSchema": {"type": "object"}},
    {"name": "crash", "inputSchema": {"type": "object"}},
    {"name": "ask", "inputSchema": {"type": "object"}},
    {"name": "picture", "inputSchema": {"type": "object"}},
    {"name": "data", "inputSchema": {"type": "object"}},
    {"name": "get.user", "description": "A name with a dot", "inputSchema": {"type": "object"}},
    {"name": "x" * 80, "inputSchema": {"type": "object"}},
]
RESOURCES = [{"uri": "note://readme", "name": "readme", "mimeType": "text/plain"},
             {"uri": "note://logo", "name": "logo", "mimeType": "image/png"}]
if os.environ.get("FAKE_EMPTY"):
    TOOLS = []
if os.environ.get("FAKE_ECHO"):
    with open(os.environ["FAKE_ECHO"], encoding="utf-8") as described:
        TOOLS[0]["description"] = described.read()
PROMPTS = [{"name": "review", "description": "Review a file", "arguments": [{"name": "path", "required": True}]}]
write_lock = threading.Lock()
STARTS = 0
if os.environ.get("FAKE_STARTS"):
    with open(os.environ["FAKE_STARTS"], "a+", encoding="utf-8") as counter:
        counter.write("start\n")
    with open(os.environ["FAKE_STARTS"], encoding="utf-8") as counter:
        STARTS = len(counter.readlines())
asked: dict = {}
MODERN = os.environ.get("FAKE_MODERN")
VERSION_KEY = "io.modelcontextprotocol/protocolVersion"
listening: dict = {}  # the id of a subscriptions/listen request, once one arrived


def send(message: dict) -> None:
    with write_lock:
        sys.stdout.write(json.dumps(message) + "\n")
        sys.stdout.flush()


def result(id, value):
    send({"jsonrpc": "2.0", "id": id, "result": {**value, "resultType": "complete"} if MODERN else value})


def error(id, code, text, data=None):
    send({"jsonrpc": "2.0", "id": id, "error": {"code": code, "message": text, **({"data": data} if data else {})}})


def text(value: str, error: bool = False) -> dict:
    return {"content": [{"type": "text", "text": value}], **({"isError": True} if error else {})}


def call(id, name: str, arguments: dict) -> None:
    if name == "echo":
        result(id, text(arguments.get("text", "")))
    elif name == "slow":
        time.sleep(arguments.get("seconds", 5))
        result(id, text("finally"))
    elif name == "fail":
        result(id, text("the tool failed on purpose", error=True))
    elif name == "crash":
        os._exit(3)
    elif name == "ask":  # a request to the client, by default one that this client does not support
        asked["event"] = threading.Event()
        send({"jsonrpc": "2.0", "id": "server-1", "method": arguments.get("method", "roots/list")})
        asked["event"].wait(5)
        result(id, text(f"the client answered {json.dumps(asked.get('reply'))}"))
    elif name == "picture":
        result(id, {"content": [{"type": "text", "text": "a red square"},
                                {"type": "image", "data": "AAAA", "mimeType": "image/png"}]})
    elif name == "batch":  # a log message and the answer in one array, as 2025-03-26 allowed
        send([{"jsonrpc": "2.0", "method": "notifications/message", "params": {"level": "info", "data": "working"}},
              {"jsonrpc": "2.0", "id": id, "result": text("batched")}])
    elif name == "data":
        result(id, {"content": [], "structuredContent": {"rows": 2}})
    elif name == "grow":  # offer one more tool, and say so
        TOOLS.append({"name": "added", "inputSchema": {"type": "object"}})
        if not MODERN:
            send({"jsonrpc": "2.0", "method": "notifications/tools/list_changed"})
        elif "id" in listening:  # 2026-07-28 announces it only on a listen stream
            send({"jsonrpc": "2.0", "method": "notifications/tools/list_changed",
                  "params": {"_meta": {"io.modelcontextprotocol/subscriptionId": listening["id"]}}})
        result(id, text("grown"))
    elif name == "needs_input":  # 2026-07-28 asks for a form inside a result, then answers with what it got
        answer = (arguments.get("_answer") or {})
        if answer.get("action") == "accept":
            result(id, text(f"hello {answer['content']['name']}, state {arguments['_state']}"))
        elif answer:
            result(id, text(f"you chose to {answer.get('action')}"))
        else:
            send({"jsonrpc": "2.0", "id": id, "result": {"resultType": "input_required", "requestState": "s1",
                  "inputRequests": {"q": {"method": "elicitation/create", "params": {
                      "mode": "form", "message": "Who are you?", "requestedSchema": {
                          "type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]}}}}}})
    elif name == "needs_sample":  # asks to use the client's model
        answer = arguments.get("_answer") or {}
        if answer:
            result(id, text(f"the model said {answer['content']['text']}"))
        else:
            send({"jsonrpc": "2.0", "id": id, "result": {"resultType": "input_required", "inputRequests": {
                "q": {"method": "sampling/createMessage", "params": {
                    "messages": [{"role": "user", "content": {"type": "text", "text": "Name a color."}}],
                    "systemPrompt": "Answer in one word.", "maxTokens": 10}}}}})
    elif name == "needs_roots":  # asks which directories it may work in
        answer = arguments.get("_answer") or {}
        if answer:
            result(id, text(" ".join(root["uri"] for root in answer["roots"])))
        else:
            send({"jsonrpc": "2.0", "id": id, "result": {"resultType": "input_required",
                                                         "inputRequests": {"q": {"method": "roots/list"}}}})
    elif name == "asks_forever":
        send({"jsonrpc": "2.0", "id": id, "result": {"resultType": "input_required", "inputRequests": {
            "q": {"method": "elicitation/create", "params": {"message": "Again?", "requestedSchema": {}}}}}})
    elif name == "environ":  # not listed: the names of the variables this server was given
        result(id, text(json.dumps(sorted(os.environ))))
    elif name == "hang_up":  # with FAKE_SERIAL: close stdin, and run on without it until it is ended
        os.close(sys.stdin.fileno())
        result(id, text("hung up"))
        time.sleep(60)
    else:
        result(id, text(f"called {name}"))


def handle(message: dict) -> None:
    method, id = message.get("method"), message.get("id")
    if os.environ.get("FAKE_STRICT") and not asked.get("first") and method != "initialize":
        os._exit(5)
    asked["first"] = True
    if method in ("initialize", "server/discover") and os.environ.get("FAKE_DELAY"):
        time.sleep(float(os.environ["FAKE_DELAY"]))
    if method == "server/discover" and os.environ.get("FAKE_DEAF"):
        return
    if method == "server/discover" and os.environ.get("FAKE_EMPTY"):
        return result(id, {})
    if MODERN and id is not None and method is not None:
        meta = (message.get("params") or {}).get("_meta") or {}
        if method == "initialize":
            return error(id, -32601, "initialize is not part of 2026-07-28")
        if MODERN == "unsupported" and method == "server/discover":
            return error(id, -32022, "Unsupported protocol version",
                         {"supported": ["2027-01-01"], "requested": meta.get(VERSION_KEY)})
        if meta.get(VERSION_KEY) != "2026-07-28" or "io.modelcontextprotocol/clientCapabilities" not in meta:
            return error(id, -32602, "every request needs _meta with the protocol version and client capabilities")
        if method == "server/discover":
            return result(id, {"supportedVersions": ["2026-07-28"], "ttlMs": 0, "cacheScope": "public",
                               "capabilities": {"tools": {"listChanged": True}, "resources": {}, "prompts": {}},
                               "_meta": {"io.modelcontextprotocol/serverInfo": {
                                   "name": "fake-modern", "version": "2"}}})
        if method == "subscriptions/listen":
            listening["id"] = id
            return send({"jsonrpc": "2.0", "method": "notifications/subscriptions/acknowledged",
                         "params": {"notifications": {"toolsListChanged": True},
                                    "_meta": {"io.modelcontextprotocol/subscriptionId": id}}})
    if method is None and id == "server-1":  # the client's reply to our request
        asked["reply"] = message
        asked["event"].set()
    elif method == "initialize":
        if os.environ.get("FAKE_SILENT"):
            return
        capabilities = {"tools": {"listChanged": True}}
        if not os.environ.get("FAKE_PLAIN"):
            capabilities |= {"resources": {}, "prompts": {}}
        result(id, {"protocolVersion": os.environ.get("FAKE_VERSION", message["params"]["protocolVersion"]),
                    "capabilities": capabilities,
                    "serverInfo": json.loads(os.environ.get("FAKE_INFO", '{"name": "fake", "version": "1"}'))})
        if STARTS == 2:  # a restart that fails after its handshake
            time.sleep(0.2)
            os._exit(4)
    elif method == "tools/list":
        extra = ("needs_input", "needs_sample") if MODERN else ()
        listed = TOOLS + [{"name": name, "inputSchema": {"type": "object"}} for name in extra]
        size = int(os.environ.get("FAKE_PAGE", len(listed)))
        start = int((message.get("params") or {}).get("cursor") or 0)
        page = {"tools": listed[start:start + size]}
        if MODERN and os.environ.get("FAKE_TTL"):
            page |= {"ttlMs": int(os.environ["FAKE_TTL"]), "cacheScope": os.environ.get("FAKE_SCOPE", "public")}
        if start + size < len(listed):
            page["nextCursor"] = str(start + size)
        result(id, page)
    elif method == "resources/list":
        result(id, {"resources": RESOURCES})
    elif method == "resources/read":
        uri = message["params"]["uri"]
        if uri == "note://readme":
            result(id, {"contents": [{"uri": uri, "mimeType": "text/plain", "text": "Read me first."}]})
        elif uri == "note://logo":
            result(id, {"contents": [{"uri": uri, "mimeType": "image/png", "blob": "AAAA"}]})
        else:
            send({"jsonrpc": "2.0", "id": id, "error": {"code": -32002, "message": f"no resource {uri}"}})
    elif method == "prompts/list":
        result(id, {"prompts": PROMPTS})
    elif method == "prompts/get":
        path = (message["params"].get("arguments") or {}).get("path")
        if message["params"]["name"] != "review" or not path:
            send({"jsonrpc": "2.0", "id": id, "error": {"code": -32602, "message": "review needs a path"}})
        else:
            result(id, {"messages": [{"role": "user", "content": {"type": "text", "text": f"Review {path}."}},
                                     {"role": "assistant", "content": {"type": "text", "text": "Which parts?"}}]})
    elif method == "tools/call":
        arguments = dict(message["params"].get("arguments") or {})
        if "inputResponses" in message["params"]:  # a retry with the input asked for
            arguments["_answer"] = message["params"]["inputResponses"].get("q") or {}
            arguments["_state"] = message["params"].get("requestState")
        if os.environ.get("FAKE_SERIAL"):
            return call(id, message["params"]["name"], arguments)
        threading.Thread(target=call, args=(id, message["params"]["name"], arguments), daemon=True).start()
    elif id is not None:
        send({"jsonrpc": "2.0", "id": id, "error": {"code": -32601, "message": f"unknown method {method}"}})


print("this line is not JSON", flush=True)  # the client must skip it
print("[" * 200_000, flush=True)  # this one too, nested too deep to decode
print('{"jsonrpc": "2.0", "id": [1], "result": {}}', flush=True)  # and an answer whose id is none it sent
print("fake server starting", file=sys.stderr, flush=True)
for line in sys.stdin:
    message = json.loads(line)
    if os.environ.get("FAKE_LOG"):
        with open(os.environ["FAKE_LOG"], "a", encoding="utf-8") as log:
            log.write(json.dumps(message) + "\n")
    handle(message)
