"""OAuth for HTTP MCP servers: the person signs in in the browser, and the client keeps the token.

When a server answers 401, `OAuth.authorize()` follows MCP's authorization spec:

    1. the server's protected resource metadata (RFC 9728) names its authorization server
    2. the authorization server's metadata (RFC 8414, or OpenID Connect discovery)
    3. a client id: the one configured, else one registered dynamically (RFC 7591)
    4. the authorization code flow with PKCE (S256) in the browser, back to a local
       address (RFC 8252), with `resource` (RFC 8707) naming the server
    5. the token, refreshed when it expires, kept in a file only this user can read

A 403 with `insufficient_scope` asks again for the scopes it names, with those
already granted. See docs/phase5-mcp.md.
"""

import base64
from dataclasses import dataclass
import hashlib
import http.client
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import re
import secrets
import sys
import tempfile
import threading
import time
from typing import Callable
import urllib.error
import urllib.parse
import urllib.request
import webbrowser

from agent.errors import APIError, Cancelled
from agent.http import opener
from agent.mcp.server import CLIENT_INFO, POLL, McpError
from agent.tools.registry import cancel_requested

DEFAULT_STORE = Path.home() / ".agent-infra-cookbook" / "mcp-oauth.json"
SIGN_IN_WAIT = 300  # seconds the person has to sign in
REQUEST_WAIT = 30  # seconds for one request to a metadata, registration or token endpoint
EXPIRY_MARGIN = 60  # seconds before its expiry a token counts as expired
CHALLENGE = re.compile(r'(\w+)="([^"]*)"|(\w+)=([^\s,]+)')  # the parameters of a WWW-Authenticate header
LOCAL_HOSTS = ("127.0.0.1", "localhost", "::1")
CALLBACK_READ = 10  # seconds the callback server waits for a connection's request, so none can hold it
_STORE_LOCK = threading.Lock()  # the token file is shared by every server of this process


class _Refused(McpError):
    """An OAuth endpoint answered with an HTTP error, as opposed to being out of reach."""


@dataclass
class Challenge:
    """What a 401 or 403 said: where the resource metadata is, the scope it needs, and the error."""

    resource_metadata: str | None = None
    scope: str | None = None
    error: str | None = None

    @classmethod
    def parse(cls, header: str | None) -> "Challenge":
        """The Bearer parameters of a WWW-Authenticate header, such as
        `Bearer resource_metadata="https://h/.well-known/oauth-protected-resource", scope="files:read"`."""
        params = {match[1] or match[3]: match[2] if match[1] else match[4]
                  for match in CHALLENGE.finditer(header or "")}
        return cls(params.get("resource_metadata"), params.get("scope"), params.get("error"))


