"""MCP client: reach MCP servers over stdio or Streamable HTTP and offer their tools to the agent.

Each `McpServer` either owns a server process, talking over its stdin and
stdout, or posts to a server's HTTP endpoint. It performs the `initialize`
handshake of MCP 2025-11-25, lists the server's tools, sends calls and closes
the connection. Responses are matched to requests by id, so the parent agent and
its subagents can share a server. Every request has a timeout; a timeout, the
run's cancel event or Ctrl+C sends `notifications/cancelled`. `McpServers`
starts several from a Claude-style `mcpServers` file and closes them together.
See docs/phase5-mcp.md.
"""

from dataclasses import dataclass, field
import hashlib
import itertools
import json
import math
import os
from pathlib import Path
import re
import signal
import subprocess
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from agent.client import _opener  # follows no redirects, so a token is never sent to another host
from agent.errors import Cancelled, ConfigError
from agent.tools import Tool, cancel_requested

PROTOCOL_VERSION = "2025-11-25"
SUPPORTED_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")  # all speak initialize
CLIENT_INFO = {"name": "agent-infra-cookbook", "version": "0.1"}
STARTUP_TIMEOUT = 30  # seconds for initialize and listing the tools
CALL_TIMEOUT = 60  # seconds for one tool call
CLOSE_WAIT = 2  # seconds to wait after closing stdin, and again after SIGTERM
POLL = 0.1  # seconds between checks of the run's cancel event
NAME_LIMIT = 64  # tool names the chat APIs accept: [A-Za-z0-9_-]{1,64}
STDERR_KEPT = 4000  # bytes of the server's stderr kept for error messages
HTTP_ERROR_KEPT = 500  # characters of an HTTP error body kept for error messages
QUOTED_ERROR_TYPES = ("application/json", "text/plain")  # an HTML error page is not quoted
# the variables a stdio server inherits, besides those its env_vars names
INHERITED_ENV_VARS = (("APPDATA", "HOMEDRIVE", "HOMEPATH", "LOCALAPPDATA", "PATH", "PATHEXT",
                       "PROCESSOR_ARCHITECTURE", "SYSTEMDRIVE", "SYSTEMROOT", "TEMP", "USERNAME", "USERPROFILE")
                      if os.name == "nt" else
                      ("HOME", "LOGNAME", "PATH", "SHELL", "USER", "__CF_USER_TEXT_ENCODING", "LANG", "LC_ALL",
                       "TERM", "TMPDIR", "TZ"))
COMMON_FIELDS = {"type", "startup_timeout", "call_timeout", "trusted", "enabled_tools", "disabled_tools"}
SERVER_FIELDS = {"stdio": COMMON_FIELDS | {"command", "args", "env", "env_vars", "cwd"},
                 "http": COMMON_FIELDS | {"url", "headers", "bearer_token_env_var"}}
EXPANDED_FIELDS = {"command", "args", "env", "url", "headers", "cwd"}
VARIABLE = re.compile(r"\$\{([A-Za-z_][A-Za-z0-9_]*)(:-[^}]*)?\}")


class McpError(Exception):
    """The server answered with an error, timed out, or is not running."""


class McpToolError(Exception):
    """The tool ran and reported a failure (`isError`); the model reads its text."""


@dataclass
class _Pending:
    done: threading.Event = field(default_factory=threading.Event)
    message: dict | None = None


class _Expired(Exception):
    """The HTTP server answered 404 to a request carrying a session id: the session ended."""


