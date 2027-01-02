"""Talk to a fake server on localhost to check how each failure is reported."""

import inspect
import json
import os
import socket
import subprocess
import sys
from contextlib import closing
import threading

import pytest

from agent.model.client import chat, chat_stream
from agent.model.stream import iter_sse_data
from agent.errors import (
    APIConnectionError,
    APIStatusError,
    APITimeoutError,
    AuthenticationError,
    ConfigError,
    ExtractionError,
    InternalServerError,
    RateLimitError,
)

MESSAGES = [{"role": "user", "content": "hi"}]


@pytest.fixture(autouse=True)
def single_attempt(monkeypatch):
    """These tests check what one attempt reports; retries are covered in test_retries.py."""
    from agent.model import client
    retry = client._with_retries
    monkeypatch.setattr(client, '_with_retries', lambda dispatch, max_retries, observer, body, *, status=None:
                        retry(dispatch, 0, observer, body, status=status))


@pytest.fixture
def serve_once():
    """Own each raw server until teardown, including hosts never contacted."""
    servers = []

    def start(reply: bytes = b"", delay: float = 0) -> tuple[str, list[bytes]]:
        srv = socket.socket()
        srv.bind(("127.0.0.1", 0))
        srv.listen(1)
        srv.settimeout(0.05)
        stopped = threading.Event()
        captured: list[bytes] = []

        def run():
            try:
                while not stopped.is_set():
                    try:
                        conn, _ = srv.accept()
                        break
                    except socket.timeout:
                        continue
                    except OSError:
                        if stopped.is_set():
                            return
                        raise
                else:
                    return
                with conn:
                    conn.settimeout(2)
                    request = b""
                    while b"\r\n\r\n" not in request:
                        part = conn.recv(65536)
                        if not part:
                            return
                        request += part
                    head, body = request.split(b"\r\n\r\n", 1)
                    length = next(int(line.split(b":", 1)[1]) for line in head.split(b"\r\n")
                                  if line.lower().startswith(b"content-length:"))
                    while len(body) < length:
                        part = conn.recv(65536)
                        if not part:
                            return
                        request += part
                        body += part
                    captured.append(request)
                    conn.sendall(reply)
                    stopped.wait(delay)
            finally:
                srv.close()

        worker = threading.Thread(target=run, daemon=True)
        servers.append((srv, stopped, worker))
        base_url = f"http://127.0.0.1:{srv.getsockname()[1]}/api/v1/"
        worker.start()
        return base_url, captured

    try:
        yield start
    finally:
        for srv, stopped, _ in servers:
            stopped.set()
            srv.close()
        for _, _, worker in servers:
            worker.join(timeout=3)
            assert not worker.is_alive(), "test server did not stop"


def response(status: str, body: bytes, content_length: int | None = None, content_type: str = "application/json") -> bytes:
    length = len(body) if content_length is None else content_length
    return f"HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {length}\r\n\r\n".encode() + body


def sse_response(body: bytes, content_length: int | None = None) -> bytes:
    return response("200 OK", body, content_length, content_type="text/event-stream")


def call(base_url, timeout=5.0):
    return chat(MESSAGES, "m", base_url=base_url, api_key="k", timeout=timeout)


def test_success_and_request_shape(serve_once):
    base_url, captured = serve_once(response("200 OK", b'{"ok":true}'))
    assert call(base_url) == '{"ok":true}'
    head = captured[0].decode()
    assert head.startswith("POST /api/v1/chat/completions HTTP/1.1")  # trailing slash stripped
    assert "User-Agent: agent-infra-cookbook/" in head


@pytest.mark.parametrize("options, expected", [
    ({}, {"include_usage": True}),
    ({"stream_options": {"include_usage": False}}, {"include_usage": False}),
    ({"stream_options": None}, None),
])
def test_stream_usage_is_requested_with_an_explicit_opt_out(serve_once, options, expected):
    base_url, captured = serve_once(sse_response(b'data: [DONE]\n\n'))
    list(iter_sse_data(chat_stream(MESSAGES, "m", base_url=base_url, api_key="k", **options)))
    body = json.loads(captured[0].split(b"\r\n\r\n", 1)[1])
    assert body.get("stream_options") == expected
    if expected is None:
        assert "stream_options" not in body  # endpoints that reject the option can omit it


