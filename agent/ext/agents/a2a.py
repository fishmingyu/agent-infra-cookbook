"""Agents in other processes, over A2A, the Agent2Agent protocol: version 1.0, its JSON-RPC binding.

An A2A agent publishes a card at /.well-known/agent-card.json: its name, what it
can do, and the URL that takes JSON-RPC. A client sends it a message; the agent
answers with a task, which moves through states until it is completed, failed,
canceled or rejected, and carries the answer as an artifact. The agent stays
opaque: the client never sees its tools, its prompt or its history.

`A2AServer` serves one `Agent`. Each A2A context is one `Session`, so a message
with the contextId of an earlier one continues that conversation. Each message
starts a task: one run of the agent on that Session, in a thread of its own, one
at a time per context. It answers SendMessage, SendStreamingMessage, GetTask,
ListTasks, CancelTask and SubscribeToTask; it sends no push notifications and has
no extended card. A call that needs approval asks `approve`, or is rejected.

`RemoteAgent` reaches an A2A agent from its card. `send()`, `stream()`,
`get_task()` and `cancel_task()` are the protocol's methods; `run()` sends one
task and waits for it, so a remote agent is a child for `Subagents`: spawned,
waited for and cancelled as a local one is. What it answers is untrusted text,
as any tool result is. See docs/phase26-remote-agents.md and docs/reference/a2a.md.
"""

from dataclasses import dataclass, field
from datetime import datetime, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import itertools
import json
import os
import threading
import time
from typing import Callable, Iterator
import urllib.parse
import urllib.request
import uuid

from agent.errors import APIError, AgentError, Cancelled, ConfigError
from agent.http import opener, translate_errors
from agent.messages import whole_characters
from agent.loop import Hook
from agent.context.session import JSONSession, Session
from agent.runtime import AgentResult

VERSION = "1.0"  # the protocol version this module speaks, sent as A2A-Version
CARD_PATH = "/.well-known/agent-card.json"
BINDING = "JSONRPC"
STATES = ("TASK_STATE_SUBMITTED", "TASK_STATE_WORKING", "TASK_STATE_COMPLETED", "TASK_STATE_FAILED",
          "TASK_STATE_CANCELED", "TASK_STATE_REJECTED", "TASK_STATE_INPUT_REQUIRED", "TASK_STATE_AUTH_REQUIRED")
TERMINAL = frozenset(("TASK_STATE_COMPLETED", "TASK_STATE_FAILED", "TASK_STATE_CANCELED", "TASK_STATE_REJECTED"))
INTERRUPTED = frozenset(("TASK_STATE_INPUT_REQUIRED", "TASK_STATE_AUTH_REQUIRED"))  # waiting for the client
# JSON-RPC's own errors, then A2A's, with the reason its ErrorInfo detail carries
PARSE_ERROR, INVALID_REQUEST, METHOD_NOT_FOUND, INVALID_PARAMS, INTERNAL_ERROR = -32700, -32600, -32601, -32602, -32603
TASK_NOT_FOUND, TASK_NOT_CANCELABLE, PUSH_NOT_SUPPORTED, UNSUPPORTED = -32001, -32002, -32003, -32004
CONTENT_TYPE_NOT_SUPPORTED, EXTENDED_CARD_NOT_CONFIGURED, VERSION_NOT_SUPPORTED = -32005, -32007, -32009
REASONS = {TASK_NOT_FOUND: "TASK_NOT_FOUND", TASK_NOT_CANCELABLE: "TASK_NOT_CANCELABLE",
           PUSH_NOT_SUPPORTED: "PUSH_NOTIFICATION_NOT_SUPPORTED", UNSUPPORTED: "UNSUPPORTED_OPERATION",
           CONTENT_TYPE_NOT_SUPPORTED: "CONTENT_TYPE_NOT_SUPPORTED",
           EXTENDED_CARD_NOT_CONFIGURED: "EXTENDED_AGENT_CARD_NOT_CONFIGURED",
           VERSION_NOT_SUPPORTED: "VERSION_NOT_SUPPORTED"}
PUSH_METHODS = ("CreateTaskPushNotificationConfig", "GetTaskPushNotificationConfig",
                "ListTaskPushNotificationConfigs", "DeleteTaskPushNotificationConfig")
