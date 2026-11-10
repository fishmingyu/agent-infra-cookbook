"""Provided.

An HTTP proxy on the host that lets sandboxed commands reach only allowed domains.

As in Anthropic's sandbox-runtime, a command with a domain allowlist has no
network of its own: the sandbox lets it reach this proxy and nothing else, and
HTTP_PROXY and HTTPS_PROXY point there. The proxy reads the host from the
request, before any connection is made:

    CONNECT example.com:443 HTTP/1.1            HTTPS and other tunnels
    GET http://example.com/path HTTP/1.1        plain HTTP

An allowed host is reached through the web tools' address checks, so a domain
that resolves to a private or metadata address is still refused. Anything else
gets 403 Forbidden, which the command reports, for example as
`curl: (56) CONNECT tunnel failed, response 403`. A program that ignores the
proxy variables has no route out at all.

Where the host itself reaches the internet through a proxy, as sandbox-runtime
does it picks that parent proxy up from HTTP_PROXY, HTTPS_PROXY and NO_PROXY
when it starts, and sends allowed requests through it. The parent resolves
the name, so it owns the address policy for those requests; the allowlist
still applies first. Only http:// parent proxies are supported.

Patterns are host names, matched without case: `example.com` matches only that
host and `*.example.com` only its subdomains. Ports are not restricted.
"""

import base64
import re
import socket
import tempfile
import threading
import urllib.parse
import urllib.request
from pathlib import Path

from agent.tools.web import BlockedAddressError, checked_connection, private_allowed

HEAD_LIMIT = 64 * 1024     # bytes of request line and headers
HANDSHAKE_TIMEOUT = 10     # seconds to receive the request head
CONNECT_TIMEOUT = 10       # seconds to reach the upstream host
_PATTERN = re.compile(r"(\*\.)?[a-z0-9_-]+(\.[a-z0-9_-]+)*")
_HOP_HEADERS = {b"connection", b"keep-alive", b"proxy-connection", b"proxy-authorization"}


def normalize_domain(pattern: str) -> str:
    """`pattern` in lower case without a trailing dot; ValueError unless it is a host name or `*.` and one."""
    if not isinstance(pattern, str):
        raise ValueError("allowed domains must be strings")
    domain = pattern.strip().lower().rstrip(".")
    if not _PATTERN.fullmatch(domain):
        raise ValueError(f"{pattern!r} is not a domain such as example.com or *.example.com")
    return domain


def domain_allowed(host: str, domains: tuple[str, ...]) -> bool:
    """Whether `host` matches one of the normalized `domains`."""
    host = host.lower().rstrip(".")
    return any(host.endswith(domain[1:]) if domain.startswith("*.") else host == domain for domain in domains)


def proxy_env(url: str) -> dict[str, str]:
    """Variables that send a command's HTTP and HTTPS requests to the proxy at `url`.

    Both spellings, since curl reads only the lower-case http_proxy. Local
    addresses bypass the proxy and stay inside the sandbox.
    """
    names = ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY")
    env = {name: url for upper in names for name in (upper, upper.lower())}
    env.update(NO_PROXY="localhost,127.0.0.1,::1", no_proxy="localhost,127.0.0.1,::1")
    # git over SSH tunnels through CONNECT, as in sandbox-runtime; it needs a netcat with -X.
    address = url.removeprefix("http://")
    env["GIT_SSH_COMMAND"] = f"ssh -o ProxyCommand='nc -X connect -x {address} %h %p'"
    return env


