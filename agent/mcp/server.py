"""An MCP server's protocol, whatever carries it: the handshake, its tools, resources and prompts,
and requests matched by id.

`McpServer` first asks `server/discover`, which a server of protocol 2026-07-28
answers; such a server gets the protocol version and client details in the
`_meta` of every request. Any other answer, or none, falls back to the
`initialize` handshake of 2025-11-25 and earlier. It lists the server's tools
and sends calls; it also lists and reads resources and prompts.
Responses are matched to requests by id, so the parent agent and its subagents
can share a server. Every request has a timeout; a timeout, the run's cancel
event or Ctrl+C sends `notifications/cancelled`. A server that announces a new
tool list is listed again by `refresh()`. A subclass carries the messages: see
stdio.py and http.py.
"""

from dataclasses import dataclass, field
import hashlib
import itertools
import json
import math
import re
import threading
import time
from typing import Callable

from agent.errors import Cancelled
from agent.tools.registry import Tool, cancel_requested

MODERN_VERSION = "2026-07-28"  # per-request metadata and server/discover, no initialize
PROTOCOL_VERSION = "2025-11-25"
SUPPORTED_VERSIONS = ("2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05")  # all speak initialize
META = "io.modelcontextprotocol/"  # the prefix of the _meta keys 2026-07-28 defines
UNSUPPORTED_VERSION = -32022  # a 2026-07-28 server's answer to a version it does not speak
DISCOVER_WAIT = 5  # seconds a stdio server has to answer server/discover before initialize is tried
INPUT_ROUNDS = 5  # times one request is sent again with the input a 2026-07-28 server asked for
ASKS_INPUT = ("tools/call", "resources/read", "prompts/get")  # where such a server may ask for it
CLIENT_INFO = {"name": "agent-infra-cookbook", "version": "0.1"}
STARTUP_TIMEOUT = 30  # seconds for initialize and listing the tools
CALL_TIMEOUT = 60  # seconds for one tool call
CLOSE_WAIT = 2  # seconds to wait for a server to stop, or for a cancel to be sent
POLL = 0.1  # seconds between checks of the run's cancel event
NAME_LIMIT = 64  # tool names the chat APIs accept: [A-Za-z0-9_-]{1,64}
SHOWN = ("name", "title", "description", "inputSchema", "annotations")  # what a registry tool is made from
SIGN_IN = threading.Lock()  # one person signs in to one server at a time, however many start together


class McpError(Exception):
    """The server answered with an error, timed out, or is not running; `code` is the JSON-RPC
    code of an error answer, else None."""

    def __init__(self, message: str, code: int | None = None):
        super().__init__(message)
        self.code = code


