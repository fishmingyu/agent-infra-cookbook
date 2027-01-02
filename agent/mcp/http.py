"""An MCP server reached over Streamable HTTP: each message is a POST, answered as JSON or an SSE stream.

A 2026-07-28 server gets, besides the body, the method and the name of what it
acts on in headers, and the arguments a tool's schema marks with `x-mcp-header`.
An older server gets the session it assigned at `initialize`.
"""

import base64
import http.client
import json
import os
import re
import socket
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from agent.errors import APIError
from agent.http import opener  # raises APIError for a redirect, so a token is never sent to another host
from agent.mcp.cache import fingerprint
from agent.mcp.oauth import LOCAL_HOSTS, Challenge, OAuth, digest
from agent.mcp.server import (CALL_TIMEOUT, CLOSE_WAIT, META, MODERN_VERSION, POLL, AuthorizationRequired, McpError,
                              McpServer, Pending)

HTTP_ERROR_KEPT = 500  # characters of an HTTP error body kept for error messages
HTTP_ERROR_READ = 65_536  # bytes of an HTTP error body read, to find a JSON-RPC error in it
QUOTED_ERROR_TYPES = ("application/json", "text/plain")  # an HTML error page is not quoted
NAMED = {"tools/call": "name", "resources/read": "uri", "prompts/get": "name"}  # what Mcp-Name carries
LISTEN_RETRY = (1, 2, 4, 8, 16, 30)  # seconds before opening a listen stream that ended again, then 30 each time
HEADER_NAME = re.compile(r"[!#$%&'*+.^_`|~0-9A-Za-z-]+")  # an HTTP field name, RFC 9110
# what "oauth" may set in an MCP file: Claude Code's spelling, or this package's
OAUTH_FIELDS = {"clientId": "client_id", "callbackPort": "callback_port", "scopes": "scopes",
                "client_id": "client_id", "callback_port": "callback_port"}


class _NotOffered(Exception):
    """The server keeps no stream of announcements: it answered the listen stream's GET with 404 or 405."""


class SessionExpired(Exception):
    """The server answered 404 to a request carrying a session id: the session ended."""

    def __init__(self, session: str | None = None):
        super().__init__(session)
        self.session = session