class McpServer:
    """One MCP server, started from `command` over stdio or reached at `url` over Streamable HTTP.
    Call `start()` before `tools()` and `close()` when done.

    A stdio server inherits only a few variables of this process's environment,
    such as PATH and HOME, and those named in `env_vars`; `env` adds more. So
    API keys reach a server only when the configuration says so.
    An HTTP server gets `headers` with every request, and `Authorization: Bearer`
    with the value of the environment variable `bearer_token_env_var`, read when
    each request is sent, so the token need not be written in a file.
    `trusted` lets the server's tool annotations decide approval: a tool marked
    read-only and not destructive then runs without asking. Otherwise every
    call needs approval, since annotations from an unknown server prove nothing.
    """

    def __init__(self, name: str, command: str | None = None, args: list[str] = (), *, url: str | None = None,
                 headers: dict | None = None, bearer_token_env_var: str | None = None,
                 env: dict | None = None, env_vars: list[str] = (), cwd: str | None = None,
                 startup_timeout: float = STARTUP_TIMEOUT,
                 call_timeout: float = CALL_TIMEOUT, trusted: bool = False,
                 enabled_tools: list[str] | None = None, disabled_tools: list[str] = ()):
        if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_-]+", name):
            raise ValueError(f"MCP server names use letters, digits, _ and -: {name!r}")
        if (command is None) == (url is None):
            raise ValueError(f"MCP server {name} needs either a command (stdio) or a url (HTTP)")
        if url is not None:
            parts = urllib.parse.urlsplit(url) if isinstance(url, str) else None
            if parts is None or parts.scheme not in ("http", "https") or not parts.netloc:
                raise ValueError(f"MCP server {name} url must be an http or https URL: {url!r}")
            if args or env is not None or env_vars or cwd is not None:
                raise ValueError(f"MCP server {name}: args, env, env_vars and cwd are for stdio servers")
            if headers is not None and not all(isinstance(k, str) and isinstance(v, str) for k, v in headers.items()):
                raise ValueError(f"MCP server {name} headers must map strings to strings")
            if bearer_token_env_var is not None and (not isinstance(bearer_token_env_var, str)
                                                     or not bearer_token_env_var):
                raise ValueError(f"MCP server {name} bearer_token_env_var must name a variable")
        else:
            if not isinstance(command, str) or not command:
                raise ValueError(f"MCP server {name} needs a command")
            if headers is not None or bearer_token_env_var is not None:
                raise ValueError(f"MCP server {name}: headers and bearer_token_env_var are for HTTP servers")
        if not all(isinstance(arg, str) for arg in args):
            raise ValueError(f"MCP server {name} args must be strings")
        if env is not None and not all(isinstance(k, str) and isinstance(v, str) for k, v in env.items()):
            raise ValueError(f"MCP server {name} env must map strings to strings")
        if not isinstance(env_vars, (list, tuple)) or not all(isinstance(var, str) and var for var in env_vars):
            raise ValueError(f"MCP server {name} env_vars must list variable names")
        for label, value in (("startup_timeout", startup_timeout), ("call_timeout", call_timeout)):
            if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
                raise ValueError(f"MCP server {name} {label} must be a positive number of seconds")
        if not isinstance(trusted, bool):
            raise ValueError(f"MCP server {name} trusted must be true or false")
        for label, names in (("enabled_tools", enabled_tools or ()), ("disabled_tools", disabled_tools)):
            if not isinstance(names, (list, tuple)) or not all(isinstance(tool, str) for tool in names):
                raise ValueError(f"MCP server {name} {label} must list tool names")
        self.name, self.command, self.args, self.env, self.cwd = name, command, list(args), env, cwd
        self.env_vars = list(env_vars)
        self.url, self.headers, self.bearer_token_env_var = url, dict(headers or {}), bearer_token_env_var
        self.startup_timeout, self.call_timeout, self.trusted = startup_timeout, call_timeout, trusted
        self.enabled_tools = None if enabled_tools is None else set(enabled_tools)
        self.disabled_tools = set(disabled_tools)
        self.server_info: dict = {}
        self.protocol_version: str | None = None
        self._process: subprocess.Popen | None = None
        self._ids = itertools.count(1)
        self._pending: dict[int, _Pending] = {}
        self._lock = threading.Lock()  # guards writes to stdin and the pending table
        self._stderr = b""
        self._listed: list[dict] = []
        self._threads: list[threading.Thread] = []
        self._session_id: str | None = None  # HTTP: MCP-Session-Id, once the server assigns one
        self._open = False  # HTTP: between start() and close()
        self._init_lock = threading.Lock()  # HTTP: one new session at a time after one expires

    def start(self) -> None:
        """Start the process or open the connection, perform the handshake and list the tools,
        within `startup_timeout`."""
        if self.url is None:
            inherited = {var: os.environ[var] for var in (*INHERITED_ENV_VARS, *self.env_vars) if var in os.environ}
            environ = {**inherited, **(self.env or {})}
            try:
                self._process = subprocess.Popen([self.command, *self.args], cwd=self.cwd, env=environ,
                                                 stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                                 stderr=subprocess.PIPE, start_new_session=True)
            except OSError as error:
                raise McpError(f"cannot start MCP server {self.name}: {error}") from error
            self._threads = [threading.Thread(target=self._read, name=f"mcp-{self.name}", daemon=True),
                             threading.Thread(target=self._drain_stderr, name=f"mcp-{self.name}-stderr",
                                              daemon=True)]
            for thread in self._threads:
                thread.start()
        else:
            self._open = True
        deadline = time.monotonic() + self.startup_timeout
        try:
            self._initialize(self.startup_timeout)
            self._listed = self._list_tools(deadline)
        except BaseException:
            self.close()
            raise

    def tools(self) -> list[Tool]:
        """The server's tools as registry tools, named mcp__<server>__<tool>."""
        listed = [tool for tool in self._listed
                  if (self.enabled_tools is None or tool["name"] in self.enabled_tools)
                  and tool["name"] not in self.disabled_tools]
        names: set[str] = set()
        return [self._adapt(tool, names) for tool in listed]

    def call(self, tool: str, arguments: dict) -> str:
        """Call a tool and return its result as text; raise McpToolError when the tool reports one."""
        result = self._request("tools/call", {"name": tool, "arguments": arguments}, timeout=self.call_timeout)
        text = result_text(result)
        if result.get("isError") is True:
            raise McpToolError(text or "the tool reported an error")
        return text

    def close(self) -> None:
        """Stdio: close stdin, wait, then end the server's process group with SIGTERM and SIGKILL.
        HTTP: end the session with DELETE, which a server may refuse with 405."""
        if self.url is not None:
            if self._open and self._session_id is not None:
                try:
                    self._send_http("DELETE", None, timeout=CLOSE_WAIT)
                except (McpError, _Expired):
                    pass  # the session is gone either way
            self._open = False
            self._fail_pending(f"MCP server {self.name} was closed")
            return
        process = self._process
        if process is None:
            return
        try:
            process.stdin.close()
        except OSError:
            pass
        for sig in (None, signal.SIGTERM, signal.SIGKILL):
            if sig is not None:
                try:
                    os.killpg(process.pid, sig)
                except (ProcessLookupError, PermissionError):
                    pass
            try:
                process.wait(CLOSE_WAIT)
                break
            except subprocess.TimeoutExpired:
                continue
        try:
            os.killpg(process.pid, signal.SIGKILL)  # anything the server started in its group
        except (ProcessLookupError, PermissionError):
            pass
        for thread in self._threads:
            thread.join(CLOSE_WAIT)  # each closes its pipe at end of file
        self._fail_pending(f"MCP server {self.name} was closed")

    # ---- the connection ----

    def _initialize(self, timeout: float) -> None:
        result = self._request("initialize", {
            "protocolVersion": PROTOCOL_VERSION, "capabilities": {}, "clientInfo": CLIENT_INFO,
        }, timeout=timeout, renew=False)
        if result.get("protocolVersion") not in SUPPORTED_VERSIONS:
            raise McpError(f"MCP server {self.name} speaks protocol {result.get('protocolVersion')!r}; "
                           f"this client supports {', '.join(SUPPORTED_VERSIONS)}")
        self.protocol_version, self.server_info = result["protocolVersion"], result.get("serverInfo") or {}
        self._notify("notifications/initialized")

    def _running(self) -> bool:
        if self.url is not None:
            return self._open
        return self._process is not None and self._process.poll() is None

    def _list_tools(self, deadline: float) -> list[dict]:
        tools, cursor = [], None
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise McpError(f"MCP server {self.name} did not list its tools within {self.startup_timeout} s")
            result = self._request("tools/list", {"cursor": cursor} if cursor else {}, timeout=remaining)
            for tool in result.get("tools") or []:
                if isinstance(tool, dict) and isinstance(tool.get("name"), str):
                    tools.append(tool)
            cursor = result.get("nextCursor")
            if not cursor:
                return tools

    def _request(self, method: str, params: dict, *, timeout: float, renew: bool = True) -> dict:
        if not self._running():
            raise McpError(f"MCP server {self.name} is not running{self._stderr_tail()}")
        pending = _Pending()
        with self._lock:
            id = next(self._ids)
            self._pending[id] = pending
        deadline = time.monotonic() + timeout
        message = {"jsonrpc": "2.0", "id": id, "method": method, "params": params}
        try:
            if self.url is None:
                with self._lock:
                    self._write(message)
            else:  # in another thread, so this one can watch the timeout and the cancel event
                threading.Thread(target=self._post_request, args=(message, pending, timeout),
                                 name=f"mcp-{self.name}-{id}", daemon=True).start()
            while not pending.done.wait(POLL):
                if cancel_requested():
                    self._cancel(id, "the run was cancelled")
                    raise Cancelled(f"the run was cancelled while {self.name} handled {method}")
                if time.monotonic() >= deadline:
                    self._cancel(id, "timed out")
                    raise McpError(f"MCP server {self.name} did not answer {method} within {timeout:g} s")
        except KeyboardInterrupt:
            self._cancel(id, "interrupted by the user")
            raise
        finally:
            with self._lock:
                self._pending.pop(id, None)
        message = pending.message or {}
        if "expired" in message and renew:  # HTTP 404: start a new session, as the spec requires, then retry
            with self._init_lock:
                if self._session_id == message["expired"]:
                    self._session_id = None
                    self._initialize(max(deadline - time.monotonic(), POLL))
            return self._request(method, params, timeout=max(deadline - time.monotonic(), POLL), renew=False)
        if "expired" in message:
            raise McpError(f"MCP server {self.name} ended its session")
        if "error" in message:
            error = message["error"] if isinstance(message["error"], dict) else {}
            raise McpError(f"MCP server {self.name}: {error.get('message', 'error')} (code {error.get('code')})")
        if "result" not in message:
            raise McpError(message.get("closed") or f"MCP server {self.name} sent no result")
        return message["result"] if isinstance(message["result"], dict) else {}

    def _notify(self, method: str, params: dict | None = None) -> None:
        message = {"jsonrpc": "2.0", "method": method, **({"params": params} if params else {})}
        self._send(message)

    def _send(self, message: dict, timeout: float | None = None) -> None:
        """Send a notification or a response, which expects no answer."""
        if self.url is None:
            with self._lock:
                self._write(message)
            return
        try:
            self._send_http("POST", message, timeout=timeout or min(self.call_timeout, CALL_TIMEOUT))
        except _Expired as expired:
            raise McpError(f"MCP server {self.name} ended its session") from expired

    def _cancel(self, id: int, reason: str) -> None:
        try:  # briefly: after Ctrl+C, a slow server must not hold the user
            self._send({"jsonrpc": "2.0", "method": "notifications/cancelled",
                        "params": {"requestId": id, "reason": reason}}, timeout=CLOSE_WAIT)
        except McpError:
            pass  # the server is gone, so nothing is left to cancel

    def _write(self, message: dict) -> None:
        """One JSON-RPC message per line, as stdio requires; the caller holds the lock."""
        line = json.dumps(message, ensure_ascii=False, separators=(",", ":")) + "\n"
        try:
            self._process.stdin.write(line.encode("utf-8", errors="replace"))
            self._process.stdin.flush()
        except (OSError, ValueError) as error:
            raise McpError(f"cannot write to MCP server {self.name}: {error}{self._stderr_tail()}") from error

    def _read(self) -> None:
        """Hand each response to its request; answer requests from the server we do not support."""
        with self._process.stdout as stdout:
            for line in stdout:
                self._receive(line)
        self._threads[1].join(CLOSE_WAIT)  # read the end of its log before reporting the exit
        self._fail_pending(f"MCP server {self.name} exited{self._stderr_tail()}")

    def _receive(self, line: bytes) -> None:
        try:
            message = json.loads(line)
        except ValueError:
            return  # the spec forbids anything but MCP messages on stdout; skip it
        if not isinstance(message, dict):
            return
        self._dispatch(message)

    def _dispatch(self, message: dict) -> None:
        """Hand a response to its request; answer a request from the server, which this client does not serve."""
        if "method" in message and "id" in message:  # sampling, roots, elicitation: not offered
            try:
                self._send({"jsonrpc": "2.0", "id": message["id"],
                            "error": {"code": -32601, "message": f"{message['method']} is not supported"}})
            except McpError:
                pass
        elif "id" in message:
            with self._lock:
                pending = self._pending.get(message["id"])
            if pending is not None:
                pending.message = message
                pending.done.set()

    def _drain_stderr(self) -> None:
        """Keep the end of the server's log; a full pipe would block the server."""
        with self._process.stderr as stderr:
            for chunk in iter(lambda: stderr.read1(4096), b""):
                self._stderr = (self._stderr + chunk)[-STDERR_KEPT:]

    def _fail_pending(self, reason: str) -> None:
        with self._lock:
            waiting = list(self._pending.values())
        for pending in waiting:
            if not pending.done.is_set():
                pending.message = {"closed": reason}
                pending.done.set()

    def _stderr_tail(self) -> str:
        tail = self._stderr.decode("utf-8", errors="replace").strip()
        return f"; its stderr ends: {tail[-500:]}" if tail else ""

    # ---- Streamable HTTP ----

    def _post_request(self, message: dict, pending: _Pending, timeout: float) -> None:
        """POST a request and read its answer, as JSON or an SSE stream, until its response arrives.

        A stream that ends before the response, after events with ids, is resumed with
        `Last-Event-ID` after the server's `retry` delay, as the spec asks, until the
        request's own timeout.
        """
        session, deadline = self._session_id, time.monotonic() + timeout
        timeout += CLOSE_WAIT  # the waiting request decides when time is up, and cancels on the server
        try:
            resume = self._send_http("POST", message, timeout=timeout)
            while resume is not None and not pending.done.is_set() and self._running():
                last, wait = resume
                left = deadline - time.monotonic()
                if left <= 0:
                    break
                time.sleep(min((wait or 0) / 1000, left))
                resume = self._send_http("GET", None, timeout=max(deadline - time.monotonic(), POLL) + CLOSE_WAIT,
                                         last_event=last)
            if not pending.done.is_set():
                raise McpError(f"MCP server {self.name} answered {message['method']} without a response")
        except _Expired:
            pending.message = {"expired": session}
            pending.done.set()
        except (McpError, OSError, ValueError) as error:
            pending.message = {"closed": str(error)}
            pending.done.set()

    def _send_http(self, verb: str, message: dict | None, *, timeout: float,
                   last_event: str | None = None) -> tuple[str, int | None] | None:
        """One HTTP exchange: POST a message, DELETE the session, or GET to resume an SSE stream.

        Each message an answer carries goes to `_dispatch`. Returns the last event id and
        retry delay of an SSE stream that had event ids, so it can be resumed; else None.
        """
        headers = {"Accept": "application/json, text/event-stream", **self.headers}
        if self.bearer_token_env_var is not None:
            token = os.environ.get(self.bearer_token_env_var)
            if not token:
                raise McpError(f"MCP server {self.name}: the variable {self.bearer_token_env_var} is not set")
            headers["Authorization"] = f"Bearer {token}"
        if self._session_id is not None:
            headers["MCP-Session-Id"] = self._session_id
        if self.protocol_version is not None:
            headers["MCP-Protocol-Version"] = self.protocol_version
        if last_event is not None:
            headers["Last-Event-ID"] = last_event
        body = None
        if message is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(message, ensure_ascii=False).encode("utf-8", errors="replace")
        request = urllib.request.Request(self.url, data=body, headers=headers, method=verb)
        try:
            response = _opener.open(request, timeout=timeout)
        except urllib.error.HTTPError as error:
            with error:
                kind = error.headers.get_content_type() if error.headers is not None else ""
                try:
                    text = (error.read(HTTP_ERROR_KEPT).decode("utf-8", errors="replace").strip()
                            if kind in QUOTED_ERROR_TYPES else "")
                except OSError:
                    text = ""
            if error.code == 404 and "MCP-Session-Id" in headers:
                raise _Expired() from None
            if verb == "DELETE" and error.code == 405:
                return
            raise McpError(f"MCP server {self.name} answered HTTP {error.code}" + (f": {text}" if text else "")) \
                from None
        except (urllib.error.URLError, OSError) as error:
            raise McpError(f"cannot reach MCP server {self.name}: {getattr(error, 'reason', error)}") from error
        try:  # a body cut off or not JSON fails as McpError, so it cannot replace a timeout, a cancel or Ctrl+C
            with response:
                if message is not None and message.get("method") == "initialize":
                    self._session_id = response.headers.get("MCP-Session-Id") or None
                if response.status == 202 or verb == "DELETE":
                    return None
                if response.headers.get_content_type() == "text/event-stream":
                    last, wait = last_event, None
                    for event, data, retry in _sse_events(response):
                        last, wait = event if event is not None else last, retry if retry is not None else wait
                        if data.strip():
                            self._dispatch_all(json.loads(data))
                    return (last, wait) if last is not None else None
                data = response.read()
            if data.strip():
                self._dispatch_all(json.loads(data))
        except (OSError, ValueError) as error:
            raise McpError(f"MCP server {self.name} sent an unreadable answer: {error}") from error
        return None

    def _dispatch_all(self, answer) -> None:
        for item in answer if isinstance(answer, list) else [answer]:  # 2025-03-26 allowed batches
            if isinstance(item, dict):
                self._dispatch(item)

    # ---- tools ----

    def _adapt(self, tool: dict, names: set[str]) -> Tool:
        raw = tool["name"]
        schema = tool.get("inputSchema") if isinstance(tool.get("inputSchema"), dict) else {}
        parameters = {**schema, "type": "object", "properties": schema.get("properties") or {}}
        description = tool.get("description") or tool.get("title") or raw
        hints = tool.get("annotations") if isinstance(tool.get("annotations"), dict) else {}
        read_only = hints.get("readOnlyHint") is True and hints.get("destructiveHint") is not True
        return Tool(tool_name(self.name, raw, names), f"{description} (MCP server {self.name})", parameters,
                    lambda **arguments: self.call(raw, arguments), not (self.trusted and read_only))