MAX_BODY = 1_000_000  # bytes of a request the server reads, or of an answer the client reads
CANCEL_WAIT = 5  # seconds CancelTask waits for the run to stop before it answers
PAGE_SIZE, MAX_PAGE_SIZE = 50, 100  # ListTasks
TIMEOUT = 30  # seconds the client waits for one HTTP answer
POLL = (0.05, 1.0)  # seconds between GetTask calls while run() waits: the first, and the longest
SHUTDOWN_POLL = 0.05  # seconds between the server's checks for close()
KEEPALIVE = 15  # seconds of quiet after which a stream sends a comment, well within a client's TIMEOUT
LOOPBACK = ("127.0.0.1", "::1", "localhost")


class A2AError(Exception):
    """The remote agent answered with a JSON-RPC error, or with something that is not an A2A answer; `code` is the
    error's code, or None."""

    def __init__(self, message: str, code: int | None = None):
        super().__init__(message)
        self.code = code


# ---- the server ----

@dataclass
class _Task:
    """One task: what GetTask returns, and the updates its streams have not read yet."""

    id: str
    context_id: str
    history: list[dict]
    state: str = "TASK_STATE_SUBMITTED"
    message: dict | None = None  # the status message: a step, a failure or a cancel
    artifacts: list[dict] = field(default_factory=list)
    timestamp: str = ""
    updated: float = 0.0
    events: list[dict] = field(default_factory=list)  # stream responses, in order
    cancel: threading.Event = field(default_factory=threading.Event)
    changed: threading.Condition = field(default_factory=threading.Condition)

    def status(self) -> dict:
        return {"state": self.state, **({"message": self.message} if self.message else {}),
                "timestamp": self.timestamp}

    def snapshot(self, history_length: int | None = None, artifacts: bool = True) -> dict:
        """The task as GetTask returns it, with the last `history_length` messages of its history, or all."""
        with self.changed:
            history = list(self.history)
            if history_length is not None:
                history = history[len(history) - history_length:] if history_length else []
            return {"id": self.id, "contextId": self.context_id, "status": self.status(),
                    **({"artifacts": list(self.artifacts)} if artifacts and self.artifacts else {}),
                    "history": history}

    def move(self, state: str, text: str | None = None, artifact: dict | None = None) -> None:
        """Change the state, with a status message of `text`, after adding `artifact`; streams see each."""
        with self.changed:
            if artifact is not None:
                self.artifacts.append(artifact)
                self.events.append({"artifactUpdate": {"taskId": self.id, "contextId": self.context_id,
                                                       "artifact": artifact, "append": False, "lastChunk": True}})
            self.state, self.timestamp, self.updated = state, _now(), time.time()
            self.message = _message("ROLE_AGENT", text, self.id, self.context_id) if text else None
            self.events.append({"statusUpdate": {"taskId": self.id, "contextId": self.context_id,
                                                 "status": self.status()}})
            self.changed.notify_all()

    def done(self) -> bool:
        return self.state in TERMINAL or self.state in INTERRUPTED


@dataclass
class _Context:
    session: Session
    running: str | None = None  # the task whose run is under way


class _Progress(Hook):
    """A status update before each tool call of a task's run: the client sees the work, never its arguments."""

    def __init__(self, task: _Task):
        self.task = task

    def before_tool(self, name, arguments, request):
        self.task.move("TASK_STATE_WORKING", f"Calling {name}")
        return None


