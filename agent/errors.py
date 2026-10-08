"""Every exception the `agent` package raises.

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
    """The server answered with an error: an HTTP error status, or an `error` object in the body."""

    def __init__(self, status: int, body: str):
        """`body` is the raw response text; `message` is the readable part of it."""
        self.status = status
        self.body = body
        self.message = _message_from(body)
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


def status_error(status: int, body: str) -> APIStatusError:
    """Pick the most specific subclass for a status code."""
    if status == 401:
        return AuthenticationError(status, body)
    if status == 429:
        return RateLimitError(status, body)
    if status >= 500:
        return InternalServerError(status, body)
    return APIStatusError(status, body)
