"""Retries with backoff, against a local server that answers in turn."""

import json
import logging
import socket
import threading
from contextlib import closing

import pytest

from agent.model.client import chat, chat_stream
from agent.errors import APIConnectionError, APIStatusError, InternalServerError, RateLimitError
from agent.model.stream import iter_sse_data

MESSAGES = [{"role": "user", "content": "hi"}]
OK = b'{"choices":[{"message":{"role":"assistant","content":"ok"},"finish_reason":"stop"}]}'


def http(status, body=b"{}", headers=(), content_type="application/json"):
    lines = [f"HTTP/1.1 {status}", f"Content-Type: {content_type}", f"Content-Length: {len(body)}", *headers]
    return ("\r\n".join(lines) + "\r\n\r\n").encode() + body


def error(status, message, limit_source):
    body = {"error": {"code": int(status.split()[0]), "message": message, "metadata": {"limit_source": limit_source}}}
    return http(status, json.dumps(body).encode())


def serve(*replies):
    """Answer successive connections with `replies`; None closes the connection without answering."""
    server = socket.socket()
    server.bind(("127.0.0.1", 0))
    server.listen(len(replies))
    served = []

    def run():
        for reply in replies:
            conn, _ = server.accept()
            request = b""
            while b"\r\n\r\n" not in request:
                request += conn.recv(65536)
            head, body = request.split(b"\r\n\r\n", 1)
            length = int(next(l for l in head.split(b"\r\n") if l.lower().startswith(b"content-length")).split(b":")[1])
            while len(body) < length:
                body += conn.recv(65536)
            served.append(head.split(b"\r\n")[0].decode())
            if reply is not None:
                conn.sendall(reply)
            conn.close()
        server.close()

    threading.Thread(target=run, daemon=True).start()
    return f"http://127.0.0.1:{server.getsockname()[1]}", served


@pytest.fixture
def sleeps(monkeypatch):
    waited = []
    monkeypatch.setattr("agent.model.client._sleep", waited.append)
    monkeypatch.setattr("agent.model.client.random", lambda: 0.0)  # no jitter: exact delays
    return waited


def call(base_url, **options):
    return chat(MESSAGES, "m", base_url=base_url, api_key="k", **options)


# ---- retries ----

def test_server_errors_are_retried_with_exponential_backoff(sleeps):
    base_url, served = serve(http("503 Busy"), http("502 Bad Gateway"), http("200 OK", OK))
    assert call(base_url) == OK.decode()
    assert len(served) == 3
    assert sleeps == [0.5, 1.0]


def test_retries_stop_after_max_retries(sleeps):
    base_url, served = serve(http("503 Busy"), http("503 Busy"), http("503 Busy"))
    with pytest.raises(InternalServerError):
        call(base_url, max_retries=2)
    assert len(served) == 3 and sleeps == [0.5, 1.0]


def test_no_retries_when_max_retries_is_zero(sleeps):
    base_url, served = serve(http("503 Busy"))
    with pytest.raises(InternalServerError):
        call(base_url, max_retries=0)
    assert len(served) == 1 and sleeps == []


@pytest.mark.parametrize("status", ["400 Bad Request", "401 Unauthorized", "404 Not Found"])
def test_client_errors_are_not_retried(status, sleeps):
    base_url, served = serve(http(status))
    with pytest.raises(APIStatusError):
        call(base_url)
    assert len(served) == 1 and sleeps == []


@pytest.mark.parametrize("header, delay", [
    ("Retry-After: 3", 3.0),
    ("retry-after-ms: 1500", 1.5),
    ("Retry-After: 999", 0.5),  # longer than two minutes: back off as usual
])
def test_retry_after_is_honoured(header, delay, sleeps):
    base_url, _ = serve(http("429 Too Many Requests", headers=[header]), http("200 OK", OK))
    assert call(base_url) == OK.decode()
    assert sleeps == [delay]


@pytest.mark.parametrize("status, header, retried", [
    ("503 Busy", "x-should-retry: false", False),
    ("400 Bad Request", "x-should-retry: true", True),
])
def test_x_should_retry_overrides_the_status(status, header, retried, sleeps):
    replies = [http(status, headers=[header])] + ([http("200 OK", OK)] if retried else [])
    base_url, served = serve(*replies)
    if retried:
        assert call(base_url) == OK.decode()
    else:
        with pytest.raises(APIStatusError):
            call(base_url)
    assert len(served) == len(replies)


def test_jitter_shortens_the_wait_by_up_to_a_quarter(monkeypatch):
    waited = []
    monkeypatch.setattr("agent.model.client._sleep", waited.append)
    monkeypatch.setattr("agent.model.client.random", lambda: 1.0)
    base_url, _ = serve(http("503 Busy"), http("200 OK", OK))
    call(base_url)
    assert waited == [0.375]


def test_dropped_connections_are_retried(sleeps):
    base_url, served = serve(None, http("200 OK", OK))
    assert call(base_url) == OK.decode()
    assert len(served) == 2


def test_status_errors_keep_their_headers(sleeps):
    base_url, _ = serve(http("400 Bad Request", headers=["X-Request-Id: req-1"]))
    with pytest.raises(APIStatusError) as e:
        call(base_url)
    assert e.value.headers["x-request-id"] == "req-1"


def test_retries_are_logged(sleeps, caplog):
    base_url, _ = serve(http("503 Busy"), http("200 OK", OK))
    with caplog.at_level(logging.WARNING, logger="agent"):
        call(base_url)
    assert "503" in caplog.text and "retrying in 0.5s" in caplog.text


# ---- streaming ----

SSE = b'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n'


def test_a_stream_is_retried_before_it_starts(sleeps):
    base_url, served = serve(http("503 Busy"), http("200 OK", SSE, content_type="text/event-stream"))
    with closing(chat_stream(MESSAGES, "m", base_url=base_url, api_key="k")) as lines:
        assert len(list(iter_sse_data(lines))) == 1
    assert len(served) == 2


def test_a_stream_is_not_retried_once_it_has_started(sleeps):
    partial = http("200 OK", b"data: {}\n\n", content_type="text/event-stream").replace(
        b"Content-Length: 10", b"Content-Length: 500")
    base_url, served = serve(partial)
    with pytest.raises(APIConnectionError), closing(chat_stream(MESSAGES, "m", base_url=base_url, api_key="k")) as lines:
        list(lines)
    assert len(served) == 1  # text already handed out cannot be taken back


# ---- what is not retried ----

def test_rate_limits_raise_once_the_retries_run_out(sleeps):
    limited = http("429 Too Many Requests")
    base_url, served = serve(limited, limited, limited)
    with pytest.raises(RateLimitError):
        call(base_url, max_retries=2)
    assert len(served) == 3 and sleeps == [0.5, 1.0]


@pytest.mark.parametrize("status, limit_source", [
    ("402 Payment Required", "openrouter_credits"),
    ("403 Forbidden", "openrouter_key_limit"),
])
def test_spent_credits_and_budgets_raise_at_once(status, limit_source, sleeps):
    base_url, served = serve(error(status, "Limit reached", limit_source))
    with pytest.raises(APIStatusError) as e:
        call(base_url)
    assert e.value.status == int(status.split()[0])
    assert len(served) == 1 and sleeps == []
