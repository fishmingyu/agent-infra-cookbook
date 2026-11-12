"""Live book bridge checks use a local API; no model key or external network."""

from functools import partial
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import shutil
import subprocess
import threading
import urllib.error
import urllib.request

import pytest

from scripts.book_request import RequestHandler, validate_request


def start(handler):
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, kwargs={"poll_interval": 0.01}, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{server.server_port}"


@pytest.fixture
def endpoints(tmp_path):
    observed = []

    class API(BaseHTTPRequestHandler):
        def do_POST(self):
            body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            observed.append((self.path, body, self.headers.get("Authorization")))
            if body["model"] == "truncated":
                text = json.dumps({"choices": [{"delta": {
                    "content": self.headers["Authorization"] + " partial"}}]})
                payload = ("data: " + text + "\n").encode()
                self.send_response(200)
                self.send_header("Content-Type", "text/event-stream")
                self.send_header("Content-Length", str(len(payload) + 20))
                self.end_headers()
                self.wfile.write(payload)
                return
            if body["model"] == "refused":
                self.send_response(429)
                self.send_header("Content-Type", "application/json")
                self.end_headers()
                self.wfile.write(b'{"error":{"message":"slow down"}}')
                return
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream" if body["stream"] else "application/json")
            self.end_headers()
            content = self.headers.get("Authorization") if body["model"].startswith("credential-echo") else "hello"
            if body["stream"]:
                deltas = [{"content": content}] if body["model"].startswith("credential-echo") else [
                    {"content": "hel"}, {"content": "lo"}]
                for delta in deltas:
                    event = json.dumps({"choices": [{"index": 0, "delta": delta}]})
                    if body["model"] == "credential-echo-multiline":
                        event = event.replace('{"choices": ', '{"choices":\ndata: ', 1)
                    self.wfile.write(("data: " + event + "\n\n").encode())
                self.wfile.write(b'data: {"choices":[],"usage":{"prompt_tokens":12,"completion_tokens":2}}\n\n')
                if body["model"] != "cutoff":
                    self.wfile.write(b'data: [DONE]\n\n')
            else:
                self.wfile.write(json.dumps({"choices": [{"message": {"role": "assistant", "content": content},
                    "finish_reason": "stop"}], "usage": {"prompt_tokens": 12, "completion_tokens": 2}}).encode())

        def log_message(self, *args):
            pass

    class QuietBridge(RequestHandler):
        def log_message(self, *args):
            pass

    api, api_url = start(API)
    bridge, bridge_url = start(partial(QuietBridge, directory=str(tmp_path)))
    try:
        yield api_url, bridge_url, observed
    finally:
        for server in (bridge, api):
            server.shutdown()
            server.server_close()


def post(bridge, data, origin=None, host=None):
    headers = {"Content-Type": "application/json", "Origin": origin or bridge}
    if host:
        headers["Host"] = host
    request = urllib.request.Request(bridge + "/api/request", data=json.dumps(data).encode(), headers=headers)
    with urllib.request.urlopen(request, timeout=10) as response:
        return [json.loads(line) for line in response]


@pytest.mark.parametrize("stream", [False, True])
def test_actual_request_and_raw_response_are_inspectable(endpoints, stream):
    api, bridge, observed = endpoints
    body = {"model": "test", "messages": [{"role": "user", "content": "hello"}], "stream": stream}
    events = post(bridge, {"base_url": api, "api_key": "secret-test-key", "body": body})
    sent = next(event for event in events if event["type"] == "request")
    assert sent["body"] == observed[0][1]
    assert observed[0][2] == "Bearer secret-test-key"
    assert sent["url"] == api + "/chat/completions"
    assert "secret-test-key" not in json.dumps(events)
    assert next(event for event in events if event["type"] == "http")["status"] == 200
    assert events[-1]["type"] == "done"
    if stream:
        raw = "\n".join(event["text"] for event in events if event["type"] == "sse")
        assert '"hel"' in raw and '"lo"' in raw and "[DONE]" in raw
        assert sent["body"]["stream_options"] == {"include_usage": True}
    else:
        raw = next(event for event in events if event["type"] == "raw")["text"]
        assert json.loads(raw)["choices"][0]["message"]["content"] == "hello"
        assert "temperature" not in sent["body"]


def test_provider_errors_keep_the_raw_body_without_retry(endpoints):
    api, bridge, observed = endpoints
    events = post(bridge, {"base_url": api, "api_key": "secret-test-key", "body": {
        "model": "refused", "messages": [{"role": "user", "content": "hello"}], "stream": False}})
    assert events[-1]["type"] == "error"
    assert next(event for event in events if event["type"] == "http")["status"] == 429
    assert "slow down" in next(event for event in events if event["type"] == "raw")["text"]
    assert len(observed) == 1


