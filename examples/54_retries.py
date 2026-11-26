"""Phase 1, offline: the model client sends a 429 and a 503 again after a wait, and passes a 400 to the loop at once.

A local server speaks Chat Completions. It answers the first request of the July report assistant with 429 and
retry-after-ms: 200, so the client waits exactly 0.2 s; then with 503, which names no wait, so the client backs off:
1 s for the second retry, less up to a quarter at random; then with the reply. The loop runs the reply's tool call,
and its next request gets a 400, which the client does not send again: the error reaches the loop and stops the
run. A last run gets a 503 with x-should-retry: false, which is not sent again either.

A retry sends the same bytes, so the server counts the attempts of one request by its body and measures the wait
before each one. The client logs each retry as a warning on the "agent" logger, which prints here as "client:".
"""

from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import logging
import sys
from threading import Thread
import time

from agent import APIStatusError, Agent, Client, Tool

RECEIPTS = [{"vendor": "Rail Europe", "category": "travel", "amount": 412.80},
            {"vendor": "Bistro Lyon", "category": "meals", "amount": 38.50},
            {"vendor": "Figma", "category": "software", "amount": 49.00}]
CALL = {"id": "call_1", "type": "function",
        "function": {"name": "read_receipts", "arguments": json.dumps({"month": "July"})}}
REPLY = {"choices": [{"message": {"role": "assistant", "content": None, "tool_calls": [CALL]},
                      "finish_reason": "tool_calls"}]}


def error(status: int, message: str) -> dict:
    return {"error": {"message": message, "code": status}}


# What the server answers, POST by POST: a status, the headers that matter to the client, and the body.
ANSWERS = [
    (429, {"retry-after-ms": "200"}, error(429, "Rate limit exceeded")),
    (503, {}, error(503, "The model is overloaded")),
    (200, {}, REPLY),
    (400, {}, error(400, "Invalid request")),
    (503, {"x-should-retry": "false"}, error(503, "The model is down for maintenance")),
]
REASONS = {200: "OK", 400: "Bad Request", 429: "Too Many Requests", 503: "Service Unavailable"}


def read_receipts(month: str) -> list[dict]:
    print(f"  loop: read_receipts(month={month!r}) -> {len(RECEIPTS)} receipts")
    return RECEIPTS


def serve() -> ThreadingHTTPServer:
    answers = iter(ANSWERS)
    seen = {"body": None, "request": 0, "attempt": 0, "answered": 0.0}

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            arrived = time.monotonic()
            # A retry is the same request again, byte for byte; a new body is the loop's next request.
            if body == seen["body"]:
                seen["attempt"] += 1
                waited = f" after {arrived - seen['answered']:.1f} s"
            else:
                seen.update(body=body, request=seen["request"] + 1, attempt=1)
                waited = ""
            status, headers, answer = next(answers)
            named = "".join(f", {name}: {value}" for name, value in headers.items())
            print(f"  request {seen['request']}, attempt {seen['attempt']}{waited}: {status} {REASONS[status]}{named}")
            data = json.dumps(answer).encode()
            self.send_response(status)
            for name, value in {"Content-Type": "application/json", **headers}.items():
                self.send_header(name, value)
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            seen["answered"] = time.monotonic()

    return ThreadingHTTPServer(("127.0.0.1", 0), Handler)


def ask(agent: Agent, prompt: str) -> None:
    print("you:", prompt)
    try:
        agent.run(prompt)
    except APIStatusError as stopped:
        print(f"stopped: {stopped}")
        print("history:", ", ".join(message["role"] for message in stopped.run.messages))


def main():
    http = serve()
    thread = Thread(target=http.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
    thread.start()
    said = logging.StreamHandler(sys.stdout)
    said.setFormatter(logging.Formatter("  client: %(message)s"))
    logging.getLogger("agent").addHandler(said)
    try:
        # Two retries is the client's default; it is written out here to show where the limit lives.
        client = Client(base_url=f"http://127.0.0.1:{http.server_port}", api_key="offline", max_retries=2)
        tool = Tool("read_receipts", "Read one month's expense receipts",
                    {"type": "object", "properties": {"month": {"type": "string"}}, "required": ["month"]},
                    read_receipts)
        agent = Agent(model="offline-model", client=client, tools=[tool], compact_at=None)
        ask(agent, "Sort the July receipts by category.")
        ask(agent, "Total the July travel receipts.")
    finally:
        logging.getLogger("agent").removeHandler(said)
        http.shutdown()
        http.server_close()
        thread.join(5)


if __name__ == "__main__":
    main()