def _sse_events(response):
    """(id, data, retry) for each server-sent event; id and retry are None when the event has none."""
    event = retry = None
    data: list[str] = []
    for raw in response:
        line = raw.decode("utf-8", errors="replace").rstrip("\r\n")
        if line == "":
            if data or event is not None or retry is not None:
                yield event, "\n".join(data), retry
            event = retry = None
            data = []
            continue
        field_name, _, value = line.partition(":")
        value = value[1:] if value.startswith(" ") else value
        if field_name == "data":
            data.append(value)
        elif field_name == "id":
            event = value
        elif field_name == "retry" and value.isdigit():
            retry = int(value)
    if data:
        yield event, "\n".join(data), retry


def tool_name(server: str, tool: str, used: set[str]) -> str:
    """mcp__<server>__<tool> with characters outside [A-Za-z0-9_-] as _, at most 64 characters;
    a name that is too long or already used gets an 8-character hash of the original."""
    base = "mcp__" + server + "__" + re.sub(r"[^A-Za-z0-9_-]", "_", tool)
    name = base
    if len(name) > NAME_LIMIT or name in used:
        digest = hashlib.sha1(f"{server}\0{tool}".encode("utf-8", errors="replace")).hexdigest()[:8]
        name = base[:NAME_LIMIT - 9] + "_" + digest
    used.add(name)
    return name


