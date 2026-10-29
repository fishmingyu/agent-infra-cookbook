"""An MCP server's protocol, whatever carries it: the handshake, its tools, and requests matched by id.

`McpServer` performs the `initialize` handshake of MCP 2025-11-25, lists the
server's tools and sends calls. Responses are matched to requests by id, so the
parent agent and its subagents can share a server. Every request has a timeout;
a timeout, the run's cancel event or Ctrl+C sends `notifications/cancelled`.
A subclass carries the messages: see stdio.py and http.py.
"""

from dataclasses import dataclass, field
import hashlib
import itertools
import json
import math
import re
import threading
import time

from agent.errors import Cancelled
from agent.tools.registry import Tool, cancel_requested

PROTOCOL_VERSION = "2025-11-25"
SUPPORTED_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")  # all speak initialize
CLIENT_INFO = {"name": "agent-infra-cookbook", "version": "0.1"}
STARTUP_TIMEOUT = 30  # seconds for initialize and listing the tools
CALL_TIMEOUT = 60  # seconds for one tool call
CLOSE_WAIT = 2  # seconds to wait for a server to stop, or for a cancel to be sent
POLL = 0.1  # seconds between checks of the run's cancel event
NAME_LIMIT = 64  # tool names the chat APIs accept: [A-Za-z0-9_-]{1,64}


class McpError(Exception):
    """The server answered with an error, timed out, or is not running."""


class McpToolError(Exception):
    """The tool ran and reported a failure (`isError`); the model reads its text."""


@dataclass
class Pending:
    """A request waiting for its answer: the response message, or the error that ended the wait."""

    done: threading.Event = field(default_factory=threading.Event)
    message: dict | None = None
    error: Exception | None = None

    def answer(self, message: dict) -> None:
        self.message = message
        self.done.set()

    def fail(self, error: Exception) -> None:
        if not self.done.is_set():  # an answer that already arrived stands
            self.error = error
            self.done.set()


class McpServer:
    """One MCP server. Call `start()` before `tools()` and `close()` when done.

    `trusted` lets the server's tool annotations decide approval: a tool marked
    read-only and not destructive then runs without asking. Otherwise every call
    needs approval, since annotations from an unknown server prove nothing.

    A subclass opens and closes the connection and sends messages: `_open()`,
    `close()`, `_running()`, `_send()`, and `_post()` when a request is sent
    differently; it hands each message it receives to `_dispatch()`.
    """

    def __init__(self, name: str, *, startup_timeout: float = STARTUP_TIMEOUT, call_timeout: float = CALL_TIMEOUT,
                 trusted: bool = False, enabled_tools: list[str] | None = None, disabled_tools: list[str] = ()):
        if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_-]+", name):
            raise ValueError(f"MCP server names use letters, digits, _ and -: {name!r}")
        for label, value in (("startup_timeout", startup_timeout), ("call_timeout", call_timeout)):
            if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
                raise ValueError(f"MCP server {name} {label} must be a positive number of seconds")
        if not isinstance(trusted, bool):
            raise ValueError(f"MCP server {name} trusted must be true or false")
        for label, names in (("enabled_tools", enabled_tools or ()), ("disabled_tools", disabled_tools)):
            if not isinstance(names, (list, tuple)) or not all(isinstance(tool, str) for tool in names):
                raise ValueError(f"MCP server {name} {label} must list tool names")
        self.name, self.startup_timeout, self.call_timeout, self.trusted = name, startup_timeout, call_timeout, trusted
        self.enabled_tools = None if enabled_tools is None else set(enabled_tools)
        self.disabled_tools = set(disabled_tools)
        self.server_info: dict = {}
        self.protocol_version: str | None = None
        self._ids = itertools.count(1)
        self._pending: dict[int, Pending] = {}
        self._lock = threading.Lock()  # guards the pending table, and a stdio server's stdin
        self._listed: list[dict] = []

    def start(self) -> None:
        """Connect, perform the handshake and list the tools, within `startup_timeout`."""
        self._open()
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
        raise NotImplementedError

    # ---- what a transport provides ----

    def _open(self) -> None:
        raise NotImplementedError

    def _running(self) -> bool:
        raise NotImplementedError

    def _send(self, message: dict, timeout: float | None = None) -> None:
        """Send a notification or a response, which expects no answer."""
        raise NotImplementedError

    def _post(self, message: dict, pending: Pending, timeout: float) -> None:
        """Send a request; its answer reaches `pending` through `_dispatch()`."""
        self._send(message)

    def _log_tail(self) -> str:
        """What the server logged last, for error messages."""
        return ""

    # ---- requests and responses ----

    def _initialize(self, timeout: float) -> None:
        result = self._request("initialize", {
            "protocolVersion": PROTOCOL_VERSION, "capabilities": {}, "clientInfo": CLIENT_INFO,
        }, timeout=timeout)
        if result.get("protocolVersion") not in SUPPORTED_VERSIONS:
            raise McpError(f"MCP server {self.name} speaks protocol {result.get('protocolVersion')!r}; "
                           f"this client supports {', '.join(SUPPORTED_VERSIONS)}")
        self.protocol_version, self.server_info = result["protocolVersion"], result.get("serverInfo") or {}
        self._send({"jsonrpc": "2.0", "method": "notifications/initialized"})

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

    def _request(self, method: str, params: dict, *, timeout: float) -> dict:
        """Send a request and wait for its result, watching the timeout and the run's cancel event."""
        if not self._running():
            raise McpError(f"MCP server {self.name} is not running{self._log_tail()}")
        pending = Pending()
        with self._lock:
            id = next(self._ids)
            self._pending[id] = pending
        deadline = time.monotonic() + timeout
        try:
            self._post({"jsonrpc": "2.0", "id": id, "method": method, "params": params}, pending, timeout)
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
        if pending.error is not None:
            raise pending.error
        message = pending.message
        if "error" in message:
            error = message["error"] if isinstance(message["error"], dict) else {}
            raise McpError(f"MCP server {self.name}: {error.get('message', 'error')} (code {error.get('code')})")
        if "result" not in message:
            raise McpError(f"MCP server {self.name} sent no result")
        return message["result"] if isinstance(message["result"], dict) else {}

    def _cancel(self, id: int, reason: str) -> None:
        try:  # briefly: after Ctrl+C, a slow server must not hold the user
            self._send({"jsonrpc": "2.0", "method": "notifications/cancelled",
                        "params": {"requestId": id, "reason": reason}}, timeout=CLOSE_WAIT)
        except McpError:
            pass  # the server is gone, so nothing is left to cancel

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
                pending.answer(message)

    def _fail_pending(self, reason: str) -> None:
        with self._lock:
            waiting = list(self._pending.values())
        for pending in waiting:
            pending.fail(McpError(reason))

    def _adapt(self, tool: dict, names: set[str]) -> Tool:
        raw = tool["name"]
        schema = tool.get("inputSchema") if isinstance(tool.get("inputSchema"), dict) else {}
        parameters = {**schema, "type": "object", "properties": schema.get("properties") or {}}
        description = tool.get("description") or tool.get("title") or raw
        hints = tool.get("annotations") if isinstance(tool.get("annotations"), dict) else {}
        read_only = hints.get("readOnlyHint") is True and hints.get("destructiveHint") is not True
        return Tool(tool_name(self.name, raw, names), f"{description} (MCP server {self.name})", parameters,
                    lambda **arguments: self.call(raw, arguments), not (self.trusted and read_only))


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