class A2AServer:
    """Serves `agent` over A2A at `http://host:port`, its card at /.well-known/agent-card.json and JSON-RPC at `path`.

    `name`, `description`, `version` and `skills`, each `{"id", "name", "description", "tags", "examples"}`, make
    the card. `approve(call)` decides each call that needs approval; without it such calls are rejected, as no one
    is there to ask. `token`, when given, must arrive as `Authorization: Bearer <token>` on every JSON-RPC request;
    the card says so and stays public. Serve on loopback unless the network is meant to reach the agent; bound to
    all interfaces, or behind a proxy, `public_url` is the base URL the card gives. `start()` returns the base URL;
    `close()` stops serving and cancels the tasks still running.

    Tasks of different contexts run `agent` at the same time, each on its own Session, so its tools must be safe to
    call from several threads. Tasks and Sessions are kept in memory until the server is closed.
    """

    def __init__(self, agent, *, name: str, description: str, skills: list[dict] = (), version: str = "1.0.0",
                 host: str = "127.0.0.1", port: int = 0, path: str = "/a2a",
                 approve: Callable[[dict], bool] | None = None, token: str | None = None,
                 public_url: str | None = None):
        if not path.startswith("/") or path == CARD_PATH:
            raise ValueError("path must start with / and differ from the card's")
        if host in ("", "0.0.0.0", "::") and public_url is None:
            raise ValueError("a server on every interface needs public_url, the address its card gives clients")
        for skill in skills:
            missing = {"id", "name", "description", "tags"} - set(skill)
            if missing:
                raise ValueError(f"a skill needs {', '.join(sorted(missing))}")
        self.agent, self.approve, self.token, self.path = agent, approve, token, path
        self.public_url = public_url.rstrip("/") if public_url is not None else None
        self.about = {"name": name, "description": description, "version": version, "skills": list(skills)}
        self.tasks: dict[str, _Task] = {}
        self.contexts: dict[str, _Context] = {}
        self._lock = threading.Lock()
        self._http = ThreadingHTTPServer((host, port), _handler(self))
        self._http.daemon_threads = True
        self._thread: threading.Thread | None = None

    @property
    def url(self) -> str:
        """The base URL clients use: `public_url`, or the address the server listens on."""
        if self.public_url is not None:
            return self.public_url
        host, port = self._http.server_address[:2]
        return f"http://{'[' + host + ']' if ':' in host else host}:{port}"

    def card(self) -> dict:
        """The agent card: what the agent is, what it can do, and where and how to reach it."""
        card = {**self.about, "supportedInterfaces": [{"url": self.url + self.path, "protocolBinding": BINDING,
                                                        "protocolVersion": VERSION}],
                "capabilities": {"streaming": True, "pushNotifications": False, "extendedAgentCard": False},
                "defaultInputModes": ["text/plain"], "defaultOutputModes": ["text/plain"]}
        if self.token is not None:
            card["securitySchemes"] = {"bearer": {"httpAuthSecurityScheme": {"scheme": "Bearer"}}}
            card["securityRequirements"] = [{"schemes": {"bearer": {"list": []}}}]
        return card

    def start(self) -> str:
        self._thread = threading.Thread(target=self._http.serve_forever, args=(SHUTDOWN_POLL,), name="a2a-server",
                                        daemon=True)
        self._thread.start()
        return self.url

    def close(self) -> None:
        with self._lock:
            for task in self.tasks.values():
                task.cancel.set()
        if self._thread is not None:  # shutdown() waits for a serving loop, which only start() begins
            self._http.shutdown()
        self._http.server_close()

    def __enter__(self) -> "A2AServer":
        self.start()
        return self

    def __exit__(self, *exc) -> None:
        self.close()

    # ---- the methods ----

    def call(self, method: str, params: dict):
        """The result of one JSON-RPC method, or an iterator of stream responses for a streaming one; A2AError
        for an error answer."""
        if method in ("SendMessage", "SendStreamingMessage"):
            configuration = params.get("configuration") or {}  # checked whole before the task starts
            if not isinstance(configuration, dict) or type(configuration.get("returnImmediately", False)) is not bool:
                raise A2AError("configuration must be an object, and returnImmediately true or false", INVALID_PARAMS)
            history = _history_length(configuration)
            task = self._submit(params)
            if method == "SendStreamingMessage":
                return self._events(task, task.events[0], 1)  # the task as submitted, then every update
            if not configuration.get("returnImmediately"):
                with task.changed:
                    task.changed.wait_for(task.done)
            return {"task": task.snapshot(history)}
        if method == "GetTask":
            return self._task(params).snapshot(_history_length(params))
        if method == "ListTasks":
            return self._list(params)
        if method == "CancelTask":
            task = self._task(params)
            if task.state in TERMINAL:
                raise A2AError(f"task {task.id} is {task.state} and cannot be canceled", TASK_NOT_CANCELABLE)
            task.cancel.set()
            with task.changed:
                task.changed.wait_for(lambda: task.state in TERMINAL, timeout=CANCEL_WAIT)
            return task.snapshot()
        if method == "SubscribeToTask":
            task = self._task(params)
            with task.changed:  # the task as it is, then the updates after it, with none lost between
                if task.done():
                    raise A2AError(f"task {task.id} is {task.state}; there is nothing to follow", UNSUPPORTED)
                return self._events(task, {"task": task.snapshot()}, len(task.events))
        if method in PUSH_METHODS:
            raise A2AError("this agent sends no push notifications", PUSH_NOT_SUPPORTED)
        if method == "GetExtendedAgentCard":
            raise A2AError("this agent has no extended card", EXTENDED_CARD_NOT_CONFIGURED)
        raise A2AError(f"no method {method}", METHOD_NOT_FOUND)

    def _submit(self, params: dict) -> _Task:
        """Check a sent message, and start a task for it on its context's Session."""
        message = params.get("message")
        if not isinstance(message, dict) or not isinstance(message.get("messageId"), str) or not message["messageId"]:
            raise A2AError("message needs a messageId", INVALID_PARAMS)
        if message.get("role") != "ROLE_USER":
            raise A2AError("a sent message has the role ROLE_USER", INVALID_PARAMS)
        parts = message.get("parts")
        if not isinstance(parts, list) or not parts or not all(isinstance(part, dict) for part in parts):
            raise A2AError("message needs at least one part", INVALID_PARAMS)
        if not all(isinstance(part.get("text"), str) for part in parts):
            raise A2AError("this agent reads text parts only", CONTENT_TYPE_NOT_SUPPORTED)
        context_id, task_id = message.get("contextId"), message.get("taskId")
        for label, value in (("contextId", context_id), ("taskId", task_id)):
            if value is not None and (not isinstance(value, str) or not value):
                raise A2AError(f"{label} must be a nonempty string", INVALID_PARAMS)
        with self._lock:
            if task_id is not None:
                earlier = self.tasks.get(task_id)
                if earlier is None:
                    raise A2AError(f"no task {task_id}", TASK_NOT_FOUND)
                if context_id is not None and context_id != earlier.context_id:
                    raise A2AError(f"task {task_id} belongs to another context", INVALID_PARAMS)
                raise A2AError(f"task {task_id} is {earlier.state}; this agent answers each message with a new "
                               "task, so send it without taskId to continue the context", UNSUPPORTED)
            context_id = context_id or str(uuid.uuid4())
            context = self.contexts.setdefault(context_id, _Context(JSONSession()))
            if context.running is not None:
                raise A2AError(f"task {context.running} of this context is still working; wait for it or cancel it",
                               UNSUPPORTED)
            task = _Task(str(uuid.uuid4()), context_id, [], timestamp=_now(), updated=time.time())
            task.history.append({**message, "contextId": context_id, "taskId": task.id})
            task.events.append({"task": task.snapshot()})
            self.tasks[task.id], context.running = task, task.id
        text = "\n".join(part["text"] for part in parts)
        threading.Thread(target=self._work, args=(task, context, text), name=f"a2a-task-{task.id}",
                         daemon=True).start()
        return task

    def _work(self, task: _Task, context: _Context, text: str) -> None:
        """Run the agent on the task's message, and end the task with its answer, failure or cancel."""
        task.move("TASK_STATE_WORKING")
        state, note, artifact = "TASK_STATE_FAILED", "The run stopped.", None
        try:
            ran = self.agent.run(text, session=context.session, cancel=task.cancel, approve=self.approve,
                                 hooks=[*self.agent.hooks, _Progress(task)])
            answer = ran.content or ""
            reply = _message("ROLE_AGENT", answer, task.id, task.context_id)
            with task.changed:
                task.history.append(reply)
            state, note = "TASK_STATE_COMPLETED", None
            artifact = {"artifactId": str(uuid.uuid4()), "name": "answer",
                        "parts": [{"text": answer, "mediaType": "text/plain"}]}
        except Cancelled:
            state, note = "TASK_STATE_CANCELED", "The task was canceled."
        except BaseException as failure:  # the client learns what stopped the run, even an exit, never a traceback
            note = f"{type(failure).__name__}: {failure}"
        finally:
            with self._lock:
                context.running = None  # before the task ends, so a client that sees it end may send the next
            task.move(state, note, artifact)

    def _events(self, task: _Task, first: dict, index: int) -> Iterator[dict | None]:
        """`first`, the task, then each update from `index` on, until the task ends or waits for the client. None
        after KEEPALIVE seconds with no update, which a stream sends as a comment so the client's read goes on."""
        yield first
        while True:
            with task.changed:
                task.changed.wait_for(lambda: len(task.events) > index or task.done(), timeout=KEEPALIVE)
                fresh, index = task.events[index:], len(task.events)
                over = task.done()
            for event in fresh:
                if "task" not in event:
                    yield event
            if over:
                return
            if not fresh:
                yield None

    def _task(self, params: dict) -> _Task:
        id = params.get("id")
        if not isinstance(id, str):
            raise A2AError("id must name a task", INVALID_PARAMS)
        with self._lock:
            task = self.tasks.get(id)
        if task is None:
            raise A2AError(f"no task {id}", TASK_NOT_FOUND)
        return task

    def _list(self, params: dict) -> dict:
        context_id, state = params.get("contextId"), params.get("status")
        size, token = params.get("pageSize", PAGE_SIZE), params.get("pageToken") or "0"
        if type(size) is not int or not 1 <= size <= MAX_PAGE_SIZE or not str(token).isdigit():
            raise A2AError(f"pageSize must be 1 to {MAX_PAGE_SIZE}, and pageToken one this agent gave", INVALID_PARAMS)
        with self._lock:
            chosen = [task for task in self.tasks.values()
                      if (context_id is None or task.context_id == context_id)
                      and (state is None or task.state == state)]
        chosen.sort(key=lambda task: task.updated, reverse=True)
        start = int(token)
        page = chosen[start:start + size]
        more = start + size < len(chosen)
        return {"tasks": [task.snapshot(_history_length(params), params.get("includeArtifacts") is True)
                          for task in page],
                "nextPageToken": str(start + size) if more else "", "pageSize": size, "totalSize": len(chosen)}