class DomainProxy:
    """Serves one allowlist on a local TCP port, a Unix socket, or both, until closed.

    Inside `private_addresses_allowed()` when created, it also reaches private
    addresses, as the web tools do there; metadata addresses stay refused.
    """

    def __init__(self, domains: tuple[str, ...]):
        self.domains = tuple(normalize_domain(domain) for domain in domains)
        self.allow_private = private_allowed()
        self.parents = urllib.request.getproxies_environment()  # the host's own proxies, if any
        for scheme in ("http", "https"):
            if scheme in self.parents and _parent_url(self.parents[scheme]).scheme != "http":
                raise ValueError(f"only http:// parent proxies are supported, not {self.parents[scheme]}")
        self._lock = threading.Lock()
        self._listeners: list[socket.socket] = []
        self._threads: list[threading.Thread] = []
        self._open: set[socket.socket] = set()
        self._tcp_port = None
        self._unix_path = None
        self._closed = False

    def tcp_port(self) -> int:
        """A port on 127.0.0.1 that serves the proxy; the same one on every call."""
        with self._lock:
            if self._tcp_port is None:
                listener = socket.create_server(("127.0.0.1", 0))
                self._tcp_port = listener.getsockname()[1]
                self._serve(listener)
            return self._tcp_port

    def unix_path(self) -> Path:
        """A Unix socket that serves the proxy, in a private temporary directory."""
        with self._lock:
            if self._unix_path is None:
                path = Path(tempfile.mkdtemp(prefix="agent-proxy-")) / "proxy.sock"
                listener = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
                listener.bind(str(path))
                listener.listen()
                self._unix_path = path
                self._serve(listener)
            return self._unix_path

    def close(self) -> None:
        """Stop listening and end every open connection."""
        with self._lock:
            self._closed = True
            for sock in [*self._listeners, *self._open]:
                _close(sock)
        for thread in self._threads:
            thread.join()
        if self._unix_path is not None:
            self._unix_path.unlink(missing_ok=True)
            self._unix_path.parent.rmdir()
            self._unix_path = None

    def _serve(self, listener: socket.socket) -> None:
        listener.settimeout(0.2)  # closing a socket does not wake accept() on every platform
        self._listeners.append(listener)
        thread = threading.Thread(target=self._accept, args=(listener,), daemon=True)
        self._threads.append(thread)
        thread.start()

    def _accept(self, listener: socket.socket) -> None:
        while not self._closed:
            try:
                client, _ = listener.accept()
            except socket.timeout:
                continue
            except OSError:
                return
            client.settimeout(None)
            threading.Thread(target=self._handle, args=(client,), daemon=True).start()

    def _track(self, sock: socket.socket) -> bool:
        with self._lock:
            if self._closed:
                return False
            self._open.add(sock)
            return True

    def _handle(self, client: socket.socket) -> None:
        upstream = None
        try:
            if not self._track(client):
                return
            client.settimeout(HANDSHAKE_TIMEOUT)
            head, rest = _read_head(client)
            if head is None:
                return _reply(client, 400, "the request head is malformed or too long")
            request_line, *headers = head.split(b"\r\n")
            parts = request_line.split(b" ")
            if len(parts) != 3:
                return _reply(client, 400, "the request line is malformed")
            method, target, version = (part.decode("latin-1") for part in parts)
            try:
                host, port, path = _target(method, target)
            except ValueError as error:
                return _reply(client, 400, str(error))
            if not domain_allowed(host, self.domains):
                return _reply(client, 403, f"{host} is not an allowed domain")
            parent = self._parent(host, tunnel=method == "CONNECT")
            early = b""  # bytes the parent sent after its answer to CONNECT
            try:
                if parent is None:
                    upstream = checked_connection(host, port, CONNECT_TIMEOUT, allow_private=self.allow_private)
                elif method == "CONNECT":
                    upstream, early = _tunnel(parent, host, port)
                else:
                    upstream = socket.create_connection((parent.hostname, parent.port or 80), CONNECT_TIMEOUT)
            except BlockedAddressError as error:
                return _reply(client, 403, str(error))
            except OSError as error:
                return _reply(client, 502, f"cannot reach {host}:{port}: {error}")
            if not self._track(upstream):
                return
            if method == "CONNECT":
                client.sendall(b"HTTP/1.1 200 Connection Established\r\n\r\n" + early)
            else:
                # Origin form for the server, absolute form for a parent proxy; one request per
                # connection, so every later request on the client's connection is checked again.
                kept = [line for line in headers if line.split(b":", 1)[0].strip().lower() not in _HOP_HEADERS]
                kept += _proxy_authorization(parent)
                request_target = path if parent is None else target
                upstream.sendall(b"\r\n".join([f"{method} {request_target} {version}".encode("latin-1"), *kept,
                                               b"Connection: close", b"", b""]))
            if rest:
                upstream.sendall(rest)
            client.settimeout(None)
            upstream.settimeout(None)
            _relay(client, upstream)
        except OSError:
            pass
        finally:
            for sock in (client, upstream):
                if sock is not None:
                    with self._lock:
                        self._open.discard(sock)
                    _close(sock)


    def _parent(self, host: str, *, tunnel: bool):
        """The parent proxy for a request to `host`, or None to connect directly."""
        url = self.parents.get("https" if tunnel else "http")
        if url is None or urllib.request.proxy_bypass_environment(host, self.parents):
            return None
        return _parent_url(url)


