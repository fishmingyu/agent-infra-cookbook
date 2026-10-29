"""The domain proxy: sandboxed commands reach only allowed hosts, through the web tools' address checks."""

import base64
import contextvars
import socket
import threading

import pytest

from agent.tools.shell.proxy import DomainProxy, domain_allowed, normalize_domain, proxy_env


@pytest.mark.parametrize("pattern, expected", [
    ("Example.COM", "example.com"), ("pypi.org.", "pypi.org"), ("*.github.com", "*.github.com"),
    (" files.pythonhosted.org ", "files.pythonhosted.org"), ("127.0.0.1", "127.0.0.1")])
def test_domains_are_normalized(pattern, expected):
    assert normalize_domain(pattern) == expected


@pytest.mark.parametrize("pattern", [
    "", "*", "*.", "https://example.com", "example.com:443", "example.com/path", "a.*.com", "ex ample.com", 3])
def test_anything_but_a_host_name_is_refused(pattern):
    with pytest.raises(ValueError):
        normalize_domain(pattern)


@pytest.mark.parametrize("host, allowed", [
    ("example.com", True), ("EXAMPLE.com.", True), ("www.example.com", False),
    ("api.github.com", True), ("a.b.github.com", True), ("github.com", False), ("evilgithub.com", False)])
def test_a_wildcard_matches_subdomains_only(host, allowed):
    assert domain_allowed(host, ("example.com", "*.github.com")) is allowed


def test_both_spellings_point_at_the_proxy():
    env = proxy_env("http://127.0.0.1:3128")
    assert env["http_proxy"] == env["HTTPS_PROXY"] == env["all_proxy"] == "http://127.0.0.1:3128"
    assert "127.0.0.1" in env["no_proxy"].split(",")


def ask(address, request: bytes, family=socket.AF_INET) -> bytes:
    with socket.socket(family, socket.SOCK_STREAM) as sock:
        sock.settimeout(5)
        sock.connect(address)
        sock.sendall(request)
        response = b""
        while chunk := sock.recv(65536):
            response += chunk
        return response


@pytest.fixture
def proxy():
    proxies = []

    def start(*domains, outside_private=False):
        # The web fixture allows private addresses; a fresh context does not.
        made = contextvars.Context().run(DomainProxy, domains) if outside_private else DomainProxy(domains)
        proxies.append(made)
        return made

    yield start
    for made in proxies:
        made.close()


def test_plain_http_is_forwarded_to_an_allowed_host(web, proxy):
    base, routes, requests = web
    routes["/hello?x=1"] = (b"hi", {}, 200, 0)
    port = proxy("127.0.0.1").tcp_port()
    response = ask(("127.0.0.1", port), f"GET {base}/hello?x=1 HTTP/1.1\r\nHost: 127.0.0.1\r\n"
                   "Proxy-Authorization: secret\r\nConnection: keep-alive\r\n\r\n".encode())
    assert response.startswith(b"HTTP/1.0 200") and response.endswith(b"hi")
    path, headers = requests[0]
    assert path == "/hello?x=1" and headers["Connection"] == "close" and "Proxy-Authorization" not in headers


def test_connect_opens_a_tunnel_to_an_allowed_host(web, proxy):
    base, routes, _ = web
    routes["/"] = (b"tunnelled", {}, 200, 0)
    target = base.removeprefix("http://")
    port = proxy("127.0.0.1").tcp_port()
    with socket.create_connection(("127.0.0.1", port), 5) as sock:
        sock.sendall(f"CONNECT {target} HTTP/1.1\r\nHost: {target}\r\n\r\n".encode())
        assert sock.recv(65536) == b"HTTP/1.1 200 Connection Established\r\n\r\n"
        sock.sendall(b"GET / HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n")
        response = b""
        while chunk := sock.recv(65536):
            response += chunk
    assert response.endswith(b"tunnelled")


@pytest.mark.parametrize("request_line", [b"CONNECT example.com:443 HTTP/1.1", b"GET http://example.com/ HTTP/1.1"])
def test_other_hosts_are_forbidden_before_any_connection(proxy, request_line):
    port = proxy("pypi.org").tcp_port()
    response = ask(("127.0.0.1", port), request_line + b"\r\n\r\n")
    assert response.startswith(b"HTTP/1.1 403 Forbidden")
    assert response.endswith(b"sandbox proxy: example.com is not an allowed domain\n")


def test_an_allowed_domain_still_passes_the_address_checks(web, proxy):
    base, _, requests = web
    target = base.removeprefix("http://")
    port = proxy("127.0.0.1", outside_private=True).tcp_port()
    response = ask(("127.0.0.1", port), f"CONNECT {target} HTTP/1.1\r\n\r\n".encode())
    assert b"403 Forbidden" in response and b"127.0.0.1 is not a public address" in response
    metadata = proxy("169.254.169.254").tcp_port()  # refused even where private addresses are allowed
    assert b"cloud metadata" in ask(("127.0.0.1", metadata), b"CONNECT 169.254.169.254:80 HTTP/1.1\r\n\r\n")
    assert requests == []


@pytest.mark.parametrize("request_line", [b"GET /relative HTTP/1.1", b"CONNECT example.com HTTP/1.1",
                                          b"GET ftp://example.com/ HTTP/1.1", b"NONSENSE"])
def test_malformed_requests_get_400(proxy, request_line):
    port = proxy("example.com").tcp_port()
    assert ask(("127.0.0.1", port), request_line + b"\r\n\r\n").startswith(b"HTTP/1.1 400 Bad Request")