class AuthorizationRequired(McpError):
    """An HTTP server refused the request until the person signs in: `challenge` says what it needs,
    `seen` is a digest of the Authorization header it refused."""

    def __init__(self, message: str, challenge, seen: str | None = None):
        super().__init__(message)
        self.challenge, self.seen = challenge, seen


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

    `always_load` says how the application offers its tools: True in every
    request, False only once a search finds them, None as the application decides
    for servers that do not say; see `McpServers.split()`. `lazy_start` lets
    `McpServers.start()` leave the server stopped when its `cache` holds a tool list
    still fresh: the server offers that list and starts on the first request that
    needs it, which a call makes only if the tool it calls is listed as it was.

    `elicit(server, params)` answers a 2026-07-28 server that asks the person to
    fill in a form (`elicitation/create`, form mode) before it can finish a call:
    it returns `{"action": "accept", "content": {...}}`, or `"decline"` or
    `"cancel"`. With it, the client says it can elicit; without it, such a call
    fails. `sample(server, params)` answers a request to use the model
    (`sampling/createMessage`) with `{"role": "assistant", "content": {...},
    "model": ..., "stopReason": ...}`, and `roots`, a list of
    `{"uri": "file:///...", "name": ...}`, answers `roots/list`. Each callback runs
    in the thread that made the request, and is offered only when given.

    A subclass opens and closes the connection and sends messages: `_open()`,
    `close()`, `_running()`, `_send()`, and `_post()` when a request is sent
    differently; it hands what it receives to `_dispatch_all()`.
    """

    def __init__(self, name: str, *, startup_timeout: float = STARTUP_TIMEOUT, call_timeout: float = CALL_TIMEOUT,
                 trusted: bool = False, enabled_tools: list[str] | None = None, disabled_tools: list[str] = (),
                 always_load: bool | None = None, lazy_start: bool = False,
                 elicit: Callable[[str, dict], dict] | None = None, sample: Callable[[str, dict], dict] | None = None,
                 roots: list[dict] | None = None):
        if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_-]+", name):
            raise ValueError(f"MCP server names use letters, digits, _ and -: {name!r}")
        for label, value in (("startup_timeout", startup_timeout), ("call_timeout", call_timeout)):
            if type(value) not in (int, float) or not math.isfinite(value) or value <= 0:
                raise ValueError(f"MCP server {name} {label} must be a positive number of seconds")
        for label, value in (("trusted", trusted), ("lazy_start", lazy_start)):
            if not isinstance(value, bool):
                raise ValueError(f"MCP server {name} {label} must be true or false")
        if always_load is not None and not isinstance(always_load, bool):
            raise ValueError(f"MCP server {name} always_load must be true, false or absent")
        for label, names in (("enabled_tools", enabled_tools or ()), ("disabled_tools", disabled_tools)):
            if not isinstance(names, (list, tuple)) or not all(isinstance(tool, str) for tool in names):
                raise ValueError(f"MCP server {name} {label} must list tool names")
        self.name, self.startup_timeout, self.call_timeout, self.trusted = name, startup_timeout, call_timeout, trusted
        self.elicit, self.sample, self.roots = elicit, sample, roots
        self.always_load, self.lazy_start = always_load, lazy_start
        self.cache = None  # a ToolCache that keeps the tool list of a server with lazy_start
        self.waiting = False  # offering a cached list, not started: the first request that needs it starts it
        self.list_ttl_ms: int | None = None  # how long the last tool list holds, as the server said; None: not said
        self.list_scope: str | None = None  # whose list it is: "public", "private", or None when not said
        self.enabled_tools = None if enabled_tools is None else set(enabled_tools)
        self.disabled_tools = set(disabled_tools)
        self.server_info: dict = {}
        self.capabilities: dict = {}  # what the server said it offers: tools, resources, prompts
        self.protocol_version: str | None = None
        self.modern = False  # the server speaks 2026-07-28, so every request carries the metadata
        self.legacy = False  # it did not answer server/discover: a restart goes straight to initialize
        self.changed = False  # the server announced a new tool list that refresh() has not fetched yet
        self.offered: set[str] = set()  # every registry name tools() has given, to replace on an update
        self.started_with: set[str] = set()  # the names it offered when it started
        self._starting = False  # in start(), which signs in itself, outside the startup deadline
        self._ids = itertools.count(1)
        self._pending: dict[int, Pending] = {}
        self._lock = threading.Lock()  # guards the pending table; the reader takes it, so never hold it to send
        self._waking = threading.Lock()  # held while a waiting server starts, which other requests wait for
        self._listed: list[dict] = []

    def start(self) -> None:
        """Connect, learn the server's protocol and list the tools, within `startup_timeout`."""
        self._open()
        self._starting = True
        try:
            try:
                self._connect(time.monotonic() + self.startup_timeout)
            except AuthorizationRequired as needed:
                with SIGN_IN:
                    signed = self._sign_in(needed)
                if not signed:
                    raise
                self._connect(time.monotonic() + self.startup_timeout)  # the person's time is not the server's
        except BaseException:
            self.close()
            raise
        finally:
            self._starting = False
        self.waiting = False
        self.started_with = {tool.name for tool in self.tools()}
        self._remember()

    def wait_with(self, entry: dict) -> None:
        """Offer a cached tool list without starting: `entry` is what `ToolCache.get()` returned."""
        self._listed, self.capabilities, self.server_info = list(entry["tools"]), entry["capabilities"], \
            entry["server_info"]
        self.waiting = True
        self.started_with = {tool.name for tool in self.tools()}

    def stop_waiting(self) -> None:
        """Start for no later request. A start a request has under way finishes first, so a close after this one
        stops the server it started."""
        with self._waking:
            self.waiting = False

    def fingerprint(self) -> str | None:
        """A hash of how this server is started, for the tool cache; None when its list may not be kept."""
        return None

    def listed(self) -> list[dict]:
        """The tools as the server last listed them, before enabled_tools and disabled_tools apply."""
        return list(self._listed)

    def _wake(self) -> None:
        """Start a waiting server, once, however many requests need it at the same time. The registry was built
        from the cached list, so `started_with` stays that list's names: `McpServers.update()` then offers every
        tool the server lists now. A start that fails leaves it waiting, for the next request to try again."""
        with self._waking:
            if self.waiting:
                kept = self.started_with
                self.start()
                self.started_with = kept

    def _remember(self) -> None:
        """Keep the tool list just fetched, when this server starts lazily and has a cache."""
        if self.lazy_start and self.cache is not None:
            self.cache.put(self)

    def _sign_in(self, needed: AuthorizationRequired) -> bool:
        """Let the person sign in, as `needed` asks; False when this server cannot."""
        return False

    def _connect(self, deadline: float) -> None:
        """Learn the server's protocol and list its tools, once the connection is open."""
        self._handshake(deadline)
        self._listed = self._list_tools(deadline)
        self._listen()

    def tools(self) -> list[Tool]:
        """The server's tools as registry tools, named mcp__<server>__<tool>."""
        listed = [tool for tool in self._listed
                  if (self.enabled_tools is None or tool["name"] in self.enabled_tools)
                  and tool["name"] not in self.disabled_tools]
        names: set[str] = set()
        tools = [self._adapt(tool, names) for tool in listed]
        self.offered |= {tool.name for tool in tools}
        return tools

    def refresh(self) -> bool:
        """List the tools again if the server announced a change; on failure keep the old list.

        Returns whether the list was fetched again.
        """
        if not self.changed or self.waiting:
            return False
        self.changed = False
        try:
            self._listed = self._list_tools(time.monotonic() + self.startup_timeout)
        except McpError:
            self.changed = True  # try again next time
            return False
        except BaseException:  # Ctrl+C or a cancelled run: the change is still to be fetched
            self.changed = True
            raise
        self._remember()
        return True

    def resources(self) -> list[dict]:
        """The server's resources, `{"uri", "name", ...}` each; none when it offers none."""
        if "resources" not in self.capabilities:
            return []
        self._wake()
        return self._list_all("resources/list", "resources", time.monotonic() + self.startup_timeout)

    def read_resource(self, uri: str) -> str:
        """A resource's contents as text: text as it is, binary contents as short placeholders."""
        self._wake()
        result = self._answered("resources/read", {"uri": uri})
        return "\n".join(_block_text({"type": "resource", "resource": content})
                         for content in result.get("contents") or [] if isinstance(content, dict))

    def prompts(self) -> list[dict]:
        """The server's prompts, `{"name", "description", "arguments": [...]}` each; none when it offers none."""
        if "prompts" not in self.capabilities:
            return []
        self._wake()
        return self._list_all("prompts/list", "prompts", time.monotonic() + self.startup_timeout)

    def get_prompt(self, name: str, arguments: dict[str, str] | None = None) -> list[dict]:
        """A prompt filled in with `arguments`, as messages `{"role": "user" or "assistant", "content": text}`."""
        self._wake()
        result = self._answered("prompts/get", {"name": name, "arguments": arguments or {}})
        return [{"role": "assistant" if message.get("role") == "assistant" else "user",
                 "content": _block_text(message.get("content") if isinstance(message.get("content"), dict) else {})}
                for message in result.get("messages") or [] if isinstance(message, dict)]

    def call(self, tool: str, arguments: dict, *, cached: dict | None = None) -> str:
        """Call a tool and return its result as text; raise McpToolError when the tool reports one.

        A waiting server starts first. `cached` is the definition a registry tool was made from while the server
        waited, which its approval was decided by; a call on a waiting server without it compares the cached list.
        If the running server lists `tool` otherwise, or not at all, the call is not sent: McpToolError says so, and
        the next request offers the tools as they are now. Every call made from a cached definition is checked, not
        only the one that starts the server.
        """
        if self.waiting:
            if cached is None:
                cached = self._shown(tool)
            self._wake()
        if cached is not None and self._shown(tool) != cached:
            raise McpToolError(f"{tool} changed since MCP server {self.name}'s tool list was cached, so it was "
                               "not called; the next request offers the server's current tools")
        result = self._answered("tools/call", {"name": tool, "arguments": arguments})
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

    discover_wait: float | None = DISCOVER_WAIT  # None: all of startup_timeout

    def _handshake(self, deadline: float) -> None:
        """Ask `server/discover`; a server that does not answer it with a discover result speaks an
        `initialize` version, which later connections, such as a restart, go to straight away."""
        self.modern = False
        if not self.legacy:
            left = deadline - time.monotonic()
            try:
                result = self._request("server/discover", {}, timeout=min(self.discover_wait or left, left))
            except AuthorizationRequired:
                raise  # not an older server: one this person may not use yet
            except McpError as error:
                if error.code == UNSUPPORTED_VERSION:  # a 2026-07-28 server, without a version we speak
                    raise McpError(f"MCP server {self.name} does not speak protocol {MODERN_VERSION}: "
                                   f"{error}") from None
                result = {}
            versions = result.get("supportedVersions")
            if isinstance(versions, list):
                return self._discovered(result, versions)
            self.legacy = True
        if not self._running():  # a server that ended on server/discover: start it once more for initialize
            self._reopen()
        self._initialize(max(deadline - time.monotonic(), POLL))

    def _discovered(self, result: dict, versions: list) -> None:
        """Take a discover result: the server speaks 2026-07-28, or none of the versions this client does."""
        if MODERN_VERSION not in versions:
            raise McpError(f"MCP server {self.name} speaks protocols {versions}; this client supports "
                           f"{', '.join((MODERN_VERSION, *SUPPORTED_VERSIONS))}")
        meta = result.get("_meta") if isinstance(result.get("_meta"), dict) else {}
        capabilities = result.get("capabilities")
        self.modern, self.protocol_version = True, MODERN_VERSION
        self.capabilities = capabilities if isinstance(capabilities, dict) else {}
        self.server_info = meta.get(META + "serverInfo") if isinstance(meta.get(META + "serverInfo"), dict) else {}

    def _reopen(self) -> None:
        """Open the connection again, after the server ended it on `server/discover`."""
        raise McpError(f"MCP server {self.name} is not running{self._log_tail()}")

    def _meta(self) -> dict:
        """What every 2026-07-28 request carries in `params._meta`: the client capabilities the callbacks offer."""
        capabilities = {**({"elicitation": {"form": {}}} if self.elicit is not None else {}),
                        **({"sampling": {}} if self.sample is not None else {}),
                        **({"roots": {}} if self.roots is not None else {})}
        return {META + "protocolVersion": MODERN_VERSION, META + "clientCapabilities": capabilities,
                META + "clientInfo": CLIENT_INFO}

    def _answered(self, method: str, params: dict) -> dict:
        """The result of a request a 2026-07-28 server may answer by asking for input first: each time it
        asks, the person answers through `elicit`, and the request is sent again with the answers."""
        for _ in range(INPUT_ROUNDS + 1):
            result = self._request(method, params, timeout=self.call_timeout)
            if result.get("resultType") != "input_required":
                return result
            params = {key: value for key, value in params.items() if key not in ("inputResponses", "requestState")}
            params["inputResponses"] = self._inputs(method, result)
            if "requestState" in result:  # echoed exactly, never read
                params["requestState"] = result["requestState"]
        raise McpError(f"MCP server {self.name} asked for input to {method} more than {INPUT_ROUNDS} times")

    def _inputs(self, method: str, result: dict) -> dict:
        """The answers to what an input_required result asks for: a form, the model, the roots; McpError for
        what the client does not offer."""
        asked = result.get("inputRequests") or {}
        if not isinstance(asked, dict):
            raise McpError(f"MCP server {self.name} asked for input to {method} in a form this client cannot read")
        answers = {}
        for key, request in asked.items():
            params = request.get("params") if isinstance(request, dict) else None
            params = params if isinstance(params, dict) else {}
            kind = request.get("method") if isinstance(request, dict) else None
            if kind == "elicitation/create" and self.elicit is not None and params.get("mode", "form") == "form":
                answers[key] = self.elicit(self.name, params)
            elif kind == "sampling/createMessage" and self.sample is not None:
                answers[key] = self.sample(self.name, params)
            elif kind == "roots/list" and self.roots is not None:
                answers[key] = {"roots": list(self.roots)}
            else:
                raise McpError(f"MCP server {self.name} asked for input to {method} ({kind}), which this "
                               "client does not provide")
        return answers

    def _listen(self) -> None:
        """Ask a 2026-07-28 server that can announce new tool lists to do so, on a request it answers
        only when it stops; the announcements reach `_dispatch()`. An older stdio server announces
        without being asked."""
        if not self.modern or not (self.capabilities.get("tools") or {}).get("listChanged"):
            return
        with self._lock:
            id = next(self._ids)
        self._send({"jsonrpc": "2.0", "id": id, "method": "subscriptions/listen",
                    "params": {"notifications": {"toolsListChanged": True}, "_meta": self._meta()}})

    def _initialize(self, timeout: float) -> None:
        result = self._request("initialize", {
            "protocolVersion": PROTOCOL_VERSION, "capabilities": {}, "clientInfo": CLIENT_INFO,
        }, timeout=timeout)
        if result.get("protocolVersion") not in SUPPORTED_VERSIONS:
            raise McpError(f"MCP server {self.name} speaks protocol {result.get('protocolVersion')!r}; "
                           f"this client supports {', '.join((MODERN_VERSION, *SUPPORTED_VERSIONS))}")
        info = result.get("serverInfo")
        self.protocol_version, self.server_info = result["protocolVersion"], info if isinstance(info, dict) else {}
        capabilities = result.get("capabilities")
        self.capabilities = capabilities if isinstance(capabilities, dict) else {}
        self._send({"jsonrpc": "2.0", "method": "notifications/initialized"})

    def _list_tools(self, deadline: float) -> list[dict]:
        """Every tool; `list_ttl_ms` and `list_scope` become what the pages said about keeping them."""
        hints: dict = {}
        tools = self._list_all("tools/list", "tools", deadline, hints)
        self.list_ttl_ms, self.list_scope = hints.get("ttl_ms"), hints.get("scope")
        return tools

    def _list_all(self, method: str, key: str, deadline: float, hints: dict | None = None) -> list[dict]:
        """Every page of a list, such as tools/list: the entries that have a name, or a uri for resources.

        Into `hints`, for a 2026-07-28 server: `ttl_ms`, the shortest `ttlMs` of the pages, a missing or
        negative one counting as 0, as the protocol says; and `scope`, "private" unless every page says
        `cacheScope` "public". An older server's pages say neither.
        """
        entries, cursor, field = [], None, "uri" if key == "resources" else "name"
        while True:
            remaining = deadline - time.monotonic()
            if remaining <= 0:
                raise McpError(f"MCP server {self.name} did not list its {key} within {self.startup_timeout} s")
            result = self._request(method, {"cursor": cursor} if cursor else {}, timeout=remaining)
            for entry in result.get(key) or []:
                if isinstance(entry, dict) and isinstance(entry.get(field), str):
                    entries.append(entry)
            if hints is not None and self.modern:
                ttl = result.get("ttlMs")
                ttl = int(ttl) if type(ttl) in (int, float) and math.isfinite(ttl) and ttl > 0 else 0
                hints["ttl_ms"] = min(hints.get("ttl_ms", ttl), ttl)
                public = result.get("cacheScope") == "public" and hints.get("scope", "public") == "public"
                hints["scope"] = "public" if public else "private"
            cursor = result.get("nextCursor")
            if not cursor:
                return entries

    def _request(self, method: str, params: dict, *, timeout: float) -> dict:
        """Send a request and wait for its result, watching the timeout and the run's cancel event."""
        if self.modern or method == "server/discover":
            params = {**params, "_meta": {**(params.get("_meta") or {}), **self._meta()}}
        pending = Pending()
        with self._lock:
            id = next(self._ids)
            self._pending[id] = pending
        deadline = time.monotonic() + timeout
        try:
            if not self._running():  # asked once it is pending: a server that ends from now on fails it
                raise McpError(f"MCP server {self.name} is not running{self._log_tail()}")
            self._post({"jsonrpc": "2.0", "id": id, "method": method, "params": params}, pending, timeout)
            while not pending.done.wait(POLL):
                if cancel_requested():
                    self._cancel(id, "the run was cancelled")
                    raise Cancelled(f"the run was cancelled while {self.name} handled {method}")
                if time.monotonic() >= deadline:
                    self._cancel(id, "timed out")
                    raise McpError(f"MCP server {self.name} did not answer {method} within {timeout:.3g} s")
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
            code = error.get("code") if type(error.get("code")) is int else None
            raise McpError(f"MCP server {self.name}: {error.get('message', 'error')} (code {error.get('code')})", code)
        if "result" not in message:
            raise McpError(f"MCP server {self.name} sent no result")
        result = message["result"] if isinstance(message["result"], dict) else {}
        kind = result.get("resultType", "complete")  # 2026-07-28 names the kind of every result
        if kind == "input_required" and method not in ASKS_INPUT:
            raise McpError(f"MCP server {self.name} asked for input to {method}, which it may not")
        if kind not in ("complete", "input_required"):
            raise McpError(f"MCP server {self.name} answered {method} with a result of unknown type {kind!r}")
        return result

    def _cancel(self, id: int, reason: str) -> None:
        try:  # briefly: after Ctrl+C, a slow server must not hold the user
            self._send({"jsonrpc": "2.0", "method": "notifications/cancelled",
                        "params": {"requestId": id, "reason": reason}}, timeout=CLOSE_WAIT)
        except McpError:
            pass  # the server is gone, so nothing is left to cancel

    def _dispatch_all(self, answer) -> None:
        """Dispatch a message, or each of a batch, which 2025-03-26 allowed; anything else is skipped."""
        for item in answer if isinstance(answer, list) else [answer]:
            if isinstance(item, dict):
                self._dispatch(item)

    def _dispatch(self, message: dict) -> None:
        """Hand a response to its request; answer a request from the server, of which this client serves only
        ping; note a new tool list."""
        if message.get("method") == "notifications/tools/list_changed" and "id" not in message:
            self.changed = True
        elif "method" in message and "id" in message:  # sampling, roots, elicitation: not offered
            answer = ({"result": {}} if message["method"] == "ping" else
                      {"error": {"code": -32601, "message": f"{message['method']} is not supported"}})
            try:
                self._send({"jsonrpc": "2.0", "id": message["id"], **answer})
            except McpError:
                pass
        elif isinstance(message.get("id"), (int, float)):  # ours are numbers, so any other answers nothing we sent
            with self._lock:
                pending = self._pending.get(message["id"])
            if pending is not None:
                pending.answer(message)

    def _fail_pending(self, reason: str) -> None:
        with self._lock:
            waiting = list(self._pending.values())
        for pending in waiting:
            pending.fail(McpError(reason))

    def _shown(self, tool: str) -> dict | None:
        """The parts of a listed tool its registry tool is made from, or None when it is not listed."""
        for listed in self._listed:
            if listed["name"] == tool:
                return {key: listed.get(key) for key in SHOWN}
        return None

    def _adapt(self, tool: dict, names: set[str]) -> Tool:
        raw = tool["name"]
        schema = tool.get("inputSchema") if isinstance(tool.get("inputSchema"), dict) else {}
        parameters = {**schema, "type": "object", "properties": schema.get("properties") or {}}
        description = tool.get("description") or tool.get("title") or raw
        hints = tool.get("annotations") if isinstance(tool.get("annotations"), dict) else {}
        read_only = hints.get("readOnlyHint") is True and hints.get("destructiveHint") is not True
        # Made from a cached list, the tool keeps the definition its approval came from, so that each of its calls,
        # however long after the server starts, is checked against what the server lists then.
        cached = {key: tool.get(key) for key in SHOWN} if self.waiting else None
        return Tool(tool_name(self.name, raw, names), f"{description} (MCP server {self.name})", parameters,
                    lambda **arguments: self.call(raw, arguments, cached=cached), not (self.trusted and read_only))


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
    parts = [text for block in result.get("content") or [] if isinstance(block, dict) if (text := _block_text(block))]
    if not parts and result.get("structuredContent") is not None:
        return json.dumps(result["structuredContent"], ensure_ascii=False)
    return "\n".join(parts)


def _block_text(block: dict) -> str:
    """One content block as text; what the model cannot read becomes a short placeholder, an unknown kind ""."""
    kind = block.get("type")
    if kind == "text" and isinstance(block.get("text"), str):
        return block["text"]
    if kind == "resource" and isinstance(block.get("resource"), dict):
        resource = block["resource"]
        return (resource["text"] if isinstance(resource.get("text"), str)
                else f"[binary resource {resource.get('uri', '')}]")
    if kind == "resource_link":
        return f"[resource link {block.get('uri', '')}]"
    if kind in ("image", "audio"):
        return f"[{kind} {block.get('mimeType', '')}: not shown to the model]"
    return ""
