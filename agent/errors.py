"""Shared errors for configuration, HTTP, response parsing and the agent loop.

A misused argument raises the usual TypeError instead.

    APIError
    ├── ConfigError               missing or invalid startup settings
    ├── APIConnectionError        no usable response (DNS, refused, dropped)
    │   └── APITimeoutError
    ├── APIStatusError            the server answered with an error
    │   ├── AuthenticationError   401
    │   ├── RateLimitError        429
    │   └── InternalServerError   5xx
    └── ExtractionError           response text we could not parse

    AgentError                    the model stopped without completing the task
    └── MaxTurnsExceeded          the model request budget was exhausted
"""

import http.client
import json
import urllib.error
from contextlib import contextmanager


class APIError(Exception):
    """Base class for everything that can go wrong while talking to the API.

    `run_agent()` attaches completed history to `messages` and the usage of
    every response it received to `usage` on failure.
    `partial` holds response fields recovered before parsing or streaming failed;
    when no answer could be parsed, it may contain only usage.
    """

    messages: list[dict] | None = None
    usage: list[dict | None] | None = None
    partial: dict | None = None


class ConfigError(APIError):
    """A required setting is missing or the startup configuration is invalid."""


class APIConnectionError(APIError):
    """No usable response: DNS failure, refused or dropped connection."""


class APITimeoutError(APIConnectionError):
    """The server did not answer within `timeout`."""


class APIStatusError(APIError):
    """The server answered with an error: an HTTP error status, or an `error` object in the body."""

    def __init__(self, status: int, body: str, message: str | None = None, headers=None):
        """`body` is the raw response text; `message` is the readable part of it,
        taken from `body` unless given. `headers` maps lower-case names to values."""
        self.status = status
        self.body = body
        self.headers = {name.lower(): value for name, value in (headers or {}).items()}
        self.message = message or _message_from(body)
        super().__init__(f"HTTP {status}: {self.message}")


class AuthenticationError(APIStatusError):
    pass


class RateLimitError(APIStatusError):
    pass


class InternalServerError(APIStatusError):
    pass


class ExtractionError(APIError):
    """The response arrived but its body could not be parsed."""


class AgentError(Exception):
    """The response was parsed, but the agent could not complete its task.

    `run_agent()` attaches completed history to `messages` and the usage of
    every response it received to `usage` on failure.
    """

    messages: list[dict] | None = None
    usage: list[dict | None] | None = None


class MaxTurnsExceeded(AgentError):
    """The model did not finish within the configured number of requests.

    `messages` is completed history; `pending_calls` holds unexecuted calls.
    """

    def __init__(self, messages: list[dict], max_turns: int, *, pending_calls: list[dict] | None = None):
        super().__init__(f"agent did not finish within {max_turns} model turns")
        self.messages = messages
        self.pending_calls = pending_calls if pending_calls is not None else []


@contextmanager
def translate_errors(*, max_error_bytes: int | None = None):
    """Map shared urllib / HTTP failures to the APIError hierarchy.

    HTTPError is a URLError, and URLError and TimeoutError are OSErrors,
    so the more specific exceptions must be handled first.
    """
    try:
        yield
    except urllib.error.HTTPError as e:
        try:
            raw = e.read() if max_error_bytes is None else e.read(max_error_bytes)
            body = raw.decode("utf-8", errors="replace")
        except (OSError, http.client.HTTPException):
            body = ""  # the error body itself could not be read; the status code is still useful
        finally:
            e.close()  # the exception we raise still refers to `e`; do not let it hold the connection
        raise status_error(e.code, body, headers=e.headers) from None
    except urllib.error.URLError as e:
        if isinstance(e.reason, TimeoutError):
            raise APITimeoutError(f"connect timed out: {e.reason}") from e
        raise APIConnectionError(f"cannot connect: {e.reason}") from e
    except TimeoutError as e:
        raise APITimeoutError(f"read timed out: {e}") from e
    except (OSError, http.client.HTTPException) as e:
        raise APIConnectionError(f"connection failed: {e!r}") from e


def _message_from(body: str) -> str:
    """`error.message` if `body` is a JSON error object, else the body itself."""
    try:
        error = json.loads(body).get("error")
    except (ValueError, AttributeError, RecursionError):
        return body
    if isinstance(error, dict) and isinstance(error.get("message"), str):
        return error["message"]
    return body


def status_error(status: int, body: str, message: str | None = None, headers=None) -> APIStatusError:
    """Pick the most specific subclass for a status code."""
    if status == 401:
        cls = AuthenticationError
    elif status == 429:
        cls = RateLimitError
    elif status >= 500:
        cls = InternalServerError
    else:
        cls = APIStatusError
    return cls(status, body, message, headers)
