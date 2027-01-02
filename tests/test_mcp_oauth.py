"""OAuth for HTTP MCP servers, against a local authorization server and a server that wants its tokens."""

import base64
import hashlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
import socket
import stat
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

import pytest

from agent.mcp import HttpServer, McpError, McpServers, OAuth


class Fake:
    """An MCP server that wants a bearer token, and its authorization server, on one local port.

    The MCP server answers 401 without a valid token, and 403 insufficient_scope to the tool
    `admin` without the admin scope. The authorization server registers clients, checks PKCE,
    `resource` and the redirect address, and issues tokens that expire when `revoke()` says so.
    """

    def __init__(self, *, registration=True, s256=True, resource=None, issuer_suffix="", iss=None, expires_in=3600,
                 sessions=False):
        self.tokens, self.codes, self.refreshes, self.registered, self.authorized = {}, {}, {}, [], []
        self.issued, self.iss, self.expires_in, self.refused = 0, iss, expires_in, 0
        self.registration, self.s256, self.issuer_suffix = registration, s256, issuer_suffix
        self.sessions, self.session, self.initializations = sessions, None, 0
        fake = self

        class Handler(BaseHTTPRequestHandler):
            protocol_version = "HTTP/1.1"

            def log_message(self, *args):
                pass

            def do_GET(self):
                parts = urllib.parse.urlsplit(self.path)
                query = dict(urllib.parse.parse_qsl(parts.query))
                if parts.path == "/.well-known/oauth-protected-resource/mcp":
                    return self._json(200, {"resource": resource or fake.url, "authorization_servers": [fake.issuer],
                                            "scopes_supported": ["read"]})
                if parts.path == "/.well-known/oauth-authorization-server":
                    metadata = {"issuer": fake.issuer + fake.issuer_suffix,
                                "authorization_endpoint": fake.origin + "/authorize",
                                "token_endpoint": fake.origin + "/token", "response_types_supported": ["code"],
                                "code_challenge_methods_supported": ["S256"] if fake.s256 else ["plain"],
                                "authorization_response_iss_parameter_supported": True}
                    if fake.registration:
                        metadata["registration_endpoint"] = fake.origin + "/register"
                    return self._json(200, metadata)
                if parts.path == "/authorize":  # the person signs in at once and is sent back
                    fake.authorized.append(query)
                    code = f"code-{len(fake.authorized)}"
                    fake.codes[code] = query
                    back = {"code": code, "state": query["state"], "iss": fake.iss or fake.issuer}
                    self.send_response(302)
                    self.send_header("Location", query["redirect_uri"] + "?" + urllib.parse.urlencode(back))
                    self.send_header("Content-Length", "0")
                    self.end_headers()
                    return
                self._json(404, {})

            def do_POST(self):
                body = self.rfile.read(int(self.headers.get("Content-Length") or 0))
                if self.path == "/register":
                    client = json.loads(body)
                    fake.registered.append(client)
                    return self._json(201, {"client_id": f"client-{len(fake.registered)}", **client})
                if self.path == "/token":
                    return fake.token(self, dict(urllib.parse.parse_qsl(body.decode())))
                fake.mcp(self, json.loads(body))

            def _json(self, status, body, headers=()):
                payload = json.dumps(body).encode()
                self.send_response(status)
                for name, value in headers:
                    self.send_header(name, value)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(payload)))
                self.end_headers()
                self.wfile.write(payload)

        self.server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.origin = f"http://127.0.0.1:{self.server.server_port}"
        self.url, self.issuer = self.origin + "/mcp", self.origin
        threading.Thread(target=self.server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True).start()

    def token(self, handler, form):
        if form["grant_type"] == "authorization_code":
            asked = self.codes.pop(form["code"], None)
            verifier = base64.urlsafe_b64encode(hashlib.sha256(form["code_verifier"].encode()).digest()).rstrip(b"=")
            if (asked is None or verifier.decode() != asked["code_challenge"] or form["resource"] != self.url
                    or form["redirect_uri"] != asked["redirect_uri"] or form["client_id"] != asked["client_id"]):
                return handler._json(400, {"error": "invalid_grant"})
            scope = asked.get("scope", "")
        elif form["grant_type"] == "refresh_token" and form["refresh_token"] in self.refreshes:
            scope = self.refreshes.pop(form["refresh_token"])
        else:
            return handler._json(400, {"error": "invalid_grant", "error_description": "unknown refresh token"})
        self.issued += 1
        n = self.issued
        self.tokens[f"access-{n}"], self.refreshes[f"refresh-{n}"] = scope, scope
        handler._json(200, {"access_token": f"access-{n}", "token_type": "Bearer", "expires_in": self.expires_in,
                            "refresh_token": f"refresh-{n}", "scope": scope})

    def revoke(self, refresh=False):
        """Every access token stops working, as when they expire; with `refresh`, the refresh tokens too."""
        self.tokens.clear()
        if refresh:
            self.refreshes.clear()

    def mcp(self, handler, message):
        token = (handler.headers.get("Authorization") or "").removeprefix("Bearer ")
        challenge = f'Bearer resource_metadata="{self.origin}/.well-known/oauth-protected-resource/mcp"'
        if token not in self.tokens:
            self.refused += 1
            return handler._json(401, {"error": "invalid_token"}, [("WWW-Authenticate", challenge)])
        if (self.sessions and message.get("method") not in ("server/discover", "initialize")
                and handler.headers.get("MCP-Session-Id") != self.session):
            return handler._json(404, {"error": "session_expired"})
        if "id" not in message:
            handler.send_response(202)
            handler.send_header("Content-Length", "0")
            handler.end_headers()
            return
        method, params = message["method"], message.get("params") or {}
        if method == "server/discover":  # an older server: refuse it as the TypeScript SDK does
            return handler._json(400, {"jsonrpc": "2.0", "id": None, "error": {"code": -32000, "message": "no"}})
        if method == "initialize":
            self.initializations += 1
            if self.sessions:
                self.session = f"session-{self.initializations}"
            result = {"protocolVersion": "2025-11-25", "capabilities": {"tools": {}}, "serverInfo": {"name": "p"}}
        elif method == "tools/list":
            result = {"tools": [{"name": "whoami", "inputSchema": {"type": "object"}},
                                {"name": "admin", "inputSchema": {"type": "object"}}]}
        elif params.get("name") == "admin" and "admin" not in self.tokens[token].split():
            return handler._json(403, {"error": "insufficient_scope"}, [(
                "WWW-Authenticate", f'Bearer error="insufficient_scope", scope="admin", {challenge[7:]}')])
        else:
            result = {"content": [{"type": "text", "text": f"{params.get('name')} as {token}"}]}
        headers = [("MCP-Session-Id", self.session)] if self.sessions and method == "initialize" else []
        handler._json(200, {"jsonrpc": "2.0", "id": message["id"], "result": result}, headers)

    def close(self):
        self.server.shutdown()
        self.server.server_close()