@pytest.mark.parametrize("stream", [False, True])
@pytest.mark.parametrize("key", ["plain-test-key", r"test\escaped", 'test"quoted', "clé-key", "done", "type",
                                 "choices", "data"])
def test_credentials_are_redacted_without_changing_event_envelopes(endpoints, stream, key):
    api, bridge, observed = endpoints
    events = post(bridge, {"base_url": api, "api_key": key, "body": {
        "model": "credential-echo", "messages": [{"role": "user", "content": key}], "stream": stream}})
    assert observed[0][2] == "Bearer " + key
    assert events[0]["type"] == "request" and events[-1]["type"] == "done"
    assert events[0]["body"]["messages"][0]["content"] == "[redacted]"
    if stream:
        text = next(e["text"] for e in events if e["type"] == "sse" and '"delta"' in e["text"])
        echoed = json.loads(text.removeprefix("data: "))["choices"][0]["delta"]["content"]
    else:
        text = next(e["text"] for e in events if e["type"] == "raw")
        echoed = json.loads(text)["choices"][0]["message"]["content"]
    assert echoed == "Bearer [redacted]"


def test_multiline_sse_redaction_preserves_provider_members_and_framing(endpoints):
    api, bridge, _ = endpoints
    events = post(bridge, {"base_url": api, "api_key": "choices", "body": {
        "model": "credential-echo-multiline", "messages": [{"role": "user", "content": "hello"}], "stream": True}})
    text = next(e["text"] for e in events if e["type"] == "sse" and '"delta"' in e["text"])
    assert text.startswith("data:")
    assert json.loads(text[5:])["choices"][0]["delta"]["content"] == "Bearer [redacted]"
    assert events[-1]["type"] == "done"


def test_truncated_stream_retains_and_redacts_data_before_terminal_error(endpoints):
    api, bridge, _ = endpoints
    events = post(bridge, {"base_url": api, "api_key": "secret-test-key", "body": {
        "model": "truncated", "messages": [{"role": "user", "content": "hello"}], "stream": True}})
    text = next(e["text"] for e in events if e["type"] == "sse" and '"delta"' in e["text"])
    assert json.loads(text[5:])["choices"][0]["delta"]["content"] == "Bearer [redacted] partial"
    assert "secret-test-key" not in json.dumps(events)
    assert events[-1]["type"] == "error"
    assert not any(e["type"] == "done" for e in events)


def test_environment_credentials_are_normalized_before_inspection(endpoints, monkeypatch):
    from scripts.book_request import PROVIDERS
    api, bridge, observed = endpoints
    monkeypatch.setitem(PROVIDERS, api, "BOOK_TEST_KEY")
    monkeypatch.setenv("BOOK_TEST_KEY", " server-secret ")
    events = post(bridge, {"base_url": api, "body": {
        "model": "credential-echo", "messages": [{"role": "user", "content": "hello"}], "stream": False}})
    assert observed[0][2] == "Bearer server-secret"
    assert "server-secret" not in json.dumps(events)
    assert events[-1]["type"] == "done"


def test_another_origin_cannot_use_server_credentials(endpoints):
    api, bridge, observed = endpoints
    with pytest.raises(urllib.error.HTTPError) as caught:
        post(bridge, {}, origin="https://other.example")
    assert caught.value.code == 403 and observed == []


@pytest.mark.parametrize("hostname", ["127.0.0.1", "localhost"])
def test_forwarded_loopback_port_can_send(endpoints, hostname):
    api, bridge, observed = endpoints
    port = 18765 if not bridge.endswith(":18765") else 18766
    host = f"{hostname}:{port}"
    events = post(bridge, {"base_url": api, "api_key": "test-key", "body": {
        "model": "test", "messages": [{"role": "user", "content": "hi"}], "stream": False}},
        origin=f"http://{host}", host=host)
    assert events[-1]["type"] == "done" and len(observed) == 1


@pytest.mark.parametrize("host", ["other.example:18765", "127.0.0.1:invalid", "127.0.0.1:99999"])
def test_only_a_valid_loopback_host_can_use_the_bridge(endpoints, host):
    _, bridge, observed = endpoints
    with pytest.raises(urllib.error.HTTPError) as caught:
        post(bridge, {}, origin=f"http://{host}", host=host)
    assert caught.value.code == 403 and observed == []


