"""Minimal chat call to an OpenRouter-style (OpenAI-compatible) API over raw HTTP.

Only the standard library is used. The response body is returned as raw text;
pulling fields out of it is the job of `agent.extract`. Every failure while
talking to the API is raised as one of the errors in `agent.errors`; passing
`stream=` yourself is a programming mistake and raises TypeError.
"""

import http.client
import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request
from contextlib import contextmanager
from typing import Iterable, Iterator

from agent.errors import APIConnectionError, APITimeoutError, ConfigError, ExtractionError, status_error
from agent.extract import check_error, parse

DEFAULT_BASE_URL = "https://openrouter.ai/api/v1"
USER_AGENT = "agent-infra-cookbook/0.1.0"


class _NoRedirects(urllib.request.HTTPRedirectHandler):
    """Refuse every redirect instead of following it.

    urllib would resend our headers, Authorization included, to whatever host
    the redirect names, and it turns the POST into a GET without a body. An API
    endpoint has no reason to redirect, so a redirect means a wrong base URL.
    """

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        try:
            body = fp.read().decode("utf-8", errors="replace")
        except (OSError, http.client.HTTPException):
            body = ""
        finally:
            fp.close()
        raise status_error(code, body, f"API request was redirected to {newurl}; check the base URL. "
                                        "Redirects are not followed, so the API key is never sent elsewhere.")

    http_error_308 = urllib.request.HTTPRedirectHandler.http_error_302  # Python 3.10 lacks a 308 handler


_opener = urllib.request.build_opener(_NoRedirects)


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
        finally:
            e.close()  # the exception we raise still refers to `e`; do not let it hold the connection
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


_LINE_END = re.compile(rb"[\r\n]")


def _split_lines(chunks: Iterable[bytes]) -> Iterator[bytes]:
    r"""Split a byte stream into lines at \n, \r\n or a lone \r, as SSE allows.

    A line is yielded as soon as its line end arrives. A \r at the end of one
    chunk followed by \n at the start of the next is a single line end.
    Splitting bytes is safe for UTF-8: \r and \n never occur inside a character.
    """
    buffer = bytearray()
    skip_lf = False  # the previous line ended with \r, so a \n right after it belongs to it
    for chunk in chunks:
        start = 0
        for match in _LINE_END.finditer(chunk):
            end = match.start()
            if skip_lf and end == start and chunk[end] == ord("\n"):
                skip_lf = False
                start = end + 1
                continue
            buffer += chunk[start:end]
            yield bytes(buffer)
            buffer.clear()
            skip_lf = chunk[end] == ord("\r")
            start = end + 1
        if start < len(chunk):
            skip_lf = False
            buffer += chunk[start:]
    if buffer:
        yield bytes(buffer)


def _build_request(messages, model, stream, base_url, api_key, params) -> urllib.request.Request:
    if "stream" in params:
        raise TypeError("do not pass stream=; use chat() or chat_stream()")
    body = {**params, "model": model, "messages": messages, "stream": stream}
    base = (base_url or os.environ.get("OPENROUTER_BASE_URL", DEFAULT_BASE_URL)).rstrip("/")
    if urllib.parse.urlsplit(base).scheme not in ("http", "https"):
        # urllib would also open file:, ftp: and data: URLs; an API lives only behind http(s).
        raise ConfigError(f"base URL must start with http:// or https://, got {base!r}")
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
    with _translate_errors(), _opener.open(req, timeout=timeout) as resp:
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

    The iterator holds the HTTP connection until it is exhausted or closed. If
    you may stop early, close it yourself; `with contextlib.closing(...)` does so
    on every way out of the block.

    `timeout` works as in `chat()`: it bounds the wait for each line, not the
    whole stream, so a long answer that keeps arriving never times out.
    """
    # Not a generator itself: a generator runs none of its body until the first
    # `next()`, which would delay errors from _build_request to the `for` loop.
    req = _build_request(messages, model, True, base_url, api_key, params)
    return _stream_lines(req, timeout)


def _stream_lines(req: urllib.request.Request, timeout: float) -> Iterator[str]:
    with _translate_errors(), _opener.open(req, timeout=timeout) as resp:
        content_type = resp.headers.get_content_type()
        if content_type != "text/event-stream":
            # Not a stream at all: most likely an error reported as plain JSON, or a proxy's HTML page.
            body = _decode(resp.read())
            try:
                check_error(parse(body), body)
            except ExtractionError:
                pass
            raise ExtractionError(f"expected text/event-stream, got {content_type}: {body[:200]}")
        # read1() returns whatever has arrived, so each line is handed on as soon as
        # its line end does, instead of waiting for a buffer to fill.
        for line in _split_lines(iter(lambda: resp.read1(65536), b"")):
            yield _decode(line)
        if resp.length:  # Content-Length promised more bytes than arrived
            raise APIConnectionError(f"connection closed with {resp.length} bytes of the body missing")