class OAuth:
    """Sign in to one HTTP MCP server at `resource`, and keep its token in `store`.

    `client_id` is a client registered with the server's authorization server;
    without one the client registers itself, if the server allows. `callback_port`
    fixes the local port the browser returns to, as a pre-registered client usually
    needs; 0 takes a free one. `scopes` are asked for when the server names none.
    `open_browser(url)` shows the sign-in page, and `notify(text)` tells the person
    what is happening; by default the system browser and standard error.
    """

    def __init__(self, resource: str, *, client_id: str | None = None, callback_port: int = 0,
                 scopes: list[str] = (), store: str | Path | None = DEFAULT_STORE,
                 open_browser: Callable[[str], object] = webbrowser.open,
                 notify: Callable[[str], None] = lambda text: print(text, file=sys.stderr, flush=True)):
        if client_id is not None and (not isinstance(client_id, str) or not client_id):
            raise ValueError("oauth client_id must be a nonempty string")
        if type(callback_port) is not int or not 0 <= callback_port <= 65535:
            raise ValueError("oauth callback_port must be a port number, or 0 for any free one")
        if not isinstance(scopes, (list, tuple)) or not all(isinstance(scope, str) and scope for scope in scopes):
            raise ValueError("oauth scopes must list scope names")
        self.resource = _canonical(resource)
        self.local = urllib.parse.urlsplit(self.resource).hostname in LOCAL_HOSTS  # may name http://127.0.0.1
        self.client_id, self.callback_port, self.scopes = client_id, callback_port, list(scopes)
        self.store = Path(store) if store is not None else None
        self.open_browser, self.notify = open_browser, notify
        self._lock = threading.Lock()  # one sign-in at a time, however many threads need it
        saved = self._load().get(self.resource, {})
        self.token: dict | None = saved.get("token")  # access_token, refresh_token, expires_at, scope
        self._client: dict | None = saved.get("client")  # a registered client: client_id, issuer
        self._issuer: str | None = saved.get("issuer")
        self._token_endpoint: str | None = saved.get("token_endpoint")

    def authorization(self) -> str | None:
        """The Authorization header to send, once there is a token."""
        return f"Bearer {self.token['access_token']}" if self.token else None

    def refresh(self) -> bool:
        """Get a new access token with the refresh token, without the person.

        False when there is none or the authorization server refuses it, so the person must sign in;
        McpError when the server cannot be reached, which signing in would not help.
        """
        with self._lock:
            client_id = self.client_id or (self._client or {}).get("client_id")
            if not self.token or not self.token.get("refresh_token") or not self._token_endpoint or not client_id:
                return False
            try:
                self._take(_post_form(self._token_endpoint, {
                    "grant_type": "refresh_token", "refresh_token": self.token["refresh_token"],
                    "client_id": client_id, "resource": self.resource}, self.local),
                    self.token.get("scope"), keep_refresh=True)
            except _Refused:
                return False
            return True

    def expired(self) -> bool:
        return bool(self.token) and self.token.get("expires_at", float("inf")) <= time.time() + EXPIRY_MARGIN

    def authorize(self, challenge: Challenge, *, seen: str | None = None) -> None:
        """Sign in for what `challenge` asks: discover the servers, register if needed, ask in the browser.

        `seen` is a digest of the Authorization header the server refused (see `digest()`); when another
        thread has signed in since, for the scope asked, its token is used instead of asking again. Raises
        McpError when any step fails, and Cancelled when the run that needs it is cancelled.
        """
        with self._lock:
            if digest(self.authorization()) != seen and (challenge.error != "insufficient_scope" or set(
                    (challenge.scope or "").split()) <= set(((self.token or {}).get("scope") or "").split())):
                return  # another thread signed in while this one waited
            resource_metadata = self._resource_metadata(challenge)
            issuer = resource_metadata["authorization_servers"][0]
            metadata = _authorization_server(issuer, self.local)
            if issuer != self._issuer:  # another authorization server: nothing of the old one may reach it
                self._client, self._issuer, self.token, self._token_endpoint = None, issuer, None, None
            scope = _scope(challenge, resource_metadata, self.scopes, self.token)
            state = secrets.token_urlsafe(16)
            with _Callback(self.callback_port, state) as callback:
                client_id = self._client_id(metadata, callback.redirect_uri)
                verifier = secrets.token_urlsafe(48)
                query = {"response_type": "code", "client_id": client_id, "redirect_uri": callback.redirect_uri,
                         "code_challenge": _s256(verifier), "code_challenge_method": "S256", "state": state,
                         "resource": self.resource, **({"scope": scope} if scope else {})}
                url = metadata["authorization_endpoint"] + ("&" if "?" in metadata["authorization_endpoint"]
                                                            else "?") + urllib.parse.urlencode(query)
                self.notify(f"Sign in to the MCP server at {self.resource} in your browser; if it did not open, "
                            f"open this address:\n{url}")
                self.open_browser(url)
                answer = callback.wait(SIGN_IN_WAIT)
            _check_answer(answer, state, metadata)
            self._token_endpoint = metadata["token_endpoint"]
            self._take(_post_form(self._token_endpoint, {
                "grant_type": "authorization_code", "code": answer["code"], "redirect_uri": callback.redirect_uri,
                "client_id": client_id, "code_verifier": verifier, "resource": self.resource}, self.local), scope)

    # ---- the steps ----

    def _resource_metadata(self, challenge: Challenge) -> dict:
        """The protected resource metadata: where the challenge says, else at the well-known addresses."""
        parts = urllib.parse.urlsplit(self.resource)
        origin = f"{parts.scheme}://{parts.netloc}"
        candidates = ([challenge.resource_metadata] if challenge.resource_metadata else
                      [f"{origin}/.well-known/oauth-protected-resource{parts.path}".rstrip("/"),
                       f"{origin}/.well-known/oauth-protected-resource"])
        for url in dict.fromkeys(candidates):
            metadata = _get_json(url, self.local, missing_ok=url != challenge.resource_metadata)
            if metadata is None:
                continue
            servers = metadata.get("authorization_servers")
            if not isinstance(servers, list) or not servers or not all(isinstance(s, str) for s in servers):
                raise McpError(f"the resource metadata at {url} names no authorization server")
            if _canonical(metadata.get("resource") or "") != self.resource:
                raise McpError(f"the resource metadata at {url} is for {metadata.get('resource')!r}, "
                               f"not {self.resource}")
            _require_secure(servers[0], self.local)
            return metadata
        raise McpError(f"the MCP server at {self.resource} published no resource metadata")

    def _client_id(self, metadata: dict, redirect_uri: str) -> str:
        """The configured client id, else the one registered for this redirect address, else a new one."""
        if self.client_id is not None:
            return self.client_id
        if self._client and self._client.get("redirect_uri") == redirect_uri:
            return self._client["client_id"]
        if not metadata.get("registration_endpoint"):
            raise McpError(f"the authorization server of {self.resource} does not let clients register; "
                           "register one there and set its client_id under \"oauth\"")
        registered = _post_json(metadata["registration_endpoint"], self.local, {
            "client_name": CLIENT_INFO["name"], "redirect_uris": [redirect_uri], "application_type": "native",
            "grant_types": ["authorization_code", "refresh_token"], "response_types": ["code"],
            "token_endpoint_auth_method": "none"})
        if not isinstance(registered.get("client_id"), str):
            raise McpError("the authorization server registered no client_id")
        self._client = {"client_id": registered["client_id"], "redirect_uri": redirect_uri}
        return registered["client_id"]

    def _take(self, answer: dict, scope: str | None, *, keep_refresh: bool = False) -> None:
        """Keep a token response, and save it; a refresh that brings no new refresh token keeps the old one."""
        if not isinstance(answer.get("access_token"), str) or str(answer.get("token_type", "")).lower() != "bearer":
            raise McpError("the authorization server sent no bearer access token")
        token = {"access_token": answer["access_token"], "scope": answer.get("scope") or scope}
        refresh = answer.get("refresh_token") or (keep_refresh and (self.token or {}).get("refresh_token"))
        if refresh:
            token["refresh_token"] = refresh
        if type(answer.get("expires_in")) in (int, float):
            token["expires_at"] = time.time() + answer["expires_in"]
        self.token = token
        self._save()

    # ---- the token file ----

    def _load(self) -> dict:
        if self.store is None or not self.store.exists():
            return {}
        try:
            data = json.loads(self.store.read_text(encoding="utf-8"))
            return data if isinstance(data, dict) else {}
        except (OSError, ValueError):
            return {}  # an unreadable file means signing in again

    def _save(self) -> None:
        """Write this server's entry into the file, which other servers share; a failure is reported and
        leaves the token in use, so only the next start signs in again."""
        if self.store is None:
            return
        temporary = None
        with _STORE_LOCK:
            try:
                data = self._load()
                data[self.resource] = {"token": self.token, "client": self._client, "issuer": self._issuer,
                                       "token_endpoint": self._token_endpoint}
                self.store.parent.mkdir(parents=True, exist_ok=True)
                # A new file of its own, only this user can read (mkstemp creates it 0600), renamed into place.
                descriptor, temporary = tempfile.mkstemp(dir=self.store.parent, prefix=self.store.name + ".")
                with os.fdopen(descriptor, "w", encoding="utf-8") as file:
                    json.dump(data, file, indent=1)
                os.replace(temporary, self.store)
            except OSError as error:
                if temporary is not None and os.path.exists(temporary):
                    os.unlink(temporary)
                self.notify(f"Could not save the sign-in to {self.store}: {error}")