def result_text(result: dict) -> str:
    """A tool result as text: text blocks as they are, other blocks as short placeholders, and
    `structuredContent` as JSON when there are no blocks."""
    parts = []
    for block in result.get("content") or []:
        if not isinstance(block, dict):
            continue
        kind = block.get("type")
        if kind == "text" and isinstance(block.get("text"), str):
            parts.append(block["text"])
        elif kind == "resource" and isinstance(block.get("resource"), dict):
            resource = block["resource"]
            parts.append(resource["text"] if isinstance(resource.get("text"), str)
                         else f"[binary resource {resource.get('uri', '')}]")
        elif kind == "resource_link":
            parts.append(f"[resource link {block.get('uri', '')}]")
        elif kind in ("image", "audio"):
            parts.append(f"[{kind} {block.get('mimeType', '')}: not shown to the model]")
    if not parts and result.get("structuredContent") is not None:
        return json.dumps(result["structuredContent"], ensure_ascii=False)
    return "\n".join(parts)


def expand(value, server: str):
    """`${VAR}` and `${VAR:-default}` replaced from this process's environment in a string, the
    strings of a list or the values of an object. As in a shell,
    the default also replaces an empty value; a variable without one must be set."""
    if isinstance(value, list):
        return [expand(item, server) for item in value]
    if isinstance(value, dict):
        return {key: expand(item, server) for key, item in value.items()}
    if not isinstance(value, str):
        return value
    def replace(match):
        found = os.environ.get(match[1])
        if match[2] is not None and not found:
            return match[2][2:]
        if found is None:
            raise ValueError(f"MCP server {server}: the variable {match[1]} is not set and has no default")
        return found
    return VARIABLE.sub(replace, value)


