"""Provided.

HTTP plumbing shared by the model client, the web tools and MCP: one identity, no redirects, one error map."""

from contextlib import contextmanager
import http.client
import urllib.error
import urllib.request

from agent.errors import APIConnectionError, APITimeoutError, status_error

USER_AGENT = "agent-infra-cookbook/0.1.0"


class BoundedRequest(urllib.request.Request):
    """A request with a local error-body limit, including refused redirects; no extra HTTP header is sent."""

    def __init__(self, *args, max_error_bytes: int, **kwargs):
        super().__init__(*args, **kwargs)
        self.max_error_bytes = max_error_bytes


def _error_body(response, limit: int | None) -> tuple[str, bool]:
    raw = response.read() if limit is None else response.read(limit + 1)
    remaining = getattr(response, 'length', getattr(getattr(response, 'fp', None), 'length', None))
    complete = not remaining and (limit is None or len(raw) <= limit)
    return (raw if limit is None else raw[:limit]).decode('utf-8', errors='replace'), complete


class _NoRedirects(urllib.request.HTTPRedirectHandler):
    """Refuse all redirects to avoid forwarding Authorization or changing the request method."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        try:
            body, complete = _error_body(fp, getattr(req, 'max_error_bytes', None))
        except (OSError, http.client.HTTPException):
            body, complete = '', False
        finally:
            fp.close()
        error = status_error(code, body, f"API request was redirected to {newurl}; check the base URL. "
                                        "Redirects are not followed, so the API key is never sent elsewhere.")
        if not complete:
            error.partial = {'usage': None}
        raise error

    http_error_308 = urllib.request.HTTPRedirectHandler.http_error_302  # Python 3.10 lacks a 308 handler


opener = urllib.request.build_opener(_NoRedirects)  # for requests that carry credentials


@contextmanager
def translate_errors(*, max_error_bytes: int | None = None):
    """Map shared urllib / HTTP failures to the APIError hierarchy.

    HTTPError is a URLError, and URLError and TimeoutError are OSErrors,
    so the more specific exceptions must be handled first.
    A truncated or incomplete body is retained as an excerpt with explicit
    partial usage, so a parseable prefix cannot establish final usage.
    """
    try:
        yield
    except urllib.error.HTTPError as e:
        try:
            body, complete = _error_body(e, max_error_bytes)
        except (OSError, http.client.HTTPException):
            body, complete = '', False  # the status code is useful even without the error body
        finally:
            e.close()  # the exception we raise still refers to `e`; do not let it hold the connection
        error = status_error(e.code, body, headers=e.headers)
        if not complete:
            error.partial = {'usage': None}
        raise error from None
    except urllib.error.URLError as e:
        if isinstance(e.reason, TimeoutError):
            raise APITimeoutError(f"connect timed out: {e.reason}") from e
        raise APIConnectionError(f"cannot connect: {e.reason}") from e
    except TimeoutError as e:
        raise APITimeoutError(f"read timed out: {e}") from e
    except (OSError, http.client.HTTPException) as e:
        raise APIConnectionError(f"connection failed: {e!r}") from e