@pytest.mark.parametrize(
    "status, cls",
    [
        ("401 Unauthorized", AuthenticationError),
        ("429 Too Many Requests", RateLimitError),
        ("503 Service Unavailable", InternalServerError),
        ("400 Bad Request", APIStatusError),
    ],
)
def test_http_error_status(serve_once, status, cls):
    body = b'{"error":{"message":"nope"}}'
    base_url, _ = serve_once(response(status, body))
    with pytest.raises(cls) as e:
        call(base_url)
    assert type(e.value) is cls
    assert e.value.status == int(status.split()[0])
    assert e.value.body == body.decode()
    assert e.value.message == "nope"


def test_connection_refused():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    port = s.getsockname()[1]
    s.close()
    with pytest.raises(APIConnectionError) as e:
        call(f"http://127.0.0.1:{port}")
    assert not isinstance(e.value, APITimeoutError)


def test_timeout_waiting_for_headers(serve_once):
    base_url, _ = serve_once(delay=1)
    with pytest.raises(APITimeoutError):
        call(base_url, timeout=0.2)


def test_stream_timeout_mid_body(serve_once):
    base_url, _ = serve_once(sse_response(b"data: partial\n", content_length=1000), delay=1)
    lines = chat_stream(MESSAGES, "m", base_url=base_url, api_key="k", timeout=0.2)
    assert next(lines) == "data: partial"
    with pytest.raises(APITimeoutError):
        next(lines)


def test_stream_dropped_mid_body(serve_once):
    base_url, _ = serve_once(sse_response(b"data: partial\n", content_length=1000))
    with pytest.raises(APIConnectionError):
        list(chat_stream(MESSAGES, "m", base_url=base_url, api_key="k"))


def test_stream_gets_json_error_instead_of_sse(serve_once):
    base_url, _ = serve_once(response("200 OK", b'{"error":{"message":"model not found","code":404}}'))
    with pytest.raises(APIStatusError) as e:
        list(chat_stream(MESSAGES, "m", base_url=base_url, api_key="k"))
    assert e.value.status == 404


def test_stream_gets_html_instead_of_sse(serve_once):
    base_url, _ = serve_once(response("200 OK", b"<html>Bad Gateway</html>", content_type="text/html"))
    with pytest.raises(ExtractionError):
        list(chat_stream(MESSAGES, "m", base_url=base_url, api_key="k"))


def test_invalid_utf8(serve_once):
    base_url, _ = serve_once(response("200 OK", b'{"x":"\xff"}'))
    with pytest.raises(ExtractionError):
        call(base_url)
    base_url, _ = serve_once(sse_response(b"data: \xff\n\n"))
    with pytest.raises(ExtractionError):
        list(chat_stream(MESSAGES, "m", base_url=base_url, api_key="k"))


def test_stream_param_is_rejected():
    with pytest.raises(TypeError):
        chat(MESSAGES, "m", api_key="k", stream=True)
    with pytest.raises(TypeError):
        chat_stream(MESSAGES, "m", api_key="k", stream=True)  # raised on the call, before any iteration


def test_api_key_whitespace_is_stripped(serve_once):
    base_url, captured = serve_once(response("200 OK", b"{}"))
    chat(MESSAGES, "m", base_url=base_url, api_key=" sk-abc\r\n")
    assert "Authorization: Bearer sk-abc\r\n" in captured[0].decode()


def test_http_stream_released_after_done(serve_once):
    base_url, _ = serve_once(sse_response(b'data: {"choices":[]}\n\ndata: [DONE]\n\n'), delay=1)
    lines = chat_stream(MESSAGES, "m", base_url=base_url, api_key="k")
    list(iter_sse_data(lines))  # `lines` stays referenced, as in the examples
    assert inspect.getgeneratorstate(lines) == inspect.GEN_CLOSED  # so its HTTP response was closed