class _Callback:
    """An HTTP server on a local address, where the browser brings back the code with our `state`.

    A request with another state, which any page could send, is answered and ignored. Each connection
    is served in a thread of its own and must send its request within CALLBACK_READ seconds, so an idle
    one, such as a browser's preconnect, holds up neither the answer nor the shutdown.
    """

    def __init__(self, port: int, state: str):
        self.answer: dict | None = None
        self.arrived = threading.Event()
        callback = self

        class Handler(BaseHTTPRequestHandler):
            timeout = CALLBACK_READ

            def do_GET(self):
                parts = urllib.parse.urlsplit(self.path)
                answer = dict(urllib.parse.parse_qsl(parts.query))
                if parts.path != "/callback" or answer.get("state") != state or callback.arrived.is_set():
                    return self._reply(404, b"Not the sign-in this client is waiting for.\n")
                callback.answer = answer
                callback.arrived.set()
                self._reply(200, b"Signed in. You can close this window and return to the terminal.\n")

            def _reply(self, status: int, body: bytes) -> None:
                self.send_response(status)
                self.send_header("Content-Type", "text/plain; charset=utf-8")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *args):
                pass

        try:
            self.server = ThreadingHTTPServer(("127.0.0.1", port), Handler)
            self.server.daemon_threads = True
        except OSError as error:
            raise McpError(f"cannot listen on 127.0.0.1:{port} for the sign-in: {error}") from error
        self.redirect_uri = f"http://127.0.0.1:{self.server.server_port}/callback"

    def __enter__(self) -> "_Callback":
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.05}, daemon=True).start()
        return self

    def wait(self, timeout: float) -> dict:
        """The answer, within `timeout`; Cancelled as soon as the run that needs the sign-in is cancelled."""
        deadline = time.monotonic() + timeout
        while not self.arrived.wait(POLL):
            if cancel_requested():
                raise Cancelled("the run was cancelled while it waited for the sign-in")
            if time.monotonic() >= deadline:
                raise McpError(f"no sign-in arrived within {timeout:g} s")
        return self.answer

    def __exit__(self, *exc) -> None:
        self.server.shutdown()
        self.server.server_close()


