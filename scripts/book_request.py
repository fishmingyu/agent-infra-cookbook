"""Local-only live request inspector for the book; the runtime never imports it.

POST /api/request accepts one Chat Completions body and endpoint. It emits NDJSON:
request (the client's actual body, credentials redacted), raw/SSE response data,
HTTP outcome, then done or error. No history, keys or responses are persisted.
Browser requests must originate from this loopback server. Only explicit sends
perform model I/O; no tools are executed, and transport retries are disabled.
"""

from http.server import SimpleHTTPRequestHandler
import json
import os
from urllib.parse import urlsplit

from agent import Client
from agent.errors import APIError
from agent.http import USER_AGENT

PROVIDERS = {
    "https://api.deepseek.com": "DEEPSEEK_API_KEY",
    "https://api.openai.com/v1": "OPENAI_API_KEY",
}
BODY_FIELDS = {"model", "messages", "stream", "stream_options", "max_tokens", "temperature", "top_p",
               "response_format", "tools", "tool_choice", "stop"}


def validate_request(data: object) -> tuple[str, str, dict]:
    """Validate browser input once, returning base URL, credential and model body; ValueError on bad input."""
    if not isinstance(data, dict) or set(data) - {"base_url", "api_key", "body"}:
        raise ValueError("Expected base_url, api_key and body.")
    base = data.get("base_url", "").strip().rstrip("/")
    url = urlsplit(base)
    if (url.scheme not in ("http", "https") or not url.hostname or url.username or url.password
            or url.query or url.fragment):
        raise ValueError("Base URL must be an HTTP(S) endpoint without credentials, query or fragment.")
    if url.scheme == "http" and url.hostname not in ("localhost", "127.0.0.1", "::1"):
        raise ValueError("Use HTTPS for remote endpoints; HTTP is allowed only on localhost.")
    body = data.get("body")
    if not isinstance(body, dict) or set(body) - BODY_FIELDS:
        raise ValueError("The request contains an unsupported field.")
    if not isinstance(body.get("model"), str) or not body["model"].strip():
        raise ValueError("Enter a model ID.")
    messages = body.get("messages")
    if (not isinstance(messages, list) or not messages or len(messages) > 2
            or any(not isinstance(m, dict) or m.get("role") not in ("system", "user")
                   or not isinstance(m.get("content"), str) for m in messages)
            or [m["role"] for m in messages] not in (["user"], ["system", "user"])
            or not messages[-1]["content"].strip()):
        raise ValueError("Send one user message, optionally preceded by a system message.")
    if type(body.get("stream")) is not bool:
        raise ValueError("stream must be true or false.")
    if body.get("stream_options") is not None and not isinstance(body["stream_options"], dict):
        raise ValueError("stream_options must be a JSON object.")
    if "max_tokens" in body and (type(body["max_tokens"]) is not int or not 1 <= body["max_tokens"] <= 32768):
        raise ValueError("Output limit must be between 1 and 32768 tokens.")
    for name, upper in (("temperature", 2), ("top_p", 1)):
        if name in body and (type(body[name]) not in (int, float) or not 0 <= body[name] <= upper):
            raise ValueError(f"{name} must be between 0 and {upper}.")
    if "tools" in body and (not isinstance(body["tools"], list) or not body["tools"]):
        raise ValueError("Tools must be a nonempty JSON array.")
    if (body.get("response_format") == {"type": "json_object"}
            and not any("json" in message["content"].lower() for message in messages)):
        raise ValueError('JSON mode needs a JSON instruction in a sent message, such as "Return a JSON object."')
    key = data.get("api_key", "")
    if not isinstance(key, str):
        raise ValueError("API key must be text.")
    key = (key.strip() or os.environ.get(PROVIDERS.get(base, ""), "")).strip()
    if not key and url.hostname in ("localhost", "127.0.0.1", "::1"):
        key = "not-required"
    if not key:
        raise ValueError("Enter an API key or configure this provider's key in the local server environment.")
    if "\r" in key or "\n" in key:
        raise ValueError("API key must be a single line.")
    try:
        key.encode("latin-1")
    except UnicodeEncodeError:
        raise ValueError("API key contains characters that cannot be sent in an HTTP header.") from None
    return base, key, body


