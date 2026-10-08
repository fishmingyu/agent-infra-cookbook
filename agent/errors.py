"""Errors raised while talking to the API (a misused argument raises the usual TypeError).

    APIError
    ├── ConfigError               required setting missing (e.g. API key)
    ├── APIConnectionError        no usable response (DNS, refused, dropped)
    │   └── APITimeoutError
    ├── APIStatusError            the server answered with an error
    │   ├── AuthenticationError   401
    │   ├── RateLimitError        429
    │   └── InternalServerError   5xx
    └── ExtractionError           response text we could not parse
"""

import json


class APIError(Exception):
    """Base class for everything that can go wrong while talking to the API."""


class ConfigError(APIError):
    """A required setting, such as the API key, is missing."""


class APIConnectionError(APIError):
    """No usable response: DNS failure, refused or dropped connection."""


class APITimeoutError(APIConnectionError):
    """The server did not answer within `timeout`."""


class APIStatusError(APIError):
    """The server answered with an error: an HTTP error status, or an `error` object in the body.

    `partial` holds what was generated before a mid-response error (same shape
    as `extract_response()`), or None when nothing was.
    """

    partial: dict | None = None

    def __init__(self, status: int, body: str, message: str | None = None):
        """`body` is the raw response text; `message` is the readable part of it,
        taken from `body` unless given."""
        self.status = status
        self.body = body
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


def _message_from(body: str) -> str:
    """`error.message` if `body` is a JSON error object, else the body itself."""
    try:
        error = json.loads(body).get("error")
    except (ValueError, AttributeError, RecursionError):
        return body
    if isinstance(error, dict) and isinstance(error.get("message"), str):
        return error["message"]
    return body


def status_error(status: int, body: str, message: str | None = None) -> APIStatusError:
    """Pick the most specific subclass for a status code."""
    if status == 401:
        return AuthenticationError(status, body, message)
    if status == 429:
        return RateLimitError(status, body, message)
    if status >= 500:
        return InternalServerError(status, body, message)
    return APIStatusError(status, body, message)