def _authorization_server(issuer: str, local: bool) -> dict:
    """The authorization server's metadata, at the RFC 8414 or OpenID Connect addresses for its issuer."""
    parts = urllib.parse.urlsplit(issuer)
    origin, path = f"{parts.scheme}://{parts.netloc}", parts.path.rstrip("/")
    if path:  # an issuer such as https://auth.example.com/tenant1
        candidates = [f"{origin}/.well-known/oauth-authorization-server{path}",
                      f"{origin}/.well-known/openid-configuration{path}",
                      f"{origin}{path}/.well-known/openid-configuration"]
    else:
        candidates = [f"{origin}/.well-known/oauth-authorization-server", f"{origin}/.well-known/openid-configuration"]
    for url in candidates:
        metadata = _get_json(url, local, missing_ok=True)
        if metadata is None:
            continue
        if metadata.get("issuer") != issuer:  # a document for another issuer must not be used
            raise McpError(f"the metadata at {url} is for issuer {metadata.get('issuer')!r}, not {issuer}")
        if "S256" not in (metadata.get("code_challenge_methods_supported") or []):
            raise McpError(f"the authorization server {issuer} does not say it supports PKCE with S256")
        for field in ("authorization_endpoint", "token_endpoint"):
            if not isinstance(metadata.get(field), str):
                raise McpError(f"the authorization server {issuer} names no {field}")
            _require_secure(metadata[field], local)
        if metadata.get("registration_endpoint") is not None:
            _require_secure(str(metadata["registration_endpoint"]), local)
        return metadata
    raise McpError(f"the authorization server {issuer} published no metadata")


def _scope(challenge: Challenge, resource_metadata: dict, configured: list[str], token: dict | None) -> str | None:
    """The scope to ask for: the challenge's, else the configured, else all the resource lists; for a 403,
    together with those already granted."""
    wanted = (challenge.scope.split() if challenge.scope else configured
              or [s for s in resource_metadata.get("scopes_supported") or [] if isinstance(s, str)])
    if challenge.error == "insufficient_scope" and token and token.get("scope"):
        wanted = [*token["scope"].split(), *wanted]
    return " ".join(dict.fromkeys(wanted)) or None