def _handler(server: A2AServer):
    """The HTTP handler: the card on GET, JSON-RPC on POST to the server's path; every request is checked here."""

    class Handler(BaseHTTPRequestHandler):
        protocol_version = "HTTP/1.1"
        timeout = TIMEOUT  # a client that stops sending mid-request frees its thread

        def log_message(self, format, *args):  # no request log on stderr
            pass

        def do_GET(self):
            if urllib.parse.urlsplit(self.path).path != CARD_PATH:
                return self._send(404, {"error": "not found"})
            self._send(200, server.card())

        def do_POST(self):
            target = urllib.parse.urlsplit(self.path)
            length = self.headers.get("Content-Length", "")
            if not length.isdigit() or int(length) > MAX_BODY:
                self.close_connection = True  # the body is not read, so the connection cannot carry another
                return self._send(413 if length.isdigit() else 411, {"error": "send a body of known, bounded size"})
            body = self.rfile.read(int(length))
            if target.path != server.path:
                return self._send(404, {"error": "not found"})
            if server.token is not None and self.headers.get("Authorization") != f"Bearer {server.token}":
                return self._send(401, {"error": "a bearer token is required"},
                                  {"WWW-Authenticate": 'Bearer realm="a2a"'})
            try:
                request = json.loads(body)
            except ValueError:
                return self._answer(None, error=A2AError("the body is not JSON", PARSE_ERROR))
            if not isinstance(request, dict) or request.get("jsonrpc") != "2.0" \
                    or not isinstance(request.get("method"), str) or type(request.get("id")) not in (str, int):
                return self._answer(None, error=A2AError("not a JSON-RPC 2.0 request", INVALID_REQUEST))
            version = self.headers.get("A2A-Version") or \
                (urllib.parse.parse_qs(target.query).get("A2A-Version") or [""])[0]
            if version != VERSION:
                return self._answer(request["id"], error=A2AError(
                    f"A2A version {version or '0.3'} is not supported; this agent speaks {VERSION}",
                    VERSION_NOT_SUPPORTED))
            params = request.get("params", {})
            if not isinstance(params, dict):
                return self._answer(request["id"], error=A2AError("params must be an object", INVALID_PARAMS))
            try:
                result = server.call(request["method"], params)
            except A2AError as error:
                return self._answer(request["id"], error=error)
            if isinstance(result, Iterator):
                return self._stream(request["id"], result)
            self._answer(request["id"], result=result)

        def _answer(self, id, *, result=None, error: A2AError | None = None):
            self._send(200, _response(id, result, error))

        def _stream(self, id, events: Iterator[dict]):
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Cache-Control", "no-cache")
            self.send_header("Connection", "close")
            self.end_headers()
            self.close_connection = True
            try:
                for event in events:
                    line = ": keepalive" if event is None else f"data: {json.dumps(_response(id, event, None))}"
                    self.wfile.write(f"{line}\n\n".encode("utf-8"))
                    self.wfile.flush()
            except OSError:
                pass  # the client went away; the task goes on
            finally:
                events.close()

        def _send(self, status: int, body: dict, headers: dict | None = None):
            data = json.dumps(body).encode()  # with escapes: a client's text may hold half an emoji, and UTF-8 cannot
            self.send_response(status)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(data)))
            for key, value in (headers or {}).items():
                self.send_header(key, value)
            self.end_headers()
            self.wfile.write(data)

    return Handler


