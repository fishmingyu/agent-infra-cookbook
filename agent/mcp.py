"""MCP client: start MCP servers over stdio and offer their tools to the agent.

Each `McpServer` owns one server process: it starts it, performs the
`initialize` handshake of MCP 2025-11-25, lists the server's tools, sends calls
and closes it. A reader thread matches responses to requests by id, so the
parent agent and its subagents can share a server. Every request has a timeout;
a timeout, the run's cancel event or Ctrl+C sends `notifications/cancelled`.
`McpServers` starts several from a Claude-style `mcpServers` file and closes
them together. See docs/phase5-mcp.md.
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

from agent.errors import Cancelled, ConfigError
from agent.tools import Tool, cancel_requested

PROTOCOL_VERSION = "2025-11-25"
SUPPORTED_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")  # all speak initialize
CLIENT_INFO = {"name": "agent-infra-cookbook", "version": "0.1"}
STARTUP_TIMEOUT = 30  # seconds for initialize and listing the tools, as in Codex
CALL_TIMEOUT = 60  # seconds for one tool call
CLOSE_WAIT = 2  # seconds to wait after closing stdin, and again after SIGTERM, as the Python SDK does
POLL = 0.1  # seconds between checks of the run's cancel event
NAME_LIMIT = 64  # tool names the chat APIs accept: [A-Za-z0-9_-]{1,64}
STDERR_KEPT = 4000  # bytes of the server's stderr kept for error messages
SERVER_FIELDS = {"type", "command", "args", "env", "cwd", "startup_timeout", "call_timeout", "trusted",
                 "enabled_tools", "disabled_tools"}


class McpError(Exception):
    """The server answered with an error, timed out, or is not running."""


class McpToolError(Exception):
    """The tool ran and reported a failure (`isError`); the model reads its text."""


@dataclass
class _Pending:
    done: threading.Event = field(default_factory=threading.Event)
    message: dict | None = None


class McpServer:
    """One MCP server reached over stdio. Call `start()` before `tools()` and `close()` when done.

    `trusted` lets the server's tool annotations decide approval: a tool marked
    read-only and not destructive then runs without asking. Otherwise every
    call needs approval, since annotations from an unknown server prove nothing.
    """

    def __init__(self, name: str, command: str, args: list[str] = (), *, env: dict | None = None,
                 cwd: str | None = None, startup_timeout: float = STARTUP_TIMEOUT,
                 call_timeout: float = CALL_TIMEOUT, trusted: bool = False,
                 enabled_tools: list[str] | None = None, disabled_tools: list[str] = ()):
        if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_-]+", name):
            raise ValueError(f"MCP server names use letters, digits, _ and -: {name!r}")
        if not isinstance(command, str) or not command:
            raise ValueError(f"MCP server {name} needs a command")
        if not all(isinstance(arg, str) for arg in args):
            raise ValueError(f"MCP server {name} args must be strings")
        if env is not None and not all(isinstance(k, str) and isinstance(v, str) for k, v in env.items()):
            raise ValueError(f"MCP server {name} env must map strings to strings")
        for label, value in (("startup_timeout", startup_timeout), ("call_timeout", call_timeout)):
            if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
                raise ValueError(f"MCP server {name} {label} must be a positive number of seconds")
        if not isinstance(trusted, bool):
            raise ValueError(f"MCP server {name} trusted must be true or false")
        for label, names in (("enabled_tools", enabled_tools or ()), ("disabled_tools", disabled_tools)):
            if not isinstance(names, (list, tuple)) or not all(isinstance(tool, str) for tool in names):
                raise ValueError(f"MCP server {name} {label} must list tool names")
        self.name, self.command, self.args, self.env, self.cwd = name, command, list(args), env, cwd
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

    def start(self) -> None:
        """Start the process, perform the handshake and list the tools, within `startup_timeout`."""
        environ = {**os.environ, **(self.env or {})}
        try:
            self._process = subprocess.Popen([self.command, *self.args], cwd=self.cwd, env=environ,
                                             stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                                             stderr=subprocess.PIPE, start_new_session=True)
        except OSError as error:
            raise McpError(f"cannot start MCP server {self.name}: {error}") from error
        self._threads = [threading.Thread(target=self._read, name=f"mcp-{self.name}", daemon=True),
                         threading.Thread(target=self._drain_stderr, name=f"mcp-{self.name}-stderr", daemon=True)]
        for thread in self._threads:
            thread.start()
        deadline = time.monotonic() + self.startup_timeout
        try:
            result = self._request("initialize", {
                "protocolVersion": PROTOCOL_VERSION, "capabilities": {}, "clientInfo": CLIENT_INFO,
            }, timeout=self.startup_timeout)
            if result.get("protocolVersion") not in SUPPORTED_VERSIONS:
                raise McpError(f"MCP server {self.name} speaks protocol {result.get('protocolVersion')!r}; "
                               f"this client supports {', '.join(SUPPORTED_VERSIONS)}")
            self.protocol_version, self.server_info = result["protocolVersion"], result.get("serverInfo") or {}
            self._notify("notifications/initialized")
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
        """Close stdin, wait, then end the server's process group with SIGTERM and SIGKILL."""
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
        process = self._process
        if process is None or process.poll() is not None:
            raise McpError(f"MCP server {self.name} is not running{self._stderr_tail()}")
        pending = _Pending()
        with self._lock:
            id = next(self._ids)
            self._pending[id] = pending
        deadline = time.monotonic() + timeout
        try:
            with self._lock:
                self._write({"jsonrpc": "2.0", "id": id, "method": method, "params": params})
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
        if "error" in message:
            error = message["error"] if isinstance(message["error"], dict) else {}
            raise McpError(f"MCP server {self.name}: {error.get('message', 'error')} (code {error.get('code')})")
        if "result" not in message:
            raise McpError(message.get("closed") or f"MCP server {self.name} sent no result")
        return message["result"] if isinstance(message["result"], dict) else {}

    def _notify(self, method: str, params: dict | None = None) -> None:
        with self._lock:
            self._write({"jsonrpc": "2.0", "method": method, **({"params": params} if params else {})})

    def _cancel(self, id: int, reason: str) -> None:
        try:
            self._notify("notifications/cancelled", {"requestId": id, "reason": reason})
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
        if "method" in message and "id" in message:  # sampling, roots, elicitation: not offered
            try:
                with self._lock:
                    self._write({"jsonrpc": "2.0", "id": message["id"],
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
    `structuredContent` as JSON when there are no blocks, as Pi does."""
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


class McpServers:
    """Several servers started and closed together; a `with` block closes them."""

    def __init__(self, servers: list[McpServer]):
        names = [server.name for server in servers]
        if len(set(names)) != len(names):
            raise ValueError("MCP server names must be distinct")
        self.servers = list(servers)

    @classmethod
    def from_file(cls, path: str | Path) -> "McpServers":
        """Read `{"mcpServers": {name: {command, args, env, ...}}}`, the format of Claude Code's .mcp.json."""
        try:
            data = json.loads(Path(path).read_text(encoding="utf-8-sig"))
            if not isinstance(data, dict) or not isinstance(data.get("mcpServers"), dict):
                raise ValueError("an MCP file needs an mcpServers object")
            servers = []
            for name, spec in data["mcpServers"].items():
                if not isinstance(spec, dict):
                    raise ValueError(f"MCP server {name} must be an object")
                if spec.get("type", "stdio") != "stdio":
                    raise ValueError(f"MCP server {name}: only stdio servers are supported, not {spec['type']}")
                unknown = set(spec) - SERVER_FIELDS
                if unknown:
                    raise ValueError(f"MCP server {name} has unknown fields: {', '.join(sorted(unknown))}")
                spec = {key: value for key, value in spec.items() if key != "type"}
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