def _parent_url(url: str) -> urllib.parse.SplitResult:
    return urllib.parse.urlsplit(url if "://" in url else f"http://{url}")


def _proxy_authorization(parent) -> list[bytes]:
    if parent is None or parent.username is None:
        return []
    credentials = f"{urllib.parse.unquote(parent.username)}:{urllib.parse.unquote(parent.password or '')}"
    return [b"Proxy-Authorization: Basic " + base64.b64encode(credentials.encode())]


def _tunnel(parent, host: str, port: int) -> tuple[socket.socket, bytes]:
    """A connection to host:port through the parent proxy's CONNECT, and any bytes it sent early."""
    sock = socket.create_connection((parent.hostname, parent.port or 80), CONNECT_TIMEOUT)
    try:
        sock.settimeout(CONNECT_TIMEOUT)
        authority = f"[{host}]:{port}" if ":" in host else f"{host}:{port}"
        sock.sendall(b"\r\n".join([f"CONNECT {authority} HTTP/1.1".encode(), f"Host: {authority}".encode(),
                                    *_proxy_authorization(parent), b"", b""]))
        head, early = _read_head(sock)
        status = head.split(b" ", 2)[1:2] if head else []
        if status != [b"200"]:
            answer = head.split(b"\r\n", 1)[0].decode("latin-1") if head else "no answer"
            raise OSError(f"the host's proxy refused CONNECT: {answer}")
        return sock, early
    except BaseException:
        sock.close()
        raise


def _target(method: str, target: str) -> tuple[str, int, str]:
    """Host, port and origin-form path of a proxy request."""
    if method == "CONNECT":
        host, separator, port = target.rpartition(":")
        if not separator or not port.isdigit():
            raise ValueError("CONNECT needs host:port")
        host = host[1:-1] if host.startswith("[") and host.endswith("]") else host
        if not host or not 0 < int(port) < 65536:
            raise ValueError("CONNECT needs host:port")
        return host, int(port), ""
    parts = urllib.parse.urlsplit(target)
    if parts.scheme != "http" or not parts.hostname:
        raise ValueError("only http:// URLs and CONNECT are proxied")
    try:
        port = parts.port or 80
    except ValueError:
        raise ValueError("the URL has an invalid port") from None
    path = (parts.path or "/") + (f"?{parts.query}" if parts.query else "")
    return parts.hostname, port, path


def _read_head(sock: socket.socket) -> tuple[bytes | None, bytes]:
    """The request line and headers without the blank line, and whatever followed them."""
    data = b""
    while b"\r\n\r\n" not in data:
        if len(data) > HEAD_LIMIT:
            return None, b""
        chunk = sock.recv(65536)
        if not chunk:
            return None, b""
        data += chunk
    head, _, rest = data.partition(b"\r\n\r\n")
    return (head if len(head) <= HEAD_LIMIT else None), rest


def _reply(sock: socket.socket, status: int, message: str) -> None:
    reason = {400: "Bad Request", 403: "Forbidden", 502: "Bad Gateway"}[status]
    body = f"sandbox proxy: {message}\n".encode()
    sock.sendall(f"HTTP/1.1 {status} {reason}\r\nContent-Type: text/plain\r\n"
                 f"Content-Length: {len(body)}\r\nConnection: close\r\n\r\n".encode() + body)


def _relay(a: socket.socket, b: socket.socket) -> None:
    """Copy bytes both ways until both directions have ended."""
    other = threading.Thread(target=_pump, args=(b, a), daemon=True)
    other.start()
    _pump(a, b)
    other.join()


def _pump(source: socket.socket, target: socket.socket) -> None:
    try:
        while data := source.recv(65536):
            target.sendall(data)
    except OSError:
        pass
    try:
        target.shutdown(socket.SHUT_WR)
    except OSError:
        pass


def _close(sock: socket.socket) -> None:
    try:
        sock.shutdown(socket.SHUT_RDWR)
    except OSError:
        pass
    sock.close()
