import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from agent.tools.web import private_addresses_allowed


@pytest.fixture(autouse=True)
def no_host_proxy(monkeypatch):
    """Tests see no proxy of the machine running them; those about a parent proxy set one."""
    for name in ("HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY"):
        monkeypatch.delenv(name, raising=False)
        monkeypatch.delenv(name.lower(), raising=False)


@pytest.fixture(autouse=True)
def no_window_lookup(monkeypatch):
    """Runs never ask the network for model limits; tests about the lookup replace this."""
    from agent.model.client import ModelLimits
    monkeypatch.setattr("agent.model.client.model_limits", lambda *args, **kwargs: ModelLimits())


@pytest.fixture
def web():
    routes, requests = {}, []

    class Handler(BaseHTTPRequestHandler):
        def do_GET(self):
            requests.append((self.path, dict(self.headers)))
            body, headers, status, delay = routes[self.path]
            time.sleep(delay)
            self.send_response(status)
            for key, value in headers.items():
                self.send_header(key, value)
            if "Content-Length" not in headers:
                self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass  # timeout / size-limit tests deliberately close early

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    server.daemon_threads = False  # server_close must also wait for timed-out requests
    worker = threading.Thread(target=lambda: server.serve_forever(poll_interval=0.01), daemon=True)
    worker.start()
    try:
        with private_addresses_allowed():  # the fixture server listens on 127.0.0.1
            yield f"http://127.0.0.1:{server.server_port}", routes, requests
    finally:
        server.shutdown()
        server.server_close()
        worker.join()
