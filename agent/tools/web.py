"""Bounded HTTP reads and text extraction using only the standard library.

Timeouts limit each network wait. Text can be truncated; JSON must be complete.
No model credentials are attached.

Only public addresses are reached, as in Gemini CLI and LangChain. Each
connection resolves the host, refuses it if any address is not public, and
connects to an address it checked, so a DNS answer cannot change between the
check and the connection. Every redirect opens a new, checked connection.
Proxy settings are ignored: a proxy would resolve the target where it cannot
be checked.
"""

import codecs
import contextvars
import http.client
import ipaddress
import json
import math
import socket
import string
import urllib.parse
import urllib.request
import zlib
from contextlib import contextmanager
from html.parser import HTMLParser

from agent.errors import APIConnectionError, ExtractionError
from agent.http import USER_AGENT, translate_errors


def _inflate(raw: bytes, encoding: str, max_bytes: int) -> tuple[bytes, bool]:
    """Decode at most one byte beyond the output limit, including gzip members."""
    decoder = zlib.decompressobj(31 if encoding == "gzip" else zlib.MAX_WBITS)
    try:
        try:
            decoded = decoder.decompress(raw, max_bytes + 1)
        except zlib.error:
            if encoding != "deflate":
                raise
            decoder = zlib.decompressobj(-zlib.MAX_WBITS)
            decoded = decoder.decompress(raw, max_bytes + 1)
        while encoding == "gzip" and decoder.eof and decoder.unused_data and len(decoded) <= max_bytes:
            remaining = decoder.unused_data
            decoder = zlib.decompressobj(31)
            decoded += decoder.decompress(remaining, max_bytes + 1 - len(decoded))
        if encoding == "deflate" and decoder.unused_data:
            raise ExtractionError("invalid deflate response: trailing data")
        return decoded, decoder.eof
    except zlib.error as error:
        raise ExtractionError(f"invalid {encoding} response: {error}") from None


class BlockedAddressError(ValueError):
    """A web tool was asked to reach an address that is not public."""


_LOCAL_SUFFIXES = (".localhost", ".local", ".internal")
# Cloud metadata services hand out credentials to whatever asks from inside the machine.
_METADATA_HOSTS = {"metadata", "metadata.goog", "metadata.google.internal", "metadata.amazonaws.com"}
_METADATA_ADDRESSES = {ipaddress.ip_address(a) for a in ("100.100.100.200", "fd00:ec2::254")}
_NAT64 = ipaddress.ip_network("64:ff9b::/96")
# Not public, though `is_global` says otherwise on some Python versions, or on all of them for fec0::/10.
_NOT_PUBLIC = tuple(ipaddress.ip_network(network) for network in (
    "192.0.0.0/24",    # IETF protocol assignments
    "64:ff9b:1::/48",  # local-use NAT64
    "3fff::/20",       # documentation
    "5f00::/16",       # SRv6 segment identifiers
    "fec0::/10",       # site-local, deprecated but still routed internally
))
_allow_private = contextvars.ContextVar("allow_private", default=False)


@contextmanager
def private_addresses_allowed():
    """Let the web tools reach private and local addresses, such as a local test server.

    A sandbox domain proxy started here reaches them too. Link-local and cloud
    metadata addresses stay blocked, as in LangChain.
    """
    token = _allow_private.set(True)
    try:
        yield
    finally:
        _allow_private.reset(token)


def private_allowed() -> bool:
    """Whether the current context is inside `private_addresses_allowed()`."""
    return _allow_private.get()


def blocked_reason(address: str, *, allow_private: bool = False) -> str | None:
    """Why `address` must not be reached, or None when it may be."""
    ip = ipaddress.ip_address(address.split("%", 1)[0])  # without an IPv6 zone such as %eth0
    embedded = _embedded_ipv4(ip)
    if embedded is not None:
        return blocked_reason(str(embedded), allow_private=allow_private)
    if ip.is_link_local or ip in _METADATA_ADDRESSES:
        return "a link-local or cloud metadata address"
    if ip.is_multicast:
        return "a multicast address"  # is_global is true for some multicast ranges
    if allow_private or (ip.is_global and not any(ip in network for network in _NOT_PUBLIC)):
        return None
    return "not a public address"