@pytest.mark.parametrize("code", [302, 308])  # 308 needs its own handler on Python 3.10
def test_redirects_are_refused_and_the_key_stays_home(serve_once, code):
    other_url, other_captured = serve_once(response("200 OK", b"{}"))
    redirect = f"HTTP/1.1 {code} Moved\r\nLocation: {other_url}chat/completions\r\nContent-Length: 5\r\n\r\nmoved".encode()
    base_url, _ = serve_once(redirect)
    with pytest.raises(APIStatusError) as e:
        chat(MESSAGES, "m", base_url=base_url, api_key="sk-secret")
    assert e.value.status == code
    assert "redirected" in e.value.message
    assert e.value.body == "moved"  # the server's own response, unchanged
    assert other_captured == []  # the other host was never contacted


def test_stream_redirect_is_refused(serve_once):
    redirect = b"HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:9/x\r\nContent-Length: 0\r\n\r\n"
    base_url, _ = serve_once(redirect)
    with pytest.raises(APIStatusError) as e:
        list(chat_stream(MESSAGES, "m", base_url=base_url, api_key="sk-secret"))
    assert e.value.status == 302


def test_lone_cr_event_arrives_before_the_server_sends_more(serve_once):
    # One complete event ending in \r\r, then the server goes quiet with the stream still open.
    base_url, _ = serve_once(sse_response(b'data: {"choices":[]}\r\r', content_length=1000), delay=2)
    events = iter_sse_data(chat_stream(MESSAGES, "m", base_url=base_url, api_key="k", timeout=0.5))
    assert next(events) == '{"choices":[]}'  # must not wait for a \n that never comes
    events.close()


def test_closing_releases_the_connection_after_an_early_break(serve_once):
    body = b'data: {"choices":[]}\n\ndata: {"choices":[]}\n\n'
    base_url, _ = serve_once(sse_response(body, content_length=1000), delay=2)
    with closing(chat_stream(MESSAGES, "m", base_url=base_url, api_key="k")) as lines:
        events = iter_sse_data(lines)  # kept in a variable, so the break alone closes nothing
        for _ in events:
            break
    assert inspect.getgeneratorstate(lines) == inspect.GEN_CLOSED


def test_error_response_is_released_even_if_its_body_cannot_be_read():
    # A 503 whose body stops halfway: reading it times out. The caller keeps the
    # exception (say, to log it); the connection must still be closed.
    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    srv.listen(1)
    closed = []

    def run():
        conn, _ = srv.accept()
        request = b""
        while not request.endswith(b'"stream": false}'):  # read the whole request, body included
            request += conn.recv(65536)
        conn.sendall(b'HTTP/1.1 503 Busy\r\nContent-Length: 500\r\n\r\n{"err')
        conn.settimeout(2)
        try:
            closed.append(conn.recv(1) == b"")
        except (socket.timeout, ConnectionResetError) as e:
            closed.append(isinstance(e, ConnectionResetError))
        conn.close()
        srv.close()

    worker = threading.Thread(target=run, daemon=True)
    worker.start()
    with pytest.raises(InternalServerError) as e:
        call(f"http://127.0.0.1:{srv.getsockname()[1]}", timeout=0.3)
    worker.join()
    assert closed == [True]
    assert e.value.status == 503


@pytest.mark.parametrize("base_url", ["openrouter.ai/api/v1", "file:///tmp"])  # a typo, and a local file read
def test_base_url_must_be_http_or_https(base_url):
    with pytest.raises(ConfigError, match="http:// or https://"):
        chat(MESSAGES, "m", base_url=base_url, api_key="k")
    with pytest.raises(ConfigError):
        chat_stream(MESSAGES, "m", base_url=base_url, api_key="k")  # on the call, before iterating


@pytest.mark.parametrize("max_retries", [-1, True, 1.5])
def test_a_client_rejects_an_invalid_retry_count(max_retries):
    from agent.model.client import Client
    with pytest.raises(ValueError, match="max_retries"):
        Client(max_retries=max_retries)


def test_a_proxy_set_on_the_machine_is_not_used_for_the_tests_own_servers():
    # agent/http.py reads the proxy variables as it is imported, so this takes a pytest that starts with one set.
    env = {**os.environ, "http_proxy": "http://127.0.0.1:9"}  # nothing listens on port 9
    one = f"{__file__}::test_success_and_request_shape"
    result = subprocess.run([sys.executable, "-m", "pytest", "-q", "-p", "no:cacheprovider", one],
                            env=env, capture_output=True, text=True, timeout=60)
    assert result.returncode == 0, result.stdout