def test_the_unix_socket_serves_the_same_proxy_and_is_removed_on_close(proxy):
    made = proxy("pypi.org")
    path = made.unix_path()
    assert made.unix_path() == path and path.parent.stat().st_mode & 0o077 == 0  # private to this user
    response = ask(str(path), b"CONNECT example.com:443 HTTP/1.1\r\n\r\n", family=socket.AF_UNIX)
    assert response.startswith(b"HTTP/1.1 403")
    made.close()
    assert not path.exists() and not path.parent.exists()


def test_close_ends_open_tunnels(web, proxy):
    base, _, _ = web
    made = proxy("127.0.0.1")
    with socket.create_connection(("127.0.0.1", made.tcp_port()), 5) as sock:
        sock.sendall(f"CONNECT {base.removeprefix('http://')} HTTP/1.1\r\n\r\n".encode())
        assert sock.recv(65536).startswith(b"HTTP/1.1 200")
        made.close()
        assert sock.recv(65536) == b""


@pytest.fixture
def parent(monkeypatch):
    """A parent proxy that records each request head and answers with `reply`."""
    heads, state = [], {"reply": b"HTTP/1.1 200 Connection Established\r\n\r\nearly", "open": True}
    server = socket.create_server(("127.0.0.1", 0))
    server.settimeout(0.05)

    def serve():
        while state["open"]:
            try:
                conn, _ = server.accept()
            except socket.timeout:
                continue
            conn.settimeout(5)
            with conn:
                head = b""
                while b"\r\n\r\n" not in head:
                    head += conn.recv(65536)
                heads.append(head.split(b"\r\n\r\n")[0].decode())
                conn.sendall(state["reply"])

    thread = threading.Thread(target=serve, daemon=True)
    thread.start()
    url = f"http://user:p%40ss@127.0.0.1:{server.getsockname()[1]}"
    monkeypatch.setenv("HTTPS_PROXY", url)
    monkeypatch.setenv("HTTP_PROXY", url)
    yield heads, state
    state["open"] = False
    thread.join()
    server.close()


def test_connect_goes_through_the_host_proxy_with_its_credentials(proxy, parent):
    heads, _ = parent
    port = proxy("pypi.org").tcp_port()
    response = ask(("127.0.0.1", port), b"CONNECT pypi.org:443 HTTP/1.1\r\nProxy-Authorization: mine\r\n\r\n")
    assert response == b"HTTP/1.1 200 Connection Established\r\n\r\nearly"
    request_line, *headers = heads[0].split("\r\n")
    assert request_line == "CONNECT pypi.org:443 HTTP/1.1"
    assert headers == ["Host: pypi.org:443", "Proxy-Authorization: Basic " + base64.b64encode(b"user:p@ss").decode()]


def test_plain_http_goes_to_the_host_proxy_in_absolute_form(proxy, parent):
    heads, state = parent
    state["reply"] = b"HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok"
    port = proxy("pypi.org").tcp_port()
    response = ask(("127.0.0.1", port), b"GET http://pypi.org/simple/ HTTP/1.1\r\nHost: pypi.org\r\n"
                                        b"Proxy-Authorization: mine\r\n\r\n")
    assert response.endswith(b"\r\n\r\nok")
    request_line, *headers = heads[0].split("\r\n")
    assert request_line == "GET http://pypi.org/simple/ HTTP/1.1"
    assert "Connection: close" in headers and "Proxy-Authorization: mine" not in headers
    assert any(header.startswith("Proxy-Authorization: Basic ") for header in headers)


def test_the_allowlist_applies_before_the_host_proxy(proxy, parent):
    heads, _ = parent
    port = proxy("pypi.org").tcp_port()
    assert ask(("127.0.0.1", port), b"CONNECT example.com:443 HTTP/1.1\r\n\r\n").startswith(b"HTTP/1.1 403")
    assert heads == []


def test_a_refusal_from_the_host_proxy_is_a_bad_gateway(proxy, parent):
    _, state = parent
    state["reply"] = b"HTTP/1.1 407 Proxy Authentication Required\r\n\r\n"
    port = proxy("pypi.org").tcp_port()
    response = ask(("127.0.0.1", port), b"CONNECT pypi.org:443 HTTP/1.1\r\n\r\n")
    assert response.startswith(b"HTTP/1.1 502 Bad Gateway")
    assert b"the host's proxy refused CONNECT: HTTP/1.1 407 Proxy Authentication Required" in response


def test_no_proxy_hosts_are_reached_directly_with_the_address_checks(web, proxy, parent, monkeypatch):
    base, routes, _ = web
    heads, _ = parent
    routes["/"] = (b"direct", {}, 200, 0)
    monkeypatch.setenv("NO_PROXY", "127.0.0.1")
    port = proxy("127.0.0.1").tcp_port()
    assert ask(("127.0.0.1", port), f"GET {base}/ HTTP/1.1\r\n\r\n".encode()).endswith(b"direct")
    assert heads == []


def test_only_http_parent_proxies_are_supported(monkeypatch):
    monkeypatch.setenv("HTTPS_PROXY", "socks5://127.0.0.1:1080")
    with pytest.raises(ValueError, match="only http:// parent proxies are supported"):
        DomainProxy(("pypi.org",))


def test_git_over_ssh_tunnels_through_the_proxy():
    command = proxy_env("http://127.0.0.1:3128")["GIT_SSH_COMMAND"]
    assert command == "ssh -o ProxyCommand='nc -X connect -x 127.0.0.1:3128 %h %p'"
