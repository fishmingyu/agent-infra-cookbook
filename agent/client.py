"""Minimal chat call to an OpenRouter-style (OpenAI-compatible) API over raw HTTP.

Only the standard library is used. The response body is returned as raw text;
pulling fields out of it is the job of `agent.extract`. Every failure while
talking to the API is raised as one of the errors in `agent.errors`; passing
`stream=` yourself is a programming mistake and raises TypeError.
"""

import http.client
import json
import os
import urllib.error
import urllib.request
from contextlib import contextmanager
from typing import Iterator

from agent.errors import APIConnectionError, APITimeoutError, ConfigError, ExtractionError, status_error
from agent.extract import check_error, parse

DEFAULT_BASE_URL = "https://openrouter.ai/api/v1"
USER_AGENT = "agent-infra-cookbook/0.1.0"


@contextmanager
def _translate_errors():
    """Turn whatever urllib / http.client / socket raise into our own errors.

    Order matters: HTTPError is a URLError, and URLError and TimeoutError are
    both OSErrors, so the specific cases must come first.
    """
    try:
        yield
    except urllib.error.HTTPError as e:
        try:
            body = e.read().decode("utf-8", errors="replace")
        except (OSError, http.client.HTTPException):
            body = ""  # the error body itself could not be read; the status code is still useful
        raise status_error(e.code, body) from None
    except urllib.error.URLError as e:
        if isinstance(e.reason, TimeoutError):
            raise APITimeoutError(f"connect timed out: {e.reason}") from e
        raise APIConnectionError(f"cannot connect: {e.reason}") from e
    except TimeoutError as e:
        raise APITimeoutError(f"read timed out: {e}") from e
    except (OSError, http.client.HTTPException) as e:
        raise APIConnectionError(f"connection failed: {e!r}") from e


def _api_key(api_key: str | None) -> str:
    key = (api_key or os.environ.get("OPENROUTER_API_KEY") or "").strip()
    if not key:
        raise ConfigError(
            "OPENROUTER_API_KEY is not set. Put `OPENROUTER_API_KEY=sk-or-...` in .env "
            "at the repository root, or pass api_key= explicitly."
        )
    return key


def _decode(raw: bytes) -> str:
    try:
        return raw.decode("utf-8")
    except UnicodeDecodeError as e:
        raise ExtractionError(f"response is not valid UTF-8: {e}") from None


def _build_request(messages, model, stream, base_url, api_key, params) -> urllib.request.Request:
    if "stream" in params:
        raise TypeError("do not pass stream=; use chat() or chat_stream()")
    body = {**params, "model": model, "messages": messages, "stream": stream}
    base = (base_url or os.environ.get("OPENROUTER_BASE_URL", DEFAULT_BASE_URL)).rstrip("/")
    return urllib.request.Request(
        url=f"{base}/chat/completions",
        data=json.dumps(body).encode("utf-8"),
        method="POST",
        headers={
            "Authorization": f"Bearer {_api_key(api_key)}",
            "Content-Type": "application/json",
            "User-Agent": USER_AGENT,
        },
    )


def chat(
    messages: list[dict],
    model: str,
    *,
    base_url: str | None = None,
    api_key: str | None = None,
    timeout: float = 120,
    **params,
) -> str:
    """Send one chat request and return the raw response body.

    `timeout` (seconds) limits each wait on the network: connecting, and every
    single read. It is not a limit on the whole call; a server that keeps
    sending a little data in time can make a call last longer.
    """
    req = _build_request(messages, model, False, base_url, api_key, params)
    with _translate_errors(), urllib.request.urlopen(req, timeout=timeout) as resp:
        return _decode(resp.read())


def chat_stream(
    messages: list[dict],
    model: str,
    *,
    base_url: str | None = None,
    api_key: str | None = None,
    timeout: float = 120,
    **params,
) -> Iterator[str]:
    """Send a streaming chat request and return an iterator over the raw SSE lines.

    Settings are checked right away, so a missing API key fails on this call.
    The request itself is sent when you start iterating.

    `timeout` works as in `chat()`: it bounds the wait for each line, not the
    whole stream, so a long answer that keeps arriving never times out.
    """
    # Not a generator itself: a generator runs none of its body until the first
    # `next()`, which would delay errors from _build_request to the `for` loop.
    req = _build_request(messages, model, True, base_url, api_key, params)
    return _stream_lines(req, timeout)


def _stream_lines(req: urllib.request.Request, timeout: float) -> Iterator[str]:
    with _translate_errors(), urllib.request.urlopen(req, timeout=timeout) as resp:
        content_type = resp.headers.get_content_type()
        if content_type != "text/event-stream":
            # Not a stream at all: most likely an error reported as plain JSON, or a proxy's HTML page.
            body = _decode(resp.read())
            try:
                check_error(parse(body), body)
            except ExtractionError:
                pass
            raise ExtractionError(f"expected text/event-stream, got {content_type}: {body[:200]}")
        for raw in resp:
            yield _decode(raw).rstrip("\r\n")
        if resp.length:  # Content-Length promised more bytes than arrived
            raise APIConnectionError(f"connection closed with {resp.length} bytes of the body missing")