def _embedded_ipv4(ip) -> ipaddress.IPv4Address | None:
    """The IPv4 address inside an IPv4-mapped, 6to4 or NAT64 IPv6 address."""
    if ip.version != 6:
        return None
    if ip.ipv4_mapped is not None:
        return ip.ipv4_mapped
    if ip.sixtofour is not None:
        return ip.sixtofour
    if ip in _NAT64:  # is_global judges the IPv6 form, which hides e.g. 127.0.0.1
        return ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
    return None


def _check_host(host: str, allow_private: bool) -> None:
    name = host.rstrip(".").lower()
    if name in _METADATA_HOSTS:
        raise BlockedAddressError(f"{host} is a cloud metadata host")
    if not allow_private and (name == "localhost" or name.endswith(_LOCAL_SUFFIXES)):
        raise BlockedAddressError(f"{host} is a local host name")


def _connect(address, timeout, source_address=None) -> socket.socket:
    """socket.create_connection, but only to addresses checked here."""
    host, port = address
    return checked_connection(host, port, timeout, allow_private=_allow_private.get(),
                              source_address=source_address)


def checked_connection(host: str, port: int, timeout: float | None, *, allow_private: bool = False,
                       source_address=None) -> socket.socket:
    """A TCP connection to `host`, refused with BlockedAddressError unless every address it resolves to is public.

    The web tools and the sandbox's domain proxy connect through it.
    """
    _check_host(host, allow_private)
    resolved = socket.getaddrinfo(host, port, type=socket.SOCK_STREAM)
    for *_, sockaddr in resolved:
        reason = blocked_reason(sockaddr[0], allow_private=allow_private)
        if reason is not None:
            origin = "" if sockaddr[0] == host else f" (resolved from {host})"
            raise BlockedAddressError(f"{sockaddr[0]}{origin} is {reason}")
    error = None
    for *_, sockaddr in resolved:
        try:
            return socket.create_connection(sockaddr[:2], timeout, source_address)
        except OSError as failure:
            error = failure
    raise error


class _Checked:
    """Open sockets with _connect; for HTTPS, TLS still verifies the original host name."""

    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self._create_connection = _connect  # the hook connect() opens its socket with


class _HTTPConnection(_Checked, http.client.HTTPConnection):
    pass


class _HTTPSConnection(_Checked, http.client.HTTPSConnection):
    pass


class _HTTPHandler(urllib.request.HTTPHandler):
    def http_open(self, req):
        return self.do_open(_HTTPConnection, req)


class _HTTPSHandler(urllib.request.HTTPSHandler):
    def https_open(self, req):
        return self.do_open(_HTTPSConnection, req, context=self._context)


# Only HTTP and HTTPS. build_opener would also follow redirects to ftp://, whose
# connections these checks do not cover, and send requests through proxies.
_opener = urllib.request.OpenerDirector()
for _handler in (urllib.request.UnknownHandler(), _HTTPHandler(), _HTTPSHandler(),
                 urllib.request.HTTPDefaultErrorHandler(), urllib.request.HTTPRedirectHandler(),
                 urllib.request.HTTPErrorProcessor()):
    _opener.add_handler(_handler)