def browser(opened, wait=0.0):
    """The person: open the sign-in page, which sends the browser back to the local address."""
    def open_url(url):
        opened.append(url)
        time.sleep(wait)
        class Stay(urllib.request.HTTPRedirectHandler):
            def redirect_request(self, *args):
                return None
        try:
            urllib.request.build_opener(Stay).open(url)
        except urllib.error.HTTPError as redirect:
            urllib.request.urlopen(redirect.headers["Location"]).read()
    return open_url


@pytest.fixture
def fake():
    servers = []
    def start(**options):
        server = Fake(**options)
        servers.append(server)
        return server
    yield start
    for server in servers:
        server.close()


def connect(fake, tmp_path, opened, wait=0.0, startup_timeout=30, **oauth):
    store = tmp_path / "tokens.json"
    auth = OAuth(fake.url, store=store, open_browser=browser(opened, wait), notify=lambda text: None, **oauth)
    server = HttpServer("protected", fake.url, oauth=auth, startup_timeout=startup_timeout)
    server.start()
    return server


def test_a_401_signs_the_person_in_and_the_token_is_kept(fake, tmp_path):
    fake, opened = fake(), []
    server = connect(fake, tmp_path, opened)
    assert server.call("whoami", {}) == "whoami as access-1"
    [asked] = fake.authorized
    assert asked["code_challenge_method"] == "S256" and asked["resource"] == fake.url and asked["scope"] == "read"
    assert asked["redirect_uri"].startswith("http://127.0.0.1:") and asked["client_id"] == "client-1"
    assert fake.registered[0]["application_type"] == "native"
    assert fake.registered[0]["token_endpoint_auth_method"] == "none"
    store = tmp_path / "tokens.json"
    assert stat.S_IMODE(store.stat().st_mode) == 0o600
    server.close()
    again = connect(fake, tmp_path, opened)  # a new process: the kept token, no browser
    assert again.call("whoami", {}) == "whoami as access-1" and len(opened) == 1
    again.close()