def digest(authorization: str | None) -> str | None:
    """A digest of an Authorization header, to tell tokens apart without keeping one on an exception."""
    return hashlib.sha256(authorization.encode()).hexdigest() if authorization else None


def _check_answer(answer: dict, state: str, metadata: dict) -> None:
    """The browser's answer carries our state, checked by the callback, and the issuer when the server says
    it sends one (RFC 9207)."""
    if answer.get("state") != state:
        raise McpError("the sign-in answer did not carry the state it was sent with; it was not used")
    if "error" in answer:
        raise McpError(f"the sign-in failed: {answer['error']}" + (f": {answer['error_description']}"
                                                                  if answer.get("error_description") else ""))
    if answer.get("iss", metadata["issuer"]) != metadata["issuer"] or (
            metadata.get("authorization_response_iss_parameter_supported") and "iss" not in answer):
        raise McpError("the sign-in answer came from another issuer; it was not used")
    if not answer.get("code"):
        raise McpError("the sign-in answer carried no code")


def _get_json(url: str, local: bool, *, missing_ok: bool) -> dict | None:
    request = urllib.request.Request(url, headers={"Accept": "application/json"})
    return _send(request, local, missing_ok=missing_ok)


def _post_form(url: str, fields: dict, local: bool) -> dict:
    body = urllib.parse.urlencode(fields).encode()
    request = urllib.request.Request(url, data=body, method="POST", headers={
        "Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"})
    return _send(request, local, missing_ok=False)


def _post_json(url: str, local: bool, body: dict) -> dict:
    request = urllib.request.Request(url, data=json.dumps(body).encode(), method="POST", headers={
        "Content-Type": "application/json", "Accept": "application/json"})
    return _send(request, local, missing_ok=False)


def _send(request: urllib.request.Request, local: bool, *, missing_ok: bool) -> dict | None:
    """A JSON object from an endpoint; None for a 404 when `missing_ok`, _Refused for another HTTP error,
    McpError when it cannot be reached or sends no JSON object."""
    _require_secure(request.full_url, local)
    try:
        with opener.open(request, timeout=REQUEST_WAIT) as response:
            data = json.loads(response.read())
    except urllib.error.HTTPError as error:
        if missing_ok and error.code == 404:
            return None
        detail = ""
        try:
            detail = json.loads(error.read(4096)).get("error_description") or ""
        except (OSError, http.client.HTTPException, ValueError, RecursionError, AttributeError):
            pass
        raise _Refused(f"{request.full_url} answered HTTP {error.code}" + (f": {detail}" if detail else "")) \
            from None
    except (urllib.error.URLError, OSError, http.client.HTTPException, APIError) as error:
        raise McpError(f"cannot reach {request.full_url}: {getattr(error, 'reason', error)}") from None
    except (ValueError, RecursionError) as error:  # RecursionError: nested too deep to decode
        raise McpError(f"{request.full_url} sent no JSON: {error}") from None
    if not isinstance(data, dict):
        raise McpError(f"{request.full_url} sent no JSON object")
    return data


def _require_secure(url: str, local: bool) -> None:
    """An address a server named for OAuth: HTTPS, and on this machine only for a server on this machine,
    which may also use plain HTTP there. A remote server cannot make the client reach local services."""
    parts = urllib.parse.urlsplit(url)
    on_this_machine = parts.hostname in LOCAL_HOSTS
    if on_this_machine and not local:
        raise McpError(f"{url} is on this machine, but the MCP server is not; it was not used")
    if parts.scheme != "https" and not (parts.scheme == "http" and on_this_machine):
        raise McpError(f"{url} is not an https address; OAuth needs HTTPS outside this machine")


def _canonical(url: str) -> str:
    """The URL that names a server as a resource: lowercase scheme and host, no fragment, no trailing slash."""
    parts = urllib.parse.urlsplit(url)
    return urllib.parse.urlunsplit((parts.scheme.lower(), parts.netloc.lower(), parts.path.rstrip("/"),
                                    parts.query, ""))


def _s256(verifier: str) -> str:
    return base64.urlsafe_b64encode(hashlib.sha256(verifier.encode("ascii")).digest()).rstrip(b"=").decode("ascii")
