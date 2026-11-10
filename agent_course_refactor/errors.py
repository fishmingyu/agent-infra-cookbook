"""Provided.

Shared errors for configuration, HTTP, response parsing and the agent loop.

Invalid arguments raise TypeError or ValueError instead.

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
    ├── MaxTurnsExceeded          the model request budget was exhausted
    ├── ContextLimitExceeded      the request did not fit the model's context window
    └── Cancelled                 the run's `cancel` event was set
"""

import json


class APIError(Exception):
    """Base class for everything that can go wrong while talking to the API.

    `partial` holds response fields recovered before parsing or streaming failed;
    when no answer could be parsed, it may contain only usage. An error that stops
    a run carries that run, with its history and usage so far, as `run`.
    Explicit partial usage, including None for a truncated HTTP error excerpt,
    is not a complete accounting record even when the body prefix parses as JSON.
    """

    partial: dict | None = None
    run = None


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
    """The agent could not complete its task; `run` is the run it stopped, as for APIError."""

    run = None


class MaxTurnsExceeded(AgentError):
    """The model did not finish within the configured number of requests; `pending_calls` were not run."""

    def __init__(self, max_turns: int, *, pending_calls: list[dict] | None = None):
        super().__init__(f"agent did not finish within {max_turns} model turns")
        self.pending_calls = pending_calls if pending_calls is not None else []


class TokenBudgetExceeded(AgentError):
    """A model request does not fit its run-local Budget or its shared TokenLedger allowance."""


class Cancelled(AgentError):
    """The run's `cancel` event was set, as another thread does to stop it; see `run_agent()`."""


class Paused(AgentError):
    """Durable work awaits a trusted external decision; inspect its session and resume after resolution."""


class ContextLimitExceeded(AgentError):
    """The API refused a request that is larger than the model's context window.

    `requested` and `window` hold the token counts the error message states,
    or None. A session run compacts and sends the refused request once more; this is
    raised when that is not possible or is refused too. The provider's error is the cause.
    """

    def __init__(self, message: str, *, requested: int | None = None, window: int | None = None):
        super().__init__(message)
        self.requested, self.window = requested, window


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