def test_an_expired_token_is_refreshed_without_the_person(fake, tmp_path):
    fake, opened = fake(), []
    server = connect(fake, tmp_path, opened)
    fake.revoke()
    assert server.call("whoami", {}) == "whoami as access-2" and len(opened) == 1
    server.close()


def test_signing_in_does_not_spend_the_session_recovery_retry(fake, tmp_path):
    fake, opened = fake(sessions=True), []
    server = connect(fake, tmp_path, opened)
    fake.revoke(refresh=True)
    fake.session = "expired"
    try:
        assert server.call("whoami", {}) == "whoami as access-2"
        assert len(opened) == 2 and fake.initializations == 2
    finally:
        server.close()


def test_a_403_for_more_scope_signs_in_again_for_all_of_it(fake, tmp_path):
    fake, opened = fake(), []
    server = connect(fake, tmp_path, opened)
    assert server.call("admin", {}) == "admin as access-2"
    assert [asked["scope"] for asked in fake.authorized] == ["read", "read admin"]
    server.close()


def test_a_configured_client_id_is_used_without_registering(fake, tmp_path):
    fake, opened = fake(registration=False), []
    server = connect(fake, tmp_path, opened, client_id="mine", scopes=["read", "write"])
    assert server.call("whoami", {}) == "whoami as access-1"
    assert fake.registered == [] and fake.authorized[0]["client_id"] == "mine"
    server.close()


@pytest.mark.parametrize("options, error", [
    ({"registration": False}, "does not let clients register; register one there and set its client_id"),
    ({"s256": False}, "does not say it supports PKCE with S256"),
    ({"resource": "http://127.0.0.1:1/other"}, "is for 'http://127.0.0.1:1/other'"),
    ({"issuer_suffix": "/elsewhere"}, "is for issuer"),
])
def test_what_does_not_meet_the_spec_stops_the_sign_in(fake, tmp_path, options, error):
    with pytest.raises(McpError, match=error):
        connect(fake(**options), tmp_path, [])


CUT = "Transfer-Encoding: chunked\r\n\r\n40\r\n: of 64 bytes, a few"


@pytest.mark.parametrize("answer, error", [
    ("HTTP/1.1 200 OK\r\n" + CUT, "cannot reach .*/token"),
    ("HTTP/1.1 500 X\r\n" + CUT, "/token answered HTTP 500$"),
    ("HTTP/1.1 200 OK\r\n\r\n" + "[" * 200_000, "/token sent no JSON"),
    ("HTTP/1.1 500 X\r\n\r\n" + "[" * 4096, "/token answered HTTP 500$"),
], ids=["cut off", "error cut off", "nested too deep", "error nested too deep"])
def test_a_sign_in_answer_that_cannot_be_used_fails_as_an_mcp_error(fake, tmp_path, answer, error):
    protected = fake()
    def token(handler, form):
        handler.wfile.write(answer.encode())
        handler.close_connection = True
    protected.token = token
    with pytest.raises(McpError, match=error):
        connect(protected, tmp_path, [])