class HttpServer(McpServer):
    """A server at `url`. It gets `headers` with every request, and `Authorization: Bearer`
    with the value of the environment variable `bearer_token_env_var`, read when each
    request is sent, so the token need not be written in a file. Or `oauth`, True or
    the options of `OAuth`, signs the person in when the server answers 401, as
    oauth.py describes. A session the server ends is started again once, as the
    spec requires. A 2026-07-28 tool whose
    `x-mcp-header` marks break the spec's rules is left out, with the reason in
    `rejected`. See `McpServer` for the options.
    """

    discover_wait = None  # an older HTTP server refuses server/discover at once; a slow new one may need long

    def __init__(self, name: str, url: str, *, headers: dict | None = None, bearer_token_env_var: str | None = None,
                 oauth: bool | dict | OAuth | None = None, **options):
        super().__init__(name, **options)
        parts = urllib.parse.urlsplit(url) if isinstance(url, str) else None
        if parts is None or parts.scheme not in ("http", "https") or not parts.netloc:
            raise ValueError(f"MCP server {name} url must be an http or https URL: {url!r}")
        if headers is not None and not all(isinstance(k, str) and isinstance(v, str) for k, v in headers.items()):
            raise ValueError(f"MCP server {name} headers must map strings to strings")
        if bearer_token_env_var is not None and (not isinstance(bearer_token_env_var, str)
                                                 or not bearer_token_env_var):
            raise ValueError(f"MCP server {name} bearer_token_env_var must name a variable")
        if oauth not in (None, False) and bearer_token_env_var is not None:
            raise ValueError(f"MCP server {name} takes oauth or bearer_token_env_var, not both")
        if oauth not in (None, False) and parts.scheme != "https" and parts.hostname not in LOCAL_HOSTS:
            raise ValueError(f"MCP server {name} uses oauth, so its url must be https; a token is never sent "
                             "in clear text to another machine")
        if isinstance(oauth, dict):
            unknown = set(oauth) - set(OAUTH_FIELDS)
            if unknown:
                raise ValueError(f"MCP server {name} oauth has unknown fields: {', '.join(sorted(unknown))}")
            oauth = OAuth(url, **{OAUTH_FIELDS[key]: value for key, value in oauth.items()})
        elif oauth is True:
            oauth = OAuth(url)
        elif oauth is not None and oauth is not False and not isinstance(oauth, OAuth):
            raise ValueError(f"MCP server {name} oauth must be true, false or an object of options")
        self.oauth: OAuth | None = oauth or None
        self.url, self.headers, self.bearer_token_env_var = url, dict(headers or {}), bearer_token_env_var
        self._session_id: str | None = None  # MCP-Session-Id, once the server assigns one
        self._mirrored: dict[str, dict[str, tuple[str, ...]]] = {}  # tool -> Mcp-Param name -> argument path
        self._streams: dict = {}  # request id or "listen" -> the response being read, to shut it down
        self._closing = threading.Event()  # set by close(), which stops the listen stream
        self.rejected: dict[str, str] = {}  # tools left out, and why
        self._connected = False  # between start() and close()
        self._renewing = threading.Lock()  # one new session at a time after one expires

    def close(self) -> None:
        """End the session with DELETE, which a server may refuse with 405."""
        self._closing.set()
        if self._connected and self._session_id is not None:
            try:
                self._exchange("DELETE", None, timeout=CLOSE_WAIT)
            except (McpError, SessionExpired):
                pass  # the session is gone either way
        self._connected = False
        for key in list(self._streams):
            self._shut(key)
        self._fail_pending(f"MCP server {self.name} was closed")

    def fingerprint(self) -> str | None:
        """The URL, headers and token this server is reached with, hashed. A list the server marks private is
        not kept when the person signs in with OAuth: the sign-in, not this configuration, decides whose it is."""
        if self.list_scope == "private" and self.oauth is not None:
            return None
        token = os.environ.get(self.bearer_token_env_var) if self.bearer_token_env_var else None
        return fingerprint({"type": "http", "url": self.url, "headers": self.headers, "token": token,
                            "oauth": self.oauth is not None})

    def _open(self) -> None:
        self._connected = True
        self._closing.clear()

    def _running(self) -> bool:
        return self._connected

    def _request(self, method: str, params: dict, *, timeout: float, renew: bool = True,
                 authenticate: bool = True) -> dict:
        deadline = time.monotonic() + timeout
        try:
            return super()._request(method, params, timeout=timeout)
        except AuthorizationRequired as needed:
            if self.oauth is None or not authenticate or self._starting:  # start() signs in outside its deadline
                raise
            self.oauth.authorize(needed.challenge, seen=needed.seen)  # in this thread, on the person's time
            return self._request(method, params, timeout=timeout, renew=renew, authenticate=False)
        except SessionExpired as expired:
            if not renew or method == "initialize":
                raise McpError(f"MCP server {self.name} ended its session") from None
            with self._renewing:
                if self._session_id == expired.session:
                    self._session_id = None
                    self._initialize(max(deadline - time.monotonic(), POLL))
            return self._request(method, params, timeout=max(deadline - time.monotonic(), POLL), renew=False,
                                 authenticate=authenticate)

    def _sign_in(self, needed: AuthorizationRequired) -> bool:
        if self.oauth is None:
            return False
        self.oauth.authorize(needed.challenge, seen=needed.seen)
        return True

    def _list_tools(self, deadline: float) -> list[dict]:
        """The tools; for a 2026-07-28 server, without those whose `x-mcp-header` marks break its rules."""
        tools = super()._list_tools(deadline)
        if not self.modern:
            return tools
        kept, mirrored, rejected = [], {}, {}
        for tool in tools:
            try:
                mirrored[tool["name"]] = _mirrored(tool.get("inputSchema"))
            except ValueError as problem:
                rejected[tool["name"]] = str(problem)
                continue
            kept.append(tool)
        self._mirrored, self.rejected = mirrored, rejected  # whole, for calls sent while it listed
        return kept

    def _listen(self) -> None:
        """Hold a stream open for the server's announcements, in a thread of its own, when it can announce
        new tool lists: subscriptions/listen for a 2026-07-28 server, the GET stream for an older one."""
        if (self.capabilities.get("tools") or {}).get("listChanged"):
            threading.Thread(target=self._keep_listening, name=f"mcp-{self.name}-listen", daemon=True).start()

    def _keep_listening(self) -> None:
        """Open the listen stream, and open it again when it ends, after a growing pause, until close().

        Announcements reach `_dispatch()`. A server that keeps no GET stream is not asked again. A request
        refused for a sign-in is tried again later; signing in is left to the requests the person waits on.
        """
        attempt = 0
        while not self._closing.is_set():
            opened = time.monotonic()
            try:
                if self.modern:
                    with self._lock:
                        id = next(self._ids)
                    self._exchange("POST", {"jsonrpc": "2.0", "id": id, "method": "subscriptions/listen", "params": {
                        "notifications": {"toolsListChanged": True}, "_meta": self._meta()}}, timeout=None,
                        stream="listen")
                else:
                    self._exchange("GET", None, timeout=None, stream="listen")
            except _NotOffered:
                return
            except (McpError, SessionExpired):
                pass  # the stream broke or was refused: open it again below
            attempt = 0 if time.monotonic() - opened > LISTEN_RETRY[-1] else attempt + 1
            self._closing.wait(LISTEN_RETRY[min(attempt, len(LISTEN_RETRY)) - 1] if attempt else 0)

    def _cancel(self, id: int, reason: str) -> None:
        """A 2026-07-28 server takes a closed response stream as the cancel; an older one gets the notification."""
        if not self.modern:
            return super()._cancel(id, reason)
        with self._lock:
            self._pending.pop(id, None)  # a response whose headers arrive later must be closed at once
        self._shut(id)

    def _shut(self, key) -> None:
        with self._lock:
            response = self._streams.pop(key, None)
        # Shut the socket down rather than closing the response: the reader thread holds the response's
        # buffer while it waits for data, and close() would wait with it. A request whose answer has not
        # begun is removed from _pending, so a late stream is closed before reading it.
        connection = getattr(getattr(getattr(response, "fp", None), "raw", None), "_sock", None)
        if connection is not None:
            try:
                connection.shutdown(socket.SHUT_RDWR)
            except OSError:
                pass  # the stream is gone either way

    def _post(self, message: dict, pending: Pending, timeout: float) -> None:
        # In another thread, so the waiting one can watch the timeout and the cancel event.
        threading.Thread(target=self._answer, args=(message, pending, timeout),
                         name=f"mcp-{self.name}-{message['id']}", daemon=True).start()

    def _send(self, message: dict, timeout: float | None = None) -> None:
        try:
            self._exchange("POST", message, timeout=timeout or min(self.call_timeout, CALL_TIMEOUT))
        except SessionExpired as expired:
            raise McpError(f"MCP server {self.name} ended its session") from expired

    def _answer(self, message: dict, pending: Pending, timeout: float) -> None:
        """POST a request and read its answer, as JSON or an SSE stream, until its response arrives.

        A stream that ends before the response, after events with ids, is resumed with
        `Last-Event-ID` after the server's `retry` delay, as the spec asks, until the
        request's own timeout.
        """
        session, deadline = self._session_id, time.monotonic() + timeout
        timeout += CLOSE_WAIT  # the waiting request decides when time is up, and cancels on the server
        try:
            resume = self._exchange("POST", message, timeout=timeout)
            while resume is not None and not pending.done.is_set() and self._running():
                last, wait = resume
                left = deadline - time.monotonic()
                if left <= 0:
                    break
                time.sleep(min((wait or 0) / 1000, left))
                resume = self._exchange("GET", None, timeout=max(deadline - time.monotonic(), POLL) + CLOSE_WAIT,
                                        last_event=last)
            if not pending.done.is_set():
                raise McpError(f"MCP server {self.name} answered {message['method']} without a response")
        except SessionExpired:
            pending.fail(SessionExpired(session))
        except (McpError, OSError, ValueError) as error:
            pending.fail(error if isinstance(error, McpError) else McpError(str(error)))

    def _exchange(self, verb: str, message: dict | None, *, timeout: float | None, last_event: str | None = None,
                  refreshed: bool = False, stream: str | None = None) -> tuple[str, int | None] | None:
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
        request = message is not None and "id" in message and "method" in message  # not a cancel, nor a close
        if self.oauth is not None:
            if self.oauth.expired() and not refreshed and request:
                refreshed = self.oauth.refresh()
            if self.oauth.authorization():
                headers["Authorization"] = self.oauth.authorization()
        if self._session_id is not None:
            headers["MCP-Session-Id"] = self._session_id
        version = self.protocol_version or _requested_version(message)
        if version is not None:
            headers["MCP-Protocol-Version"] = version
        if version == MODERN_VERSION and message is not None and "method" in message:
            headers.update(self._metadata_headers(message))
        if last_event is not None:
            headers["Last-Event-ID"] = last_event
        body = None
        if message is not None:
            headers["Content-Type"] = "application/json"
            body = json.dumps(message, ensure_ascii=False).encode("utf-8", errors="replace")
        request = urllib.request.Request(self.url, data=body, headers=headers, method=verb)
        try:
            response = opener.open(request, timeout=timeout)
        except urllib.error.HTTPError as error:
            with error:
                kind = error.headers.get_content_type() if error.headers is not None else ""
                try:
                    body = error.read(HTTP_ERROR_READ) if kind in QUOTED_ERROR_TYPES else b""
                except (OSError, http.client.HTTPException):
                    body = b""
            text = body.decode("utf-8", errors="replace").strip()[:HTTP_ERROR_KEPT]
            if error.code == 404 and "MCP-Session-Id" in headers:
                raise SessionExpired() from None
            if verb == "DELETE" and error.code == 405:
                return None
            if stream is not None and verb == "GET" and error.code in (404, 405):
                raise _NotOffered() from None
            challenge = Challenge.parse(error.headers.get("WWW-Authenticate") if error.headers is not None else None)
            if self.oauth is not None and (error.code == 401 or challenge.error == "insufficient_scope"):
                if error.code == 401 and not refreshed and request and self.oauth.refresh():  # without the person
                    return self._exchange(verb, message, timeout=timeout, last_event=last_event, refreshed=True)
                raise AuthorizationRequired(f"MCP server {self.name} answered HTTP {error.code}: "
                                            + ("it needs more scope" if error.code == 403 else "sign in first"),
                                            challenge, digest(headers.get("Authorization")))
            answer = _json_or_none(body) if kind == "application/json" and message is not None else None
            if isinstance(answer, dict) and "error" in answer and "id" in message and answer.get("id") == message["id"]:
                self._dispatch(answer)  # an error answer to this request, such as -32022, keeps its code
                return None
            raise McpError(f"MCP server {self.name} answered HTTP {error.code}" + (f": {text}" if text else "")) \
                from None
        except (urllib.error.URLError, OSError, http.client.HTTPException, APIError) as error:
            raise McpError(f"cannot reach MCP server {self.name}: {getattr(error, 'reason', error)}") from error
        key = stream if stream is not None else (
            message["id"] if self.modern and message is not None and "id" in message else None)
        if key is not None:
            with self._lock:
                abandoned = self._closing.is_set() or stream is None and key not in self._pending
                if not abandoned:
                    self._streams[key] = response
            if abandoned:
                response.close()
                return None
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
        except (OSError, http.client.HTTPException, ValueError, RecursionError) as error:
            raise McpError(f"MCP server {self.name} sent an unreadable answer: {error}") from error
        finally:
            if key is not None:
                with self._lock:
                    self._streams.pop(key, None)
        return None

    def _metadata_headers(self, message: dict) -> dict:
        """The headers a 2026-07-28 request repeats from its body: Mcp-Method, Mcp-Name and Mcp-Param-*."""
        headers, params = {"Mcp-Method": message["method"]}, message.get("params") or {}
        named = params.get(NAMED.get(message["method"], ""))
        if isinstance(named, str):
            headers["Mcp-Name"] = _header_value(named)
        if message["method"] == "tools/call":
            for name, path in self._mirrored.get(params.get("name"), {}).items():
                value = params.get("arguments")
                for key in path:
                    value = value.get(key) if isinstance(value, dict) else None
                if value is not None:
                    headers[f"Mcp-Param-{name}"] = _header_value(_header_text(value))
        return headers


