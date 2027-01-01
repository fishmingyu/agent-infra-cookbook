"""The web tools reach only public addresses; see agent/tools/web.py."""

import json
import os
import socket
import subprocess
import sys
from pathlib import Path

import pytest

from agent import APIConnectionError, Tool, ToolRegistry, get_text
from agent.tools.web import BlockedAddressError, blocked_reason

PRIVATE = "not a public address"
METADATA = "a link-local or cloud metadata address"
MULTICAST = "a multicast address"


@pytest.mark.parametrize("address, reason", [
    ("93.184.216.34", None),
    ("2606:4700:4700::1111", None),
    ("::ffff:8.8.8.8", None),
    ("10.0.0.5", PRIVATE),
    ("127.0.0.1", PRIVATE),
    ("::1", PRIVATE),
    ("fc00::1", PRIVATE),
    ("100.64.0.1", PRIVATE),             # carrier-grade NAT
    ("0.0.0.0", PRIVATE),
    ("198.18.0.1", PRIVATE),             # benchmarking
    ("192.0.2.1", PRIVATE),              # documentation
    ("169.254.169.254", METADATA),
    ("fe80::1%eth0", METADATA),
    ("100.100.100.200", METADATA),       # Alibaba Cloud metadata
    ("fd00:ec2::254", METADATA),         # AWS metadata over IPv6
    ("224.0.1.1", MULTICAST),            # is_global calls it public
    ("ff02::1", MULTICAST),
    ("::ffff:127.0.0.1", PRIVATE),
    ("64:ff9b::7f00:1", PRIVATE),        # NAT64 for 127.0.0.1; is_global calls it public
    ("64:ff9b::a9fe:a9fe", METADATA),
    ("2002:7f00:1::", PRIVATE),          # 6to4 for 127.0.0.1
    ("64:ff9b:1::1", PRIVATE),           # local-use NAT64
    # Each of these is global to `is_global` on some Python this project supports.
    ("192.0.0.8", PRIVATE),              # IETF protocol assignments
    ("3fff::1", PRIVATE),                # documentation
    ("5f00::1", PRIVATE),                # SRv6 segment identifiers
    ("fec0::1", PRIVATE),                # site-local
])
def test_blocked_reason(address, reason):
    assert blocked_reason(address) == reason


@pytest.mark.parametrize("address, reason", [
    ("10.0.0.5", None), ("127.0.0.1", None), ("::1", None), ("::ffff:127.0.0.1", None),
    ("169.254.169.254", METADATA), ("100.100.100.200", METADATA), ("224.0.1.1", MULTICAST),
])
def test_private_addresses_can_be_allowed_but_metadata_cannot(address, reason):
    assert blocked_reason(address, allow_private=True) == reason


@pytest.fixture
def resolve(monkeypatch):
    """Answer DNS from a dict and fail any attempt to connect."""
    answers = {}

    def getaddrinfo(host, port, *args, **kwargs):
        return [(socket.AF_INET6 if ":" in a else socket.AF_INET, socket.SOCK_STREAM, 6, "", (a, port))
                for a in answers[host]]

    def create_connection(*args, **kwargs):
        pytest.fail("a refused address must not be connected to")

    monkeypatch.setattr("agent.tools.web.socket.getaddrinfo", getaddrinfo)
    monkeypatch.setattr("agent.tools.web.socket.create_connection", create_connection)
    return answers


@pytest.mark.parametrize("scheme", ["http", "https"])
def test_one_private_answer_refuses_the_host_before_connecting(resolve, scheme):
    resolve["intranet.example"] = ["93.184.216.34", "10.0.0.5"]
    with pytest.raises(BlockedAddressError,
                       match=r"10\.0\.0\.5 \(resolved from intranet\.example\) is not a public address"):
        get_text(f"{scheme}://intranet.example/data")


@pytest.mark.parametrize("url, message", [
    ("http://localhost:8000/", "localhost is a local host name"),
    ("http://printer.local/", "printer.local is a local host name"),
    ("http://db.internal/", "db.internal is a local host name"),
    ("http://metadata.google.internal/computeMetadata/v1/", "metadata.google.internal is a cloud metadata host"),
    ("http://169.254.169.254/latest/meta-data/", "169.254.169.254 is a link-local or cloud metadata address"),
    ("http://[::1]/", "::1 is not a public address"),
])
def test_local_names_and_addresses_are_refused(resolve, url, message):
    resolve.update({"169.254.169.254": ["169.254.169.254"], "::1": ["::1"]})
    with pytest.raises(BlockedAddressError, match=message.replace(".", r"\.")):
        get_text(url)


def test_a_local_server_is_refused_by_default():
    listener = socket.create_server(("127.0.0.1", 0))
    with listener:
        with pytest.raises(BlockedAddressError, match=r"127\.0\.0\.1 is not a public address"):
            get_text(f"http://127.0.0.1:{listener.getsockname()[1]}/")
        listener.settimeout(0.2)
        with pytest.raises(TimeoutError):
            listener.accept()  # nobody connected


def test_a_redirect_to_a_metadata_address_is_refused(web):
    base, routes, requests = web  # the fixture allows private addresses; metadata stays blocked
    routes["/start"] = (b"", {"Location": "http://169.254.169.254/latest/meta-data/"}, 302, 0)
    with pytest.raises(BlockedAddressError, match=r"169\.254\.169\.254"):
        get_text(f"{base}/start")
    assert [path for path, _ in requests] == ["/start"]


def test_a_redirect_to_another_scheme_is_refused(web):
    base, routes, _ = web
    listener = socket.create_server(("127.0.0.1", 0))
    with listener:
        routes["/start"] = (b"", {"Location": f"ftp://127.0.0.1:{listener.getsockname()[1]}/secret"}, 302, 0)
        with pytest.raises(APIConnectionError, match="unknown url type: ftp"):
            get_text(f"{base}/start", timeout=1)
        listener.settimeout(0.2)
        with pytest.raises(TimeoutError):
            listener.accept()  # urllib's FTP handler would have connected here, unchecked


def test_proxy_settings_are_ignored(web):
    base, routes, _ = web
    routes["/ok"] = (b"direct", {"Content-Type": "text/plain"}, 200, 0)
    # urllib reads proxy variables when an opener is built, so they must be set before agent is imported.
    env = {name: value for name, value in os.environ.items() if name.lower() != "no_proxy"}
    env.update(http_proxy="http://127.0.0.1:9", HTTP_PROXY="http://127.0.0.1:9")  # nothing listens on port 9
    code = ("import sys\nfrom agent import get_text, private_addresses_allowed\n"
            "with private_addresses_allowed():\n    print(get_text(sys.argv[1]))")
    result = subprocess.run([sys.executable, "-c", code, f"{base}/ok"], cwd=Path(__file__).parent.parent,
                            env=env, capture_output=True, text=True, timeout=30)
    assert result.stdout == "direct\n", result.stderr


def test_the_model_is_told_why_a_fetch_was_refused():
    tools = ToolRegistry([Tool("get_text", "Read a page", {}, get_text)])
    message = tools.execute({"id": "c", "type": "function", "function": {
        "name": "get_text", "arguments": json.dumps({"url": "http://localhost/"})}})
    assert json.loads(message["content"]) == {
        "error": {"type": "BlockedAddressError", "message": "localhost is a local host name"}}