class RequestHandler(SimpleHTTPRequestHandler):
    """Serve book assets and one local request bridge. No cross-origin API access or response caching."""

    def end_headers(self):
        if not self.path.startswith("/api/request"):
            self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def do_GET(self):
        if self.path != "/api/request/config":
            return super().do_GET()
        providers = {base: bool(os.environ.get(name)) for base, name in PROVIDERS.items()}
        body = json.dumps({"providers": providers}).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def do_POST(self):
        host = self.headers.get("Host", "")
        origin = self.headers.get("Origin")
        if self.path != "/api/request":
            self.send_error(404)
            return
        try:
            authority = urlsplit("http://" + host)
            port = authority.port
            local_host = (authority.hostname in ("127.0.0.1", "localhost") and authority.netloc == host
                          and authority.username is None and authority.password is None
                          and (port is None or port > 0))
        except ValueError:
            local_host = False
        if not local_host or origin != f"http://{host}":
            self.send_error(403, "Use the request page on this local book server.")
            return
        try:
            length = int(self.headers.get("Content-Length", "0"))
            if self.headers.get_content_type() != "application/json" or not 0 < length <= 262144:
                raise ValueError("Send a JSON request smaller than 256 KiB.")
            data = json.loads(self.rfile.read(length))
            base, key, body = validate_request(data)
        except (ValueError, TypeError, AttributeError) as error:
            self.send_response(400)
            self.send_header("Content-Type", "application/json")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(json.dumps({"error": str(error)}).encode())
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.end_headers()

        spellings = sorted({key, json.dumps(key)[1:-1], json.dumps(key, ensure_ascii=False)[1:-1]},
                           key=len, reverse=True)

        def redact(value):
            if isinstance(value, str):
                for secret in spellings:
                    value = value.replace(secret, "[redacted]")
                return value
            if isinstance(value, dict):
                return {name: redact(item) for name, item in value.items()}
            if isinstance(value, list):
                return [redact(item) for item in value]
            return value

        def redact_json(text):
            try:
                value = json.loads(text)
            except ValueError:
                return redact(text)
            safe = redact(value)
            return text if safe == value else json.dumps(safe, ensure_ascii=True)

        def emit(kind, **fields):
            # SSE frames are sanitized by emit_sse; raw JSON retains its member names.
            safe = fields if kind == "sse" else {
                name: redact_json(value) if kind == "raw" and name == "text" else redact(value)
                for name, value in fields.items()}
            encoded = json.dumps({"type": kind, **safe}, ensure_ascii=True)
            self.wfile.write((encoded + "\n").encode())
            self.wfile.flush()

        def emit_sse(lines):
            # An SSE event can carry JSON across several data lines. Redact the decoded values once complete.
            data = "\n".join(line[5:].lstrip(" ") for line in lines if line.startswith("data:"))
            safe = data if data.strip() == "[DONE]" else redact_json(data)
            replaced = False
            for line in lines:
                if line.startswith("data:"):
                    if safe == data:
                        emit("sse", text=line)
                    elif not replaced:
                        for part in safe.split("\n"):
                            emit("sse", text="data: " + part)
                        replaced = True
                else:
                    field, separator, value = line.partition(":")
                    emit("sse", text=field + separator + redact(value) if separator else redact(line))
            emit("sse", text="")

        terminal = {}

        class Receipt:
            def record(self, usage, **kw):
                pass

            def observe(self, usage):
                pass

            def finish(self, **kw):
                pass

            def response(self, raw, **kw):
                emit("raw", text=raw)

            def outcome(self, kind, **kw):
                terminal["kind"] = kind
                emit("http", status=kw.get("http_status") or kw.get("error_status"), outcome=kind)

        def inspect(actual):
            emit("request", url=base + "/chat/completions", method="POST", body=actual,
                 headers={"Content-Type": "application/json", "Authorization": "Bearer [redacted]",
                          "User-Agent": USER_AGENT})
            return Receipt()

        client = Client(base, key, timeout=60, max_retries=0, on_attempt=inspect)
        params = {name: value for name, value in body.items() if name not in ("messages", "model", "stream")}
        try:
            if body["stream"]:
                lines = []
                try:
                    for line in client.chat_stream(body["messages"], body["model"], **params):
                        if line:
                            lines.append(line)
                        else:
                            emit_sse(lines)
                            lines = []
                finally:
                    if lines:
                        emit_sse(lines)
            else:
                client.chat(body["messages"], body["model"], **params)
            if terminal.get("kind") == "stream_incomplete":
                emit("error", message="The stream ended before a completion marker. Partial output is retained.",
                     error_type="IncompleteStream")
            else:
                emit("done")
        except (BrokenPipeError, ConnectionResetError):
            return  # a disconnected viewer does not imply that the provider stopped billing
        except (APIError, ValueError) as error:
            try:
                emit("error", message=str(error), error_type=type(error).__name__)
            except (BrokenPipeError, ConnectionResetError):
                pass