class McpServers:
    """Several servers started and closed together; a `with` block closes them."""

    def __init__(self, servers: list[McpServer]):
        names = [server.name for server in servers]
        if len(set(names)) != len(names):
            raise ValueError("MCP server names must be distinct")
        self.servers = list(servers)

    @classmethod
    def from_file(cls, path: str | Path) -> "McpServers":
        """Read `{"mcpServers": {name: {command, args, env, ...} or {"type": "http", url, headers, ...}}}`,
        the .mcp.json format, expanding `${VAR}` in command, args, env, cwd, url and headers."""
        try:
            data = json.loads(Path(path).read_text(encoding="utf-8-sig"))
            if not isinstance(data, dict) or not isinstance(data.get("mcpServers"), dict):
                raise ValueError("an MCP file needs an mcpServers object")
            servers = []
            for name, spec in data["mcpServers"].items():
                if not isinstance(spec, dict):
                    raise ValueError(f"MCP server {name} must be an object")
                kind = spec.get("type", "stdio")
                if kind not in SERVER_FIELDS:
                    raise ValueError(f"MCP server {name}: type {kind!r} is not supported; use stdio or http"
                                     + (" (the HTTP+SSE transport is deprecated)" if kind == "sse" else ""))
                unknown = set(spec) - SERVER_FIELDS[kind]
                if unknown:
                    raise ValueError(f"MCP server {name} has unknown fields: {', '.join(sorted(unknown))}")
                spec = {key: expand(value, name) if key in EXPANDED_FIELDS else value
                        for key, value in spec.items() if key != "type"}
                servers.append(McpServer(name, **spec))
            return cls(servers)
        except (OSError, ValueError, TypeError) as error:
            raise ConfigError(f"cannot load MCP servers {path}: {error}") from error

    def start(self) -> "McpServers":
        """Start every server; if one fails, close those already started and raise."""
        started = []
        try:
            for server in self.servers:
                server.start()
                started.append(server)
        except BaseException:
            for server in started:
                server.close()
            raise
        return self

    def tools(self) -> list[Tool]:
        return [tool for server in self.servers for tool in server.tools()]

    def close(self) -> None:
        for server in self.servers:
            server.close()

    def __enter__(self) -> "McpServers":
        return self.start()

    def __exit__(self, *exc) -> None:
        self.close()
