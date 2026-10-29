"""HTTP plumbing shared by the model client, the web tools and MCP: one identity, no redirects, one error map."""

from contextlib import contextmanager
import http.client
import urllib.error
import urllib.request

from agent.errors import APIConnectionError, APITimeoutError, status_error

USER_AGENT = "agent-infra-cookbook/0.1.0"


class _NoRedirects(urllib.request.HTTPRedirectHandler):
    """Refuse all redirects to avoid forwarding Authorization or changing the request method."""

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


opener = urllib.request.build_opener(_NoRedirects)  # for requests that carry credentials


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
