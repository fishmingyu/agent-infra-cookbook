"""An MCP server reached over Streamable HTTP: each message is a POST, answered as JSON or an SSE stream."""

import json
import os
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from agent.http import opener  # follows no redirects, so a token is never sent to another host
from agent.tools.mcp.server import CALL_TIMEOUT, CLOSE_WAIT, POLL, McpError, McpServer, Pending

HTTP_ERROR_KEPT = 500  # characters of an HTTP error body kept for error messages
QUOTED_ERROR_TYPES = ("application/json", "text/plain")  # an HTML error page is not quoted


class SessionExpired(Exception):
    """The server answered 404 to a request carrying a session id: the session ended."""

    def __init__(self, session: str | None = None):
        super().__init__(session)
        self.session = session


class HttpServer(McpServer):
    """A server at `url`. It gets `headers` with every request, and `Authorization: Bearer`
    with the value of the environment variable `bearer_token_env_var`, read when each
    request is sent, so the token need not be written in a file. A session the server
    ends is started again once, as the spec requires. See `McpServer` for the options.
    """

    def __init__(self, name: str, url: str, *, headers: dict | None = None, bearer_token_env_var: str | None = None,
                 **options):
        super().__init__(name, **options)
        parts = urllib.parse.urlsplit(url) if isinstance(url, str) else None
        if parts is None or parts.scheme not in ("http", "https") or not parts.netloc:
            raise ValueError(f"MCP server {name} url must be an http or https URL: {url!r}")
        if headers is not None and not all(isinstance(k, str) and isinstance(v, str) for k, v in headers.items()):
            raise ValueError(f"MCP server {name} headers must map strings to strings")
        if bearer_token_env_var is not None and (not isinstance(bearer_token_env_var, str)
                                                 or not bearer_token_env_var):
            raise ValueError(f"MCP server {name} bearer_token_env_var must name a variable")
        self.url, self.headers, self.bearer_token_env_var = url, dict(headers or {}), bearer_token_env_var
        self._session_id: str | None = None  # MCP-Session-Id, once the server assigns one
        self._connected = False  # between start() and close()
        self._renewing = threading.Lock()  # one new session at a time after one expires

    def close(self) -> None:
        """End the session with DELETE, which a server may refuse with 405."""
        if self._connected and self._session_id is not None:
            try:
                self._exchange("DELETE", None, timeout=CLOSE_WAIT)
            except (McpError, SessionExpired):
                pass  # the session is gone either way
        self._connected = False
        self._fail_pending(f"MCP server {self.name} was closed")

    def _open(self) -> None:
        self._connected = True

    def _running(self) -> bool:
        return self._connected

    def _request(self, method: str, params: dict, *, timeout: float, renew: bool = True) -> dict:
        deadline = time.monotonic() + timeout
        try:
            return super()._request(method, params, timeout=timeout)
        except SessionExpired as expired:
            if not renew or method == "initialize":
                raise McpError(f"MCP server {self.name} ended its session") from None
            with self._renewing:
                if self._session_id == expired.session:
                    self._session_id = None
                    self._initialize(max(deadline - time.monotonic(), POLL))
            return self._request(method, params, timeout=max(deadline - time.monotonic(), POLL), renew=False)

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
            pending.fail(McpError(str(error)))

    def _exchange(self, verb: str, message: dict | None, *, timeout: float,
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
            response = opener.open(request, timeout=timeout)
        except urllib.error.HTTPError as error:
            with error:
                kind = error.headers.get_content_type() if error.headers is not None else ""
                try:
                    text = (error.read(HTTP_ERROR_KEPT).decode("utf-8", errors="replace").strip()
                            if kind in QUOTED_ERROR_TYPES else "")
                except OSError:
                    text = ""
            if error.code == 404 and "MCP-Session-Id" in headers:
                raise SessionExpired() from None
            if verb == "DELETE" and error.code == 405:
                return None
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