def _response(id, result, error: A2AError | None) -> dict:
    if error is None:
        return {"jsonrpc": "2.0", "id": id, "result": result}
    detail = {"code": error.code, "message": str(error)}
    if error.code in REASONS:
        detail["data"] = [{"@type": "type.googleapis.com/google.rpc.ErrorInfo", "reason": REASONS[error.code],
                           "domain": "a2a-protocol.org"}]
    return {"jsonrpc": "2.0", "id": id, "error": detail}


# ---- the client ----

class RemoteAgent:
    """An A2A agent at `url`, the address its card is served from, as a client reaches it.

    The card is read at once, and the first of its interfaces with the JSON-RPC binding and version 1.0 is the
    one used. `token_env_var` names an environment variable whose value is sent as a bearer token, read for each
    request so it is never written in a file; `headers` go with every request. Each HTTP answer must come within
    `timeout` seconds. Errors the agent answers raise A2AError; an unreachable agent raises an APIError.
    """

    def __init__(self, url: str, *, token_env_var: str | None = None, headers: dict | None = None,
                 timeout: float = TIMEOUT):
        parts = urllib.parse.urlsplit(url)
        if parts.scheme not in ("http", "https") or not parts.netloc:
            raise ValueError(f"an A2A agent's url must be an http or https URL: {url!r}")
        if token_env_var is not None and parts.scheme != "https" and parts.hostname not in LOOPBACK:
            raise ValueError(f"a token is sent over https, or over http to this machine only, not to {url}")
        self.base, self.token_env_var, self.timeout = url.rstrip("/"), token_env_var, timeout
        self.headers = dict(headers or {})
        self.card = self._card()
        self.name, self.description = self.card["name"], self.card["description"]
        self.endpoint = next((face["url"] for face in self.card["supportedInterfaces"]
                              if face.get("protocolBinding") == BINDING and face.get("protocolVersion") == VERSION),
                             None)
        if self.endpoint is None:
            raise A2AError(f"A2A agent {self.name} offers no {BINDING} interface of version {VERSION}")
        end = urllib.parse.urlsplit(self.endpoint)
        if (token_env_var is not None or self.headers) and (end.scheme, end.netloc) != (parts.scheme, parts.netloc):
            raise A2AError(f"A2A agent {self.name}'s card puts its interface at {end.scheme}://{end.netloc}, not where "
                           "the card was read; the token and headers are sent only there")
        self.streaming = (self.card.get("capabilities") or {}).get("streaming") is True
        self._ids = itertools.count(1)

    def about(self) -> str:
        """The card in a line or two, for the model that chooses whom to delegate to: the description and skills."""
        skills = "; ".join(f"{skill.get('name')}: {skill.get('description')}" for skill in self.card.get("skills") or []
                           if isinstance(skill, dict))
        return self.description + (f" Skills: {skills}" if skills else "")

    # ---- the protocol's methods ----

    def send(self, text: str, *, context_id: str | None = None, task_id: str | None = None,
             return_immediately: bool = False) -> dict:
        """SendMessage: `{"task": ...}` or `{"message": ...}`. It waits for the task to end, or to wait for the client,
        unless `return_immediately`."""
        params = {"message": self._message(text, context_id, task_id)}
        if return_immediately:
            params["configuration"] = {"returnImmediately": True}
        return _sent(self._call("SendMessage", params))

    def stream(self, text: str, *, context_id: str | None = None, task_id: str | None = None) -> Iterator[dict]:
        """SendStreamingMessage: each stream response, `{"task"}`, `{"message"}`, `{"statusUpdate"}` or
        `{"artifactUpdate"}`, until the agent closes the stream."""
        return self._stream("SendStreamingMessage", {"message": self._message(text, context_id, task_id)})

    def get_task(self, id: str, *, history_length: int | None = None) -> dict:
        params = {"id": id, **({"historyLength": history_length} if history_length is not None else {})}
        return _task(self._call("GetTask", params))

    def cancel_task(self, id: str) -> dict:
        return _task(self._call("CancelTask", {"id": id}))

    def subscribe(self, id: str) -> Iterator[dict]:
        """SubscribeToTask: the task as it is, then its updates until it ends."""
        return self._stream("SubscribeToTask", {"id": id})

    # ---- a child for Subagents ----

    def run(self, prompt: str, *, cancel: threading.Event | None = None, inputs=None, done_check=None,
            **unused) -> AgentResult:
        """Send `prompt` as a task and wait for it, polling GetTask, as `Subagents` runs a child.

        The run's messages are the prompt and the agent's answer, its artifacts' text. Once it has answered, a message
        `inputs("idle")` returns is sent in the same context, and answered in turn. A set `cancel` sends CancelTask
        and raises Cancelled. A task that fails, is rejected or needs a sign-in raises AgentError; one that asks for
        input ends the run with its question as the answer. An unreachable agent raises an APIError. `.run` of each
        of these errors holds the run so far. Options for a local run, such as `session` or `max_turns`, do not
        apply to a remote agent and are ignored, but a `done_check` raises ConfigError before anything is sent: no
        one would notice that it never ran.
        """
        if done_check is not None:
            raise ConfigError(f"a done check cannot rule on the answers of A2A agent {self.name}; give it to the agent "
                              "where it runs, or to the local agents alone")
        run = AgentResult([{"role": "user", "content": prompt}])
        context_id, text = None, prompt
        while True:
            try:
                task = self._wait(self.send(text, context_id=context_id, return_immediately=True), cancel, run)
            except A2AError as refused:  # an answer the agent gave, so the run stops as a failed one
                error = AgentError(f"A2A agent {self.name}: {refused}")
                error.run = run
                raise error from refused
            except APIError as unreachable:
                unreachable.run = run
                raise
            context_id, state = task["contextId"], task["status"]["state"]
            answer = artifact_text(task) or message_text(task["status"].get("message"))
            if state in ("TASK_STATE_FAILED", "TASK_STATE_REJECTED", "TASK_STATE_AUTH_REQUIRED"):
                error = AgentError(f"A2A agent {self.name}: task {task['id']} ended {state}"
                                   + (f": {answer}" if answer else ""))
                error.run = run
                raise error
            run.messages.append({"role": "assistant", "content": answer})
            run.content = answer
            follow = inputs("idle") if inputs is not None else []
            if not follow:
                return run
            run.messages.append(follow[0])
            text = follow[0]["content"]

    def _wait(self, sent: dict, cancel, run) -> dict:
        """Poll a task until it ends or waits for the client; a set `cancel` cancels it."""
        if "message" in sent:  # the agent answered at once, without a task
            message = sent["message"]
            return {"id": "", "contextId": message.get("contextId") or "",
                    "status": {"state": "TASK_STATE_COMPLETED", "message": message}}
        task, pause = sent["task"], POLL[0]
        while task["status"]["state"] not in TERMINAL | INTERRUPTED:
            if cancel is not None and cancel.wait(pause):
                try:
                    self.cancel_task(task["id"])
                except (A2AError, APIError):
                    pass  # it ended meanwhile, or cannot be canceled or reached: the run stops either way
                stopped = Cancelled(f"the run was cancelled while A2A agent {self.name} worked on task {task['id']}")
                stopped.run = run
                raise stopped
            if cancel is None:
                time.sleep(pause)
            task, pause = self.get_task(task["id"]), min(pause * 2, POLL[1])
        return task

    # ---- requests ----

    def _message(self, text: str, context_id: str | None, task_id: str | None) -> dict:
        if not text:
            raise ValueError("a message needs text")
        return {"messageId": str(uuid.uuid4()), "role": "ROLE_USER", "parts": [{"text": text}],
                **({"contextId": context_id} if context_id else {}), **({"taskId": task_id} if task_id else {})}

    def _headers(self) -> dict:
        headers = {**self.headers, "A2A-Version": VERSION}
        if self.token_env_var is not None:
            token = os.environ.get(self.token_env_var)
            if not token:
                raise A2AError(f"the variable {self.token_env_var} is not set")
            headers["Authorization"] = f"Bearer {token}"
        return headers

    def _card(self) -> dict:
        request = urllib.request.Request(self.base + CARD_PATH, headers={**self.headers, "Accept": "application/json"})
        with translate_errors(max_error_bytes=MAX_BODY), opener.open(request, timeout=self.timeout) as response:
            card = _json(response.read(MAX_BODY + 1), "its agent card")
        for key in ("name", "description", "version"):
            if not isinstance(card.get(key), str):
                raise A2AError(f"the agent card at {self.base} has no {key}")
        if not isinstance(card.get("supportedInterfaces"), list) or not all(
                isinstance(face, dict) and isinstance(face.get("url"), str) for face in card["supportedInterfaces"]):
            raise A2AError(f"the agent card at {self.base} lists no interfaces")
        return card

    def _post(self, method: str, params: dict, accept: str):
        """The open HTTP answer to one JSON-RPC request; call it inside translate_errors."""
        body = json.dumps({"jsonrpc": "2.0", "id": next(self._ids), "method": method, "params": params}).encode()
        request = urllib.request.Request(self.endpoint, data=body, method="POST", headers={
            **self._headers(), "Content-Type": "application/json", "Accept": accept})
        return opener.open(request, timeout=self.timeout)

    def _call(self, method: str, params: dict) -> dict:
        with translate_errors(max_error_bytes=MAX_BODY), self._post(method, params, "application/json") as response:
            raw = response.read(MAX_BODY + 1)
        return _result(_json(raw, method), method)

    def _stream(self, method: str, params: dict) -> Iterator[dict]:
        with translate_errors(max_error_bytes=MAX_BODY):
            response = self._post(method, params, "text/event-stream")
        if response.headers.get_content_type() != "text/event-stream":  # an error comes as one JSON answer
            with translate_errors(max_error_bytes=MAX_BODY), response:
                raw = response.read(MAX_BODY + 1)
            _result(_json(raw, method), method)
            raise A2AError(f"A2A agent {self.name} did not stream {method}")

        def events():
            with translate_errors(max_error_bytes=MAX_BODY), response:
                for data in _sse_data(response):
                    event = _result(_json(data.encode("utf-8"), method), method)
                    if not any(key in event for key in ("task", "message", "statusUpdate", "artifactUpdate")):
                        raise A2AError(f"A2A agent {self.name} streamed something that is not an update")
                    yield event
        return events()


