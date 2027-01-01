"""Orchestration, offline: the agent this cookbook builds, driven as a worker like any other harness.

The orchestrator is this program. For each turn it starts `python -m agent --events` through the `Cookbook`
adapter and reads the events that process prints. A server on this machine stands in for the model and answers
as the session example scripts it, so the example needs no API key and prints the same lines every time. The
first turn calls a tool. The second is a new process that goes on in the first one's session.
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
from tempfile import TemporaryDirectory
import threading

from agent.ext.orchestration.harness import Cookbook, Worker
from examples._offline import session_chat


def model_server() -> ThreadingHTTPServer:
    """A server that answers each chat request with the reply `session_chat()` scripts, sent as one stream."""
    respond = session_chat()

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            request = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            choice = json.loads(respond(messages=request["messages"]))["choices"][0]
            delta = dict(choice["message"])
            if "tool_calls" in delta:
                delta["tool_calls"] = [{"index": at, **call} for at, call in enumerate(delta["tool_calls"])]
            chunk = {"choices": [{"index": 0, "delta": delta, "finish_reason": choice["finish_reason"]}]}
            body = f"data: {json.dumps(chunk)}\n\ndata: [DONE]\n\n".encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):  # the list of models: this server has none
            self.send_error(404)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=lambda: server.serve_forever(poll_interval=0.01), daemon=True).start()
    return server


def main() -> None:
    server = model_server()
    try:
        with TemporaryDirectory() as temporary:
            directory = Path(temporary)
            (directory / "repo").mkdir()
            # The worker's settings come from this environment: the command reads no .env in the worker's directory.
            env = {**os.environ, "OPENROUTER_API_KEY": "offline", "XDG_CACHE_HOME": str(directory / "cache"),
                   "OPENROUTER_BASE_URL": f"http://127.0.0.1:{server.server_port}"}
            worker = Worker(Cookbook(directory / "sessions.db", args=["--model", "test/model", "--sandbox", "none"]),
                            directory / "repo", directory / "worker.jsonl", env=env)

            def show(event):
                if event.kind in ("tool", "message"):
                    print(f"  {event.kind}: {event.text}")

            sessions = []
            for prompt in ("Compute 2 + 3.", "Add 3 to the previous result."):
                print(f"turn {len(sessions) + 1}: {prompt}")
                turn = worker.send(prompt, on_event=show)
                print(f"  {turn.status}, exit code {turn.exit_code}: {turn.answer}")
                sessions.append(turn.session_id)
            print(f"one session for both turns: {len(set(sessions)) == 1}")
    finally:
        server.shutdown()
        server.server_close()


if __name__ == "__main__":
    main()