def test_an_answer_with_another_state_is_ignored_until_the_sign_in_times_out(fake, monkeypatch):
    monkeypatch.setattr("agent.mcp.oauth.SIGN_IN_WAIT", 0.5)
    fake, forged = fake(), []
    def page(url):  # any web page can send the browser to the local address
        query = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
        try:
            urllib.request.urlopen(query["redirect_uri"] + "?code=stolen&state=other")
        except urllib.error.HTTPError as refused:
            forged.append(refused.code)
    server = HttpServer("protected", fake.url, oauth=OAuth(fake.url, store=None, open_browser=page,
                                                             notify=lambda text: None))
    with pytest.raises(McpError, match="no sign-in arrived within 0.5 s"):
        server.start()
    assert forged == [404] and fake.codes == {}


def test_an_answer_from_another_issuer_is_not_used(fake, tmp_path):
    with pytest.raises(McpError, match="came from another issuer"):
        connect(fake(iss="https://evil.example.com"), tmp_path, [])


def test_a_sign_in_may_take_longer_than_the_startup_timeout(fake, tmp_path):
    server = connect(fake(), tmp_path, [], wait=1.5, startup_timeout=1)
    assert server.call("whoami", {}) == "whoami as access-1"
    server.close()


def test_an_idle_connection_to_the_callback_holds_nothing_up(fake, tmp_path):
    fake, idle = fake(), []
    def open_url(url):
        query = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
        port = urllib.parse.urlsplit(query["redirect_uri"]).port
        idle.append(socket.create_connection(("127.0.0.1", port)))  # a preconnect that never sends a request
        browser([])(url)
    auth = OAuth(fake.url, store=None, open_browser=open_url, notify=lambda text: None)
    started = time.monotonic()
    server = HttpServer("protected", fake.url, oauth=auth)
    server.start()
    assert time.monotonic() - started < 5
    idle[0].close()
    server.close()


def test_a_token_about_to_expire_is_refreshed_before_it_is_sent(fake, tmp_path):
    fake, opened = fake(expires_in=30), []  # within a minute of expiry, it counts as expired
    server = connect(fake, tmp_path, opened)
    refused = fake.refused
    assert server.call("whoami", {}).startswith("whoami as access-") and fake.refused == refused
    assert fake.issued >= 2 and len(opened) == 1
    server.close()


def test_threads_refused_together_sign_in_once(fake, tmp_path):
    fake, opened = fake(), []
    server = connect(fake, tmp_path, opened)
    fake.revoke(refresh=True)  # nothing left but signing in again
    answers = []
    threads = [threading.Thread(target=lambda: answers.append(server.call("whoami", {}))) for _ in range(3)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join(10)
    assert len(answers) == 3 and len(opened) == 2  # the first sign-in, then one for all three
    server.close()


def test_without_oauth_a_401_is_an_error_as_before(fake):
    fake = fake()
    with pytest.raises(McpError, match="answered HTTP 401"):
        HttpServer("protected", fake.url).start()


def test_oauth_is_read_from_a_file(tmp_path):
    config = tmp_path / "mcp.json"
    config.write_text(json.dumps({"mcpServers": {"docs": {"type": "http", "url": "https://mcp.example.com/mcp",
                                                          "oauth": {"clientId": "c", "callbackPort": 8765}}}}))
    [server] = McpServers.from_file(config).servers
    assert server.oauth.client_id == "c" and server.oauth.callback_port == 8765
    assert server.oauth.resource == "https://mcp.example.com/mcp"
    config.write_text(json.dumps({"mcpServers": {"docs": {"type": "http", "url": "https://mcp.example.com/mcp",
                                                          "oauth": {"secret": "x"}}}}))
    with pytest.raises(Exception, match="oauth has unknown fields: secret"):
        McpServers.from_file(config)
    with pytest.raises(ValueError, match="uses oauth, so its url must be https"):
        HttpServer("docs", "http://mcp.example.com/mcp", oauth=True)


def test_oauth_addresses_need_https_and_a_remote_server_cannot_name_this_machine():
    from agent.mcp.oauth import _require_secure
    with pytest.raises(McpError, match="is not an https address"):
        _require_secure("http://auth.example.com/token", local=False)
    with pytest.raises(McpError, match="is on this machine, but the MCP server is not"):
        _require_secure("https://127.0.0.1:8080/register", local=False)
    _require_secure("https://auth.example.com/token", local=False)
    _require_secure("http://127.0.0.1:8080/token", local=True)