def _get(url: str, accept: str, timeout: float, max_bytes: int, *, truncate=False) -> tuple[str, bool, bool]:
    if not isinstance(url, str):
        raise ValueError("url must be an HTTP or HTTPS URL")
    parts = urllib.parse.urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.hostname:
        raise ValueError("url must be an HTTP or HTTPS URL")
    if parts.username is not None or parts.password is not None:
        raise ValueError("credentials in URLs are not supported")
    if type(timeout) not in (int, float) or not math.isfinite(timeout) or timeout <= 0:
        raise ValueError("timeout must be a positive finite number")
    if type(max_bytes) is not int or max_bytes < 1:
        raise ValueError("max_bytes must be a positive integer")
    # An address as a browser shows it may hold spaces and é, which a request cannot; what is escaped stays.
    url = urllib.parse.quote(url.strip(), safe=string.punctuation)
    request = urllib.request.Request(url, headers={
        "Accept": accept, "Accept-Encoding": "identity", "User-Agent": USER_AGENT,
    })
    with translate_errors(max_error_bytes=max_bytes), _opener.open(request, timeout=timeout) as response:
        raw = response.read(max_bytes + 1)
        cut = len(raw) > max_bytes
        if cut and not truncate:
            raise ExtractionError(f"response exceeds {max_bytes} bytes")
        if not cut and response.length:
            raise APIConnectionError(f"connection closed with {response.length} bytes missing")
        encoding = response.headers.get("Content-Encoding", "identity").strip().lower()
        if encoding in ("gzip", "deflate"):
            raw, complete = _inflate(raw, encoding, max_bytes)
            if len(raw) > max_bytes:
                if not truncate:
                    raise ExtractionError(f"decompressed response exceeds {max_bytes} bytes")
                cut = True
            if not complete and not cut:
                raise ExtractionError(f"invalid {encoding} response: incomplete stream")
        elif encoding not in ("", "identity"):
            raise ExtractionError(f"unsupported Content-Encoding: {encoding}")
        charset = response.headers.get_content_charset() or "utf-8"
        try:
            "".encode(charset)  # LookupError for a codec that is no text encoding: bz2 would decompress past the cap
            # A deliberate byte cut may split a character; only that tail is dropped.
            decoder = codecs.getincrementaldecoder(charset)()
            text = decoder.decode(raw[:max_bytes], final=not cut)
        except (UnicodeError, LookupError) as error:
            raise ExtractionError(f"cannot decode response as {charset}: {error}") from None
        content_type = response.headers.get_content_type()
        html = content_type in ("text/html", "application/xhtml+xml")
        if "Content-Type" not in response.headers:
            html = text.lstrip().startswith("<")
        return text, html, cut


class _PageText(HTMLParser):
    """Keep text and block boundaries, skipping non-body and executable content."""
    ignored = {"script", "style", "template", "title"}
    head_tags = {"base", "basefont", "bgsound", "link", "meta", "noframes", "noscript",
                 "script", "style", "template", "title"}
    blocks = {"article", "blockquote", "br", "dd", "div", "dl", "dt", "h1", "h2", "h3", "h4", "h5", "h6",
              "hr", "li", "main", "p", "pre", "section", "td", "th", "tr"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.parts = []
        self.hidden = 0
        self.in_head = False

    def handle_starttag(self, tag, attrs):
        if tag == "head":
            self.in_head = True
        elif self.in_head and not self.hidden and tag not in self.head_tags:
            self.in_head = False  # body content implicitly closes an omitted </head>
        if tag in self.ignored:
            self.hidden += 1
        if not self.in_head and not self.hidden and tag in self.blocks:
            self.parts.append("\n")

    def handle_endtag(self, tag):
        if tag == "head":
            self.in_head = False
        if tag in self.ignored:
            self.hidden = max(0, self.hidden - 1)
        if not self.in_head and not self.hidden and tag in self.blocks:
            self.parts.append("\n")

    def handle_data(self, data):
        if self.in_head and not self.hidden and data.strip():
            self.in_head = False  # a text-only body can also omit its start tag
        if not self.in_head and not self.hidden:
            self.parts.append(data)

    def text(self):
        lines = (" ".join(line.split()) for line in "".join(self.parts).splitlines())
        return "\n".join(line for line in lines if line)


def get_json(url: str, *, timeout: float = 10, max_bytes: int = 1_000_000):
    """GET and parse a complete JSON value; oversized responses raise."""
    text, _, _ = _get(url, "application/json", timeout, max_bytes)
    try:
        return json.loads(text)
    except (ValueError, RecursionError) as error:
        raise ExtractionError(f"invalid JSON response: {error}") from None


def get_text(url: str, *, timeout: float = 10, max_bytes: int = 1_000_000, raw_html: bool = False) -> str:
    """GET text or HTML body text, marking a prefix cut at the byte limit.

    raw_html=True preserves markup. Neither mode executes JavaScript.
    The cap applies to compressed and decoded source bytes before extraction;
    the truncation marker is extra. This is not a browser or readability engine.
    """
    if not isinstance(raw_html, bool):
        raise ValueError("raw_html must be a bool")
    text, html, cut = _get(url, "text/plain, text/html;q=0.9, */*;q=0.1", timeout, max_bytes, truncate=True)
    if html and not raw_html:
        parser = _PageText()
        parser.feed(text)
        if cut:
            # A tag boundary flushes buffered text but leaves unfinished markup pending.
            parser.feed("<")
        else:
            parser.close()
        text = parser.text()
    return text + f"\n[truncated at {max_bytes} bytes]" if cut else text