def artifact_text(task: dict) -> str:
    """The text of a task's artifacts, one part after another."""
    return "\n".join(part_text(part) for artifact in task.get("artifacts") or [] if isinstance(artifact, dict)
                     for part in artifact.get("parts") or [] if isinstance(part, dict))


def message_text(message) -> str:
    """The text of a message's parts, or "" when there is no message."""
    if not isinstance(message, dict):
        return ""
    return "\n".join(part_text(part) for part in message.get("parts") or [] if isinstance(part, dict))


def part_text(part: dict) -> str:
    """A part as text: text as it is, data as JSON, a file as a placeholder with its name."""
    if isinstance(part.get("text"), str):
        return part["text"]
    if "data" in part:
        return json.dumps(part["data"], ensure_ascii=False)
    name = part.get("filename") or part.get("url")
    return f"[file {name}: not shown]" if name else "[file: not shown]"


def _message(role: str, text: str, task_id: str, context_id: str) -> dict:
    return {"messageId": str(uuid.uuid4()), "role": role, "parts": [{"text": text}], "taskId": task_id,
            "contextId": context_id}


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")


def _history_length(params: dict) -> int | None:
    value = params.get("historyLength")
    if value is None:
        return None
    if type(value) is not int or value < 0:
        raise A2AError("historyLength must be a whole number, 0 or more", INVALID_PARAMS)
    return value


