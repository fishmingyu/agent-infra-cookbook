"""Scripted model replies and local HTTP data for offline examples."""

import json
import threading
from contextlib import contextmanager
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer


def one_tool_chat(**kwargs):
    return json.dumps({"model": "offline", "choices": [{"index": 0,
        "message": {"role": "assistant", "content": None, "tool_calls": [{
            "id": "sum", "type": "function", "function": {
                "name": "add", "arguments": '{"a":2,"b":3}',
            },
        }]}, "finish_reason": "tool_calls"}]})


def arithmetic_chat():
    def call(call_id, a, b):
        return {"id": call_id, "type": "function", "function": {
            "name": "add", "arguments": json.dumps({"a": a, "b": b}),
        }}

    def respond(messages, **kwargs):
        results = [json.loads(message["content"]) for message in messages if message["role"] == "tool"]
        if any(isinstance(result, dict) and "error" in result for result in results):
            raise RuntimeError("offline arithmetic tool failed; check the tool configuration")
        if not results:
            message = {"role": "assistant", "content": None, "tool_calls": [call("a", 2, 3), call("b", 4, 5)]}
        elif len(results) == 2:
            message = {"role": "assistant", "content": None, "tool_calls": [call("c", *results)]}
        elif len(results) == 3:
            message = {"role": "assistant", "content": f"(2 + 3) + (4 + 5) = {results[-1]}."}
        else:
            raise RuntimeError("unexpected offline arithmetic tool results")
        return json.dumps({"choices": [{"index": 0, "message": message,
            "finish_reason": "tool_calls" if message.get("tool_calls") else "stop"}]})
    return respond


@contextmanager
def local_web():
    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            if self.path == "/api/project":
                content_type = "application/json"
                body = json.dumps({"name": "Agent Infra Cookbook", "phase": 2}).encode()
            elif self.path == "/handbook":
                content_type = "text/html; charset=utf-8"
                body = b"<html><body><h1>Phase 2</h1><p>Define tools, execute calls, access APIs and web pages.</p></body></html>"
            else:
                self.send_error(404)
                return
            self.send_response(200)
            self.send_header("Content-Type", content_type)
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    worker = threading.Thread(target=lambda: server.serve_forever(poll_interval=0.01), daemon=True)
    worker.start()
    try:
        base = f"http://127.0.0.1:{server.server_port}"
        yield f"{base}/api/project", f"{base}/handbook"
    finally:
        server.shutdown()
        server.server_close()
        worker.join()


def web_chat(api_url, page_url):
    calls = [
        {"id": "api", "type": "function", "function": {
            "name": "get_json", "arguments": json.dumps({"url": api_url}),
        }},
        {"id": "page", "type": "function", "function": {
            "name": "get_text", "arguments": json.dumps({"url": page_url}),
        }},
    ]

    def respond(messages, **kwargs):
        if messages[-1]["role"] != "tool":
            message = {"role": "assistant", "content": None, "tool_calls": calls}
            finish = "tool_calls"
        else:
            project = json.loads(messages[-2]["content"])
            page = messages[-1]["content"]
            if "error" in project or "Phase 2" not in page:
                raise RuntimeError("offline web tools did not return the expected fixture")
            message = {"role": "assistant", "content": (
                f"{project['name']} is in Phase {project['phase']}: "
                "define tools, execute calls, access APIs and web pages."
            )}
            finish = "stop"
        return json.dumps({"choices": [{"index": 0, "message": message, "finish_reason": finish}]})

    return respond
