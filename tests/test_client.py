"""Talk to a fake server on localhost to check how each failure is reported."""

import socket
import threading
import time

import pytest

from agent.client import chat, chat_stream
from agent.errors import (
    APIConnectionError,
    APIStatusError,
    APITimeoutError,
    AuthenticationError,
    ExtractionError,
    InternalServerError,
    RateLimitError,
)

MESSAGES = [{"role": "user", "content": "hi"}]


def serve_once(reply: bytes = b"", delay: float = 0) -> tuple[str, list[bytes]]:
    """Accept one connection, send `reply`, wait `delay`, close. Returns base_url and the captured request."""
    srv = socket.socket()
    srv.bind(("127.0.0.1", 0))
    srv.listen(1)
    captured: list[bytes] = []

    def run():
        conn, _ = srv.accept()
        captured.append(conn.recv(65536))
        conn.sendall(reply)
        time.sleep(delay)
        conn.close()
        srv.close()

    threading.Thread(target=run, daemon=True).start()
    return f"http://127.0.0.1:{srv.getsockname()[1]}/api/v1/", captured


def response(status: str, body: bytes, content_length: int | None = None, content_type: str = "application/json") -> bytes:
    length = len(body) if content_length is None else content_length
    return f"HTTP/1.1 {status}\r\nContent-Type: {content_type}\r\nContent-Length: {length}\r\n\r\n".encode() + body


def sse_response(body: bytes, content_length: int | None = None) -> bytes:
    return response("200 OK", body, content_length, content_type="text/event-stream")


def call(base_url, timeout=5.0):
    return chat(MESSAGES, "m", base_url=base_url, api_key="k", timeout=timeout)


def test_success_and_request_shape():
    base_url, captured = serve_once(response("200 OK", b'{"ok":true}'))
    assert call(base_url) == '{"ok":true}'
    head = captured[0].decode()
    assert head.startswith("POST /api/v1/chat/completions HTTP/1.1")  # trailing slash stripped
    assert "User-Agent: agent-infra-cookbook/" in head


@pytest.mark.parametrize(
    "status, cls",
    [
        ("401 Unauthorized", AuthenticationError),
        ("429 Too Many Requests", RateLimitError),
        ("503 Service Unavailable", InternalServerError),
        ("400 Bad Request", APIStatusError),
    ],
)
def test_http_error_status(status, cls):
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


def test_timeout_waiting_for_headers():
    base_url, _ = serve_once(delay=1)
    with pytest.raises(APITimeoutError):
        call(base_url, timeout=0.2)


def test_stream_timeout_mid_body():
    base_url, _ = serve_once(sse_response(b"data: partial\n", content_length=1000), delay=1)
    lines = chat_stream(MESSAGES, "m", base_url=base_url, api_key="k", timeout=0.2)
    assert next(lines) == "data: partial"
    with pytest.raises(APITimeoutError):
        next(lines)


def test_stream_dropped_mid_body():
    base_url, _ = serve_once(sse_response(b"data: partial\n", content_length=1000))
    with pytest.raises(APIConnectionError):
        list(chat_stream(MESSAGES, "m", base_url=base_url, api_key="k"))


def test_stream_gets_json_error_instead_of_sse():
    base_url, _ = serve_once(response("200 OK", b'{"error":{"message":"model not found","code":404}}'))
    with pytest.raises(APIStatusError) as e:
        list(chat_stream(MESSAGES, "m", base_url=base_url, api_key="k"))
    assert e.value.status == 404


def test_stream_gets_html_instead_of_sse():
    base_url, _ = serve_once(response("200 OK", b"<html>Bad Gateway</html>", content_type="text/html"))
    with pytest.raises(ExtractionError):
        list(chat_stream(MESSAGES, "m", base_url=base_url, api_key="k"))


def test_invalid_utf8():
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


def test_api_key_whitespace_is_stripped():
    base_url, captured = serve_once(response("200 OK", b"{}"))
    chat(MESSAGES, "m", base_url=base_url, api_key=" sk-abc\r\n")
    assert "Authorization: Bearer sk-abc\r\n" in captured[0].decode()


def test_error_body_cut_short_still_reports_status():
    base_url, _ = serve_once(response("503 Service Unavailable", b'{"err', content_length=500))
    with pytest.raises(InternalServerError) as e:
        call(base_url)
    assert e.value.status == 503