def test_forwarded_host_still_requires_its_exact_origin(endpoints):
    _, bridge, observed = endpoints
    with pytest.raises(urllib.error.HTTPError) as caught:
        post(bridge, {}, origin="http://127.0.0.1:18766", host="127.0.0.1:18765")
    assert caught.value.code == 403 and observed == []


@pytest.mark.parametrize("key", ["\u4e2d\u6587", "test\nkey", "test\rkey"])
def test_invalid_header_key_is_rejected_before_dispatch(endpoints, key):
    api, bridge, observed = endpoints
    with pytest.raises(urllib.error.HTTPError) as caught:
        post(bridge, {"base_url": api, "api_key": key, "body": {
            "model": "test", "messages": [{"role": "user", "content": "hi"}], "stream": False}})
    assert caught.value.code == 400
    assert "API key" in json.load(caught.value)["error"]
    assert observed == []


def test_invalid_request_target_still_emits_a_terminal_error(endpoints):
    api, bridge, observed = endpoints
    events = post(bridge, {"base_url": api + "/\u4e2d\u6587", "api_key": "test-key", "body": {
        "model": "test", "messages": [{"role": "user", "content": "hi"}], "stream": False}})
    assert events[-1]["type"] == "error"
    assert not any(event["type"] == "done" for event in events)
    assert observed == []


@pytest.mark.parametrize("options", [[1], "abc", 1])
def test_invalid_stream_options_are_rejected_before_dispatch(endpoints, options):
    api, bridge, observed = endpoints
    with pytest.raises(urllib.error.HTTPError) as caught:
        post(bridge, {"base_url": api, "api_key": "test-key", "body": {
            "model": "test", "messages": [{"role": "user", "content": "hi"}],
            "stream": True, "stream_options": options}})
    assert caught.value.code == 400
    assert "stream_options" in json.load(caught.value)["error"]
    assert observed == []


def test_no_conversation_history_or_remote_plaintext_endpoint():
    with pytest.raises(ValueError):
        validate_request({"base_url": "http://remote.example/v1", "body": {}})
    with pytest.raises(ValueError):
        validate_request({"base_url": "https://api.deepseek.com", "api_key": "test", "body": {
            "model": "test", "messages": [{"role": "assistant", "content": "prior answer"}], "stream": False}})


def test_a_server_key_is_only_used_for_its_exact_provider(monkeypatch):
    monkeypatch.setenv("DEEPSEEK_API_KEY", "server-secret")
    body = {"model": "test", "messages": [{"role": "user", "content": "hi"}], "stream": False}
    assert validate_request({"base_url": "https://api.deepseek.com", "body": body})[1] == "server-secret"
    with pytest.raises(ValueError, match="API key"):
        validate_request({"base_url": "https://other.example", "body": body})


def test_a_cut_off_stream_is_not_reported_as_complete(endpoints):
    api, bridge, _ = endpoints
    events = post(bridge, {"base_url": api, "body": {
        "model": "cutoff", "messages": [{"role": "user", "content": "hi"}], "stream": True}})
    assert events[-1]["type"] == "error"
    assert events[-1]["error_type"] == "IncompleteStream"
    assert not any(event["type"] == "done" for event in events)
    assert any(event["type"] == "sse" and "hel" in event["text"] for event in events)


@pytest.mark.skipif(shutil.which("node") is None, reason="Node.js checks browser request construction")
def test_browser_request_contracts():
    root = Path(__file__).resolve().parents[1]
    result = subprocess.run(["node", "--test", "tests/book_request.test.mjs"], cwd=root,
                            capture_output=True, text=True, timeout=30)
    assert result.returncode == 0, result.stdout + result.stderr


def test_json_mode_requires_an_instruction_before_using_the_provider():
    data = {"base_url": "https://example.com/v1", "api_key": "test-key", "body": {
        "model": "test", "stream": False, "response_format": {"type": "json_object"},
        "messages": [{"role": "user", "content": "Explain HTTP."}]}}
    with pytest.raises(ValueError, match="JSON mode needs"):
        validate_request(data)
    data["body"]["messages"].insert(0, {"role": "system", "content": "Return JSON."})
    assert validate_request(data)[2] == data["body"]


def test_preview_assets_are_not_cached(endpoints, tmp_path):
    _, bridge, _ = endpoints
    (tmp_path / "asset.mjs").write_text("export const version = 1;", encoding="utf-8")
    with urllib.request.urlopen(bridge + "/asset.mjs") as response:
        assert response.headers["Cache-Control"] == "no-store"
        assert response.read() == b"export const version = 1;"
