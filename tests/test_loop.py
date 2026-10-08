"""Use a local HTTP endpoint to verify the actual request/feedback protocol."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from agent import APIConnectionError, AgentError, AuthenticationError, ExtractionError, MaxTurnsExceeded, Tool, ToolRegistry, run_agent


def call(call_id, arguments):
    return {"id": call_id, "type": "function", "function": {"name": "add", "arguments": arguments}}


def reply(calls=None, content=None, finish=None):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = calls
    return json.dumps({"choices": [{"index": 0, "message": message,
        "finish_reason": finish or ("tool_calls" if calls else "stop")}], "usage": {"total_tokens": 10}})


@pytest.fixture
def endpoint():
    replies, requests = [], []

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            requests.append(json.loads(body))
            payload = replies.pop(0).encode()
            self.send_response(200)
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    worker = threading.Thread(target=lambda: server.serve_forever(poll_interval=0.01), daemon=True)
    worker.start()
    yield f"http://127.0.0.1:{server.server_port}/v1", replies, requests
    server.shutdown()
    server.server_close()
    worker.join()


def registry(function=lambda a, b: a + b):
    return ToolRegistry([Tool("add", "Add", {
        "type": "object", "properties": {"a": {"type": "number"}, "b": {"type": "number"}},
        "required": ["a", "b"],
    }, function)])


def test_http_loop_multiple_calls_then_dependent_call(endpoint):
    base, replies, requests = endpoint
    calls = [call("a", '{"a":2,"b":3}'), call("b", '{"a":4,"b":5}')]
    replies.extend([reply(calls), reply([call("c", '{"a":5,"b":9}')]), reply(content="14")])
    original = [{"role": "user", "content": "Add the two sums"}]
    result = run_agent(original, "test", registry(), base_url=base, api_key="test", max_turns=3)
    assert result.content == "14"
    assert result.turns == 3
    assert len(result.usage) == 3
    assert original == [{"role": "user", "content": "Add the two sums"}]
    assert requests[0]["tools"][0]["function"]["name"] == "add"
    assert requests[0]["stream"] is False
    assert requests[1]["messages"][1] == {"role": "assistant", "content": None, "tool_calls": calls}
    assert requests[1]["messages"][2:] == [
        {"role": "tool", "tool_call_id": "a", "content": "5"},
        {"role": "tool", "tool_call_id": "b", "content": "9"},
    ]
    assert requests[2]["messages"][-1] == {"role": "tool", "tool_call_id": "c", "content": "14"}


def test_model_can_correct_tool_error(endpoint):
    base, replies, requests = endpoint
    replies.extend([reply([call("bad", '{"a":2}')]),
                    reply([call("fixed", '{"a":2,"b":3}')]), reply(content="5")])
    result = run_agent([], "test", registry(), base_url=base, api_key="test")
    assert result.content == "5"
    assert json.loads(requests[1]["messages"][-1]["content"])["error"]["type"] == "TypeError"


def test_limit_prevents_unusable_tool_execution():
    effects = []
    def add(a, b):
        effects.append((a, b))
        return a + b

    with pytest.raises(AgentError) as caught:
        run_agent([], "test", registry(add), max_turns=1,
                  chat_fn=lambda **kwargs: reply([call("a", '{"a":2,"b":3}')]))
    assert effects == []
    assert isinstance(caught.value, MaxTurnsExceeded)
    assert caught.value.messages[-1]["role"] == "assistant"


def test_validate_all_calls_before_any_execution():
    effects = []
    calls = [call("valid", "{}"), {"id": "bad", "type": "function", "function": {}}]
    with pytest.raises(ExtractionError):
        run_agent([], "test", registry(lambda **args: effects.append(args)), chat_fn=lambda **kwargs: reply(calls))
    assert effects == []


@pytest.mark.parametrize("finish", ["length", "tool_calls"])
def test_incomplete_answer_is_not_success(finish):
    with pytest.raises(AgentError):
        run_agent([], "test", registry(), chat_fn=lambda **kwargs: reply(content="partial", finish=finish))


def test_api_error_propagates_without_retry():
    attempts = []
    def fail(**kwargs):
        attempts.append(1)
        raise APIConnectionError("offline")
    with pytest.raises(APIConnectionError):
        run_agent([], "test", registry(), chat_fn=fail)
    assert attempts == [1]


def test_truncated_tool_response_is_not_executed():
    effects = []
    with pytest.raises(AgentError, match="did not finish normally"):
        run_agent([], "test", registry(lambda **args: effects.append(args)),
                  chat_fn=lambda **kwargs: reply([call("a", '{"a":2,"b":3}')], finish="length"))
    assert effects == []


@pytest.mark.parametrize("limit", [0, True, 1.5])
def test_invalid_turn_limit(limit):
    with pytest.raises(ValueError):
        run_agent([], "test", registry(), max_turns=limit)


def test_no_tools_final_answer_on_last_turn():
    def respond(**kwargs):
        assert "tools" not in kwargs
        return reply(content="done")
    assert run_agent([], "test", ToolRegistry(), max_turns=1, chat_fn=respond).content == "done"


def test_phase1_error_body_preserved():
    raw = '{"error":{"code":401,"message":"missing credentials"}}'
    with pytest.raises(AuthenticationError) as caught:
        run_agent([], "test", registry(), chat_fn=lambda **kwargs: raw)
    assert caught.value.body == raw
    assert caught.value.message == "missing credentials"


@pytest.mark.parametrize("params", [{"n": 2}, {"n": True}])
def test_unsupported_request_mode_fails_before_model_call(params):
    def unexpected(**kwargs):
        pytest.fail("invalid request mode must not call the model")
    with pytest.raises(ValueError, match="single-choice"):
        run_agent([], "test", registry(), chat_fn=unexpected, **params)


def test_reasoning_metadata_survives_tool_feedback(endpoint):
    base, replies, requests = endpoint
    first = json.loads(reply([call("sum", '{"a":2,"b":3}')]))
    first["model"] = "reasoning-model"
    first["choices"][0]["message"].update(
        reasoning="Use the addition tool.",
        reasoning_details=[{"type": "reasoning.encrypted", "data": "opaque-state"}],
    )
    final = json.loads(reply(content="5"))
    final["model"] = "reasoning-model"
    final["choices"][0]["message"]["reasoning_content"] = "The tool returned 5."
    replies.extend([json.dumps(first), json.dumps(final)])
    result = run_agent([], "requested-model", registry(), base_url=base, api_key="test")
    assert requests[1]["messages"][0] == first["choices"][0]["message"]
    assert result.model == "reasoning-model"
    assert result.reasoning == "The tool returned 5."
    assert result.content == "5"


def test_reasoning_without_final_answer_is_not_success():
    raw = reply(content=None)
    with pytest.raises(AgentError, match="without final answer text"):
        run_agent([], "test", ToolRegistry(), chat_fn=lambda **kwargs: raw)


def test_text_parts_match_phase1_output_and_preserve_raw_message():
    parts = [{"type": "text", "text": "Hello"}, {"type": "text", "text": " world"}]
    result = run_agent([], "test", ToolRegistry(), chat_fn=lambda **kwargs: reply(content=parts))
    assert result.content == "Hello world"
    assert result.messages[-1]["content"] == parts


@pytest.mark.parametrize("stream", [False, True])
def test_stream_parameter_is_a_programming_error(stream):
    with pytest.raises(TypeError, match="do not pass stream"):
        run_agent([], "test", registry(), stream=stream, chat_fn=lambda **kwargs: pytest.fail("unexpected request"))


def test_stop_with_tool_calls_uses_actual_calls():
    replies = iter([reply([call("a", '{"a":2,"b":3}')], finish="stop"), reply(content="5")])
    result = run_agent([], "test", registry(), chat_fn=lambda **kwargs: next(replies))
    assert result.turns == 2
    assert result.messages[1]["content"] == "5"