def _json(raw: bytes, what: str):
    if len(raw) > MAX_BODY:
        raise A2AError(f"the answer to {what} is larger than {MAX_BODY} bytes")
    try:
        value = json.loads(raw)
    except ValueError:
        raise A2AError(f"the answer to {what} is not JSON") from None
    if not isinstance(value, dict):
        raise A2AError(f"the answer to {what} is not a JSON object")
    return whole_characters(value)


def _result(answer: dict, method: str) -> dict:
    """The result of a JSON-RPC answer; A2AError for an error answer or one without a result object."""
    if isinstance(answer.get("error"), dict):
        error = answer["error"]
        code = error.get("code") if type(error.get("code")) is int else None
        raise A2AError(f"{method}: {error.get('message', 'error')} (code {code})", code)
    if not isinstance(answer.get("result"), dict):
        raise A2AError(f"the answer to {method} has no result")
    return answer["result"]


def _task(value: dict) -> dict:
    """A task from the remote agent, checked for what this client reads: id, contextId and a known state."""
    status = value.get("status")
    if not isinstance(value.get("id"), str) or not isinstance(value.get("contextId"), str) \
            or not isinstance(status, dict) or status.get("state") not in STATES:
        raise A2AError("the agent answered with something that is not an A2A task")
    return value


def _sent(result: dict) -> dict:
    if "task" in result and isinstance(result["task"], dict):
        return {"task": _task(result["task"])}
    if isinstance(result.get("message"), dict):
        return {"message": result["message"]}
    raise A2AError("SendMessage answered with neither a task nor a message")


def _sse_data(response) -> Iterator[str]:
    """The data of each server-sent event, joined across its data lines; A2AError for one past MAX_BODY bytes."""
    data: list[str] = []
    size = 0
    while raw := response.readline(MAX_BODY + 1):
        size += len(raw)
        if size > MAX_BODY:
            raise A2AError(f"a streamed event is larger than {MAX_BODY:,} bytes")
        line = raw.decode("utf-8", errors="replace").rstrip("\r\n")
        if line == "":
            if data:
                yield "\n".join(data)
            data, size = [], 0
        elif line.startswith("data:"):
            data.append(line[5:].removeprefix(" "))
    if data:
        yield "\n".join(data)