def _mirrored(schema) -> dict[str, tuple[str, ...]]:
    """The arguments a tool schema marks with `x-mcp-header`, as header name -> property path.

    ValueError when a mark breaks the rules of 2026-07-28: it must name a header, be
    unique ignoring case, mark a string, integer or boolean, and sit at the end of a
    chain of `properties` from the root, not under items, anyOf, $ref or the like.
    """
    found: dict[str, tuple[str, ...]] = {}

    def walk(node, path: tuple[str, ...], reachable: bool) -> None:
        if isinstance(node, list):
            for item in node:
                walk(item, path, False)
            return
        if not isinstance(node, dict):
            return
        if "x-mcp-header" in node:
            name = node["x-mcp-header"]
            if not reachable or not path:
                raise ValueError("x-mcp-header outside a chain of properties")
            if not isinstance(name, str) or not HEADER_NAME.fullmatch(name):
                raise ValueError(f"x-mcp-header {name!r} is not a header name")
            if name.lower() in {other.lower() for other in found}:
                raise ValueError(f"x-mcp-header {name!r} is used twice")
            if node.get("type") not in ("string", "integer", "boolean"):
                raise ValueError(f"x-mcp-header {name!r} marks a {node.get('type')!r}, "
                                 "not a string, integer or boolean")
            found[name] = path
        for key, child in node.items():
            if key == "properties" and isinstance(child, dict):
                for prop, schema in child.items():
                    walk(schema, (*path, prop), reachable)
            elif key != "x-mcp-header":
                walk(child, path, False)

    walk(schema if isinstance(schema, dict) else {}, (), True)
    return found


def _header_text(value) -> str:
    if isinstance(value, bool):
        return "true" if value else "false"
    return value if isinstance(value, str) else json.dumps(value)


def _header_value(text: str) -> str:
    """A header value as 2026-07-28 writes it: printable ASCII as it is, anything else as =?base64?...?=."""
    plain = (all(" " <= char <= "~" for char in text) and text == text.strip()
             and not (text.startswith("=?base64?") and text.endswith("?=")))
    return text if plain else f"=?base64?{base64.b64encode(text.encode('utf-8')).decode('ascii')}?="


def _requested_version(message: dict | None) -> str | None:
    """The protocol version a request names in its `_meta`, before any is negotiated."""
    meta = ((message or {}).get("params") or {}).get("_meta") or {}
    return meta.get(META + "protocolVersion") if isinstance(meta, dict) else None


def _json_or_none(body: bytes):
    try:
        return json.loads(body)
    except (ValueError, RecursionError):  # RecursionError: nested too deep to decode
        return None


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
