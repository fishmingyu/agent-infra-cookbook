"""Use a local HTTP endpoint to verify the actual request/feedback protocol."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from agent.model.client import Client, ScriptedClient
from agent import (
    APIConnectionError, APITimeoutError, AgentError, AuthenticationError,
    ExtractionError, InternalServerError, MaxTurnsExceeded, RateLimitError,
    Tool, ToolRegistry, run_agent,
)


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
    result = run_agent(original, "test", registry(), client=Client(base, "test"), max_turns=3)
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
    result = run_agent([], "test", registry(), client=Client(base, "test"))
    assert result.content == "5"
    assert json.loads(requests[1]["messages"][-1]["content"])["error"]["type"] == "TypeError"


def test_limit_prevents_unusable_tool_execution():
    effects = []
    def add(a, b):
        effects.append((a, b))
        return a + b

    pending = [call("b", '{"a":5,"b":9}'), call("c", '{"a":1,"b":1}')]
    replies = iter([reply([call("a", '{"a":2,"b":3}')]), reply(pending)])
    with pytest.raises(MaxTurnsExceeded) as caught:
        run_agent([], "test", registry(add), max_turns=2,
                  client=ScriptedClient(lambda **kwargs: next(replies)))
    assert effects == [(2, 3)]
    assert caught.value.pending_calls == pending
    assert caught.value.run.messages == [
        {"role": "assistant", "content": None, "tool_calls": [call("a", '{"a":2,"b":3}')]},
        {"role": "tool", "tool_call_id": "a", "content": "5"},
    ]
    result = run_agent(caught.value.run.messages, "test", registry(add), max_turns=1,
                       client=ScriptedClient(lambda **kwargs: reply(content="5")))
    assert result.content == "5"
    assert effects == [(2, 3)]


def test_validate_all_calls_before_any_execution():
    effects = []
    calls = [call("valid", "{}"), {"id": "bad", "type": "function", "function": {}}]
    with pytest.raises(ExtractionError):
        run_agent([], "test", registry(lambda **args: effects.append(args)), client=ScriptedClient(lambda **kwargs: reply(calls)))
    assert effects == []


@pytest.mark.parametrize("finish", ["length", "tool_calls"])
def test_incomplete_answer_is_not_success(finish):
    with pytest.raises(AgentError):
        run_agent([], "test", registry(), client=ScriptedClient(lambda **kwargs: reply(content="partial", finish=finish)))


def test_api_error_propagates_without_retry():
    attempts = []
    def fail(**kwargs):
        attempts.append(1)
        raise APIConnectionError("offline")
    with pytest.raises(APIConnectionError) as caught:
        run_agent([], "test", registry(), client=ScriptedClient(fail))
    assert attempts == [1]
    assert caught.value.run.messages == []


@pytest.mark.parametrize("failure, error_type", [
    (APIConnectionError("offline"), APIConnectionError),
    (APITimeoutError("timed out"), APITimeoutError),
    (RateLimitError(429, '{"error":{"message":"slow down"}}'), RateLimitError),
    (InternalServerError(503, "unavailable"), InternalServerError),
    ("not JSON", ExtractionError),
    (json.dumps({"choices": [{"message": {"role": "assistant", "content": None,
        "refusal": "Cannot answer."}, "finish_reason": "stop"}]}), AgentError),
])
def test_error_history_can_resume_without_replaying_tools(failure, error_type):
    effects, attempts = [], []
    tools = registry(lambda a, b: effects.append((a, b)) or a + b)

    def respond(**kwargs):
        attempts.append(1)
        if len(attempts) == 1:
            return reply([call("a", '{"a":2,"b":3}')])
        if isinstance(failure, Exception):
            raise failure
        return failure

    with pytest.raises(error_type) as caught:
        run_agent([], "test", tools, client=ScriptedClient(respond))
    assert attempts == [1, 1]
    if isinstance(failure, Exception):
        assert caught.value is failure
    assert caught.value.run.messages == [
        {"role": "assistant", "content": None, "tool_calls": [call("a", '{"a":2,"b":3}')]},
        {"role": "tool", "tool_call_id": "a", "content": "5"},
    ]

    def finish(messages, **kwargs):
        assert messages == caught.value.run.messages
        return reply(content="5")

    result = run_agent(caught.value.run.messages, "test", tools, client=ScriptedClient(finish))
    assert result.content == "5"
    assert effects == [(2, 3)]


def test_truncated_tool_response_is_not_executed():
    effects = []
    with pytest.raises(AgentError, match="did not finish normally"):
        run_agent([], "test", registry(lambda **args: effects.append(args)),
                  client=ScriptedClient(lambda **kwargs: reply([call("a", '{"a":2,"b":3}')], finish="length")))
    assert effects == []


@pytest.mark.parametrize("limit", [0, -1])
def test_invalid_turn_limit(limit):
    with pytest.raises(ValueError):
        run_agent([], "test", registry(), max_turns=limit)


def test_no_tools_final_answer_on_last_turn():
    def respond(**kwargs):
        assert "tools" not in kwargs
        return reply(content="done")
    assert run_agent([], "test", ToolRegistry(), max_turns=1, client=ScriptedClient(respond)).content == "done"


def test_phase1_error_body_preserved():
    raw = '{"error":{"code":401,"message":"missing credentials"}}'
    with pytest.raises(AuthenticationError) as caught:
        run_agent([], "test", registry(), client=ScriptedClient(lambda **kwargs: raw))
    assert caught.value.body == raw
    assert caught.value.message == "missing credentials"


@pytest.mark.parametrize("params", [{"n": 2}, {"n": 3}])
def test_unsupported_request_mode_fails_before_model_call(params):
    def unexpected(**kwargs):
        pytest.fail("invalid request mode must not call the model")
    with pytest.raises(ValueError, match="n must be 1"):
        run_agent([], "test", registry(), client=ScriptedClient(unexpected), **params)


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
    result = run_agent([], "requested-model", registry(), client=Client(base, "test"))
    assert requests[1]["messages"][0] == first["choices"][0]["message"]
    assert result.model == "reasoning-model"
    assert result.reasoning == "The tool returned 5."
    assert result.content == "5"


@pytest.mark.parametrize("content", [None, "", [], [{"type": "text", "text": ""}]])
def test_empty_final_answer_is_not_success(content):
    raw = reply(content=content)
    with pytest.raises(AgentError, match="without final answer text") as caught:
        run_agent([], "test", ToolRegistry(), client=ScriptedClient(lambda **kwargs: raw))
    assert caught.value.run.messages == []


@pytest.mark.parametrize("calls", [None, [call("a", '{"a":2,"b":3}')]])
def test_refusal_reports_reason_without_executing_tools(calls):
    effects, requests = [], []
    data = json.loads(reply(calls))
    data["choices"][0]["message"]["refusal"] = "I cannot answer that request."
    def respond(**kwargs):
        requests.append(1)
        return json.dumps(data)
    with pytest.raises(AgentError, match="model refused: I cannot answer that request"):
        run_agent([], "test", registry(lambda **args: effects.append(args)), client=ScriptedClient(respond))
    assert requests == [1]
    assert effects == []


def test_text_parts_match_phase1_output_and_preserve_raw_message():
    parts = [{"type": "text", "text": "Hello"}, {"type": "text", "text": " world"}]
    original = [{"role": "user", "content": [{"type": "text", "text": "Task"}]}]
    result = run_agent(original, "test", ToolRegistry(), client=ScriptedClient(lambda **kwargs: reply(content=parts)))
    assert result.content == "Hello world"
    assert result.messages[-1]["content"] == parts
    result.messages[0]["content"][0]["text"] = "changed"
    assert original[0]["content"][0]["text"] == "Task"


@pytest.mark.parametrize("stream", [False, True])
def test_stream_parameter_is_a_programming_error(stream):
    with pytest.raises(TypeError, match="stream"):
        run_agent([], "test", registry(), stream=stream, client=ScriptedClient(lambda **kwargs: pytest.fail("unexpected request")))


def test_stop_with_tool_calls_uses_actual_calls():
    replies = iter([reply([call("a", '{"a":2,"b":3}')], finish="stop"), reply(content="5")])
    result = run_agent([], "test", registry(), client=ScriptedClient(lambda **kwargs: next(replies)))
    assert result.turns == 2
    assert result.messages[1]["content"] == "5"


def test_completed_batches_are_reported_before_the_next_request():
    batches = []
    replies = iter([reply([call("a", '{"a":2,"b":3}'), call("b", '{"a":4,"b":5}')]), reply(content="done")])
    def respond(messages, **kwargs):
        assert messages[1:] == [m for batch in batches for m in batch]
        return next(replies)
    result = run_agent([{"role": "user", "content": "Task"}], "test", registry(),
                       client=ScriptedClient(respond), on_messages=batches.append)
    assert [[m["role"] for m in batch] for batch in batches] == [["assistant", "tool", "tool"], ["assistant"]]
    assert result.messages[1:] == batches[0] + batches[1]


def test_a_failed_save_keeps_the_executed_batch_in_the_run():
    def fail_save(batch):
        if any(m["role"] == "tool" for m in batch):
            raise OSError("disk full")
    replies = iter([reply([call("a", '{"a":2,"b":3}')]), reply(content="done")])
    with pytest.raises(OSError) as error:
        run_agent([{"role": "user", "content": "Task"}], "test", registry(),
                  client=ScriptedClient(lambda **kw: next(replies)), on_messages=fail_save)
    assert [m["role"] for m in error.value.run.messages] == ["user", "assistant", "tool"]


def test_unexecuted_calls_and_failed_responses_are_not_reported():
    batches = []
    with pytest.raises(MaxTurnsExceeded):
        run_agent([{"role": "user", "content": "Task"}], "test", registry(), max_turns=1,
                  client=ScriptedClient(lambda **kw: reply([call("a", '{"a":2,"b":3}')])), on_messages=batches.append)
    with pytest.raises(AgentError):
        run_agent([{"role": "user", "content": "Task"}], "test", registry(),
                  client=ScriptedClient(lambda **kw: reply(content="cut", finish="length")), on_messages=batches.append)
    assert batches == []


def billed(total, calls=None, content=None, finish=None, refusal=None):
    """A response whose usage identifies it, so the test can tell which requests were counted."""
    message = {"role": "assistant", "content": content, **({"refusal": refusal} if refusal else {})}
    if calls:
        message["tool_calls"] = calls
    return json.dumps({"choices": [{"index": 0, "message": message,
        "finish_reason": finish or ("tool_calls" if calls else "stop")}], "usage": {"total_tokens": total}})


@pytest.mark.parametrize("last, error_type, expected", [
    (RateLimitError(429, "slow down"), RateLimitError, [1]),      # no response: nothing to count
    ("not JSON", ExtractionError, [1]),
    (json.dumps({"choices": [{"index": 0, "message": {"role": "assistant", "content": "cut"},
        "finish_reason": "error", "error": {"code": 502, "message": "generation failed"}}],
        "usage": {"total_tokens": 2}}), InternalServerError, [1, 2]),
    (billed(2, refusal="No."), AgentError, [1, 2]),              # received, then rejected
    (billed(2, content="cut", finish="length"), AgentError, [1, 2]),
    (billed(2, calls=[call("b", '{"a":5,"b":3}')]), MaxTurnsExceeded, [1, 2]),
])
def test_failures_carry_the_usage_of_every_response_received(last, error_type, expected):
    responses = iter([billed(1, calls=[call("a", '{"a":2,"b":3}')]), last])
    def respond(**kwargs):
        response = next(responses)
        if isinstance(response, Exception):
            raise response
        return response
    with pytest.raises(error_type) as caught:
        run_agent([{"role": "user", "content": "Task"}], "test", registry(), client=ScriptedClient(respond), max_turns=2)
    assert [entry["total_tokens"] for entry in caught.value.run.usage] == expected
    assert [m["role"] for m in caught.value.run.messages] == ["user", "assistant", "tool"]


def test_success_counts_each_response_once():
    responses = iter([billed(1, calls=[call("a", '{"a":2,"b":3}')]), billed(2, content="5")])
    result = run_agent([{"role": "user", "content": "Task"}], "test", registry(),
                       client=ScriptedClient(lambda **kwargs: next(responses)))
    assert [entry["total_tokens"] for entry in result.usage] == [1, 2]


# ---- context overflow ----

OPENROUTER_OVERFLOW = json.dumps({"error": {"message": (
    "This endpoint's maximum context length is 128000 tokens. However, you requested about 152009 tokens "
    "(152004 of text input, 5 in the output). Please reduce the length of either one, or use the "
    "context-compression plugin to compress your prompt automatically."), "code": 400,
    "metadata": {"provider_name": None}}})  # observed from OpenRouter on 2026-10-15


def test_a_context_overflow_becomes_context_limit_exceeded():
    from agent import APIStatusError, ContextLimitExceeded
    from agent.errors import status_error
    replies = iter([reply([call("a", '{"a":2,"b":3}')]), status_error(400, OPENROUTER_OVERFLOW)])
    def respond(**kwargs):
        response = next(replies)
        if isinstance(response, Exception):
            raise response
        return response
    with pytest.raises(ContextLimitExceeded) as caught:
        run_agent([{"role": "user", "content": "Task"}], "test", registry(), client=ScriptedClient(respond))
    error = caught.value
    assert (error.requested, error.window) == (152009, 128000)
    assert isinstance(error.__cause__, APIStatusError) and error.__cause__.status == 400
    assert isinstance(error, AgentError) and "about 152009 tokens for a window of 128000" in str(error)
    assert [m["role"] for m in error.run.messages] == ["user", "assistant", "tool"] and len(error.run.usage) == 1


@pytest.mark.parametrize("status, message, overflow", [
    (400, "This model's maximum context length is 8192 tokens", True),            # OpenRouter wording, no counts
    (400, '{"error": {"code": "context_length_exceeded"}}', True),               # OpenAI's structured code
    (400, "Your input exceeds the context window of this model", True),          # OpenAI
    (413, "prompt is too long: 213462 tokens > 200000 maximum", True),           # Anthropic
    (400, "Invalid model: test", False),
    (429, "Rate limit reached: too many tokens per minute", False),              # throttling, not overflow
    (400, "prompt is too long; rate limit applies", False),                      # excluded wording wins
    (500, "maximum context length is 8192 tokens", False),                       # a server error is not overflow
])
def test_which_errors_count_as_context_overflow(status, message, overflow):
    from agent.errors import status_error
    from agent.model.response import context_limit_error
    assert (context_limit_error(status_error(status, message)) is not None) is overflow


OPENROUTER_OUTPUT_LIMIT = json.dumps({"error": {"message": "Provider returned error", "code": 400, "metadata": {
    "raw": json.dumps({"error": {"message": "Could not finish the message because max_tokens or model output "
                                            "limit was reached. Please try again with higher max_tokens.",
                                 "type": "invalid_request_error", "param": None, "code": None}}),
    "provider_name": "OpenAI", "is_byok": False}}})  # observed from OpenRouter on 2026-10-16


def test_an_output_limit_refusal_is_an_unfinished_response():
    from agent import APIStatusError, ContextLimitExceeded
    from agent.errors import status_error
    from agent.model.response import output_limit_error
    replies = iter([reply([call("a", '{"a":2,"b":3}')]), status_error(400, OPENROUTER_OUTPUT_LIMIT)])
    def respond(**kwargs):
        response = next(replies)
        if isinstance(response, Exception):
            raise response
        return response
    with pytest.raises(AgentError, match="did not finish normally: length") as caught:
        run_agent([{"role": "user", "content": "Task"}], "test", registry(), client=ScriptedClient(respond))
    error = caught.value
    assert not isinstance(error, ContextLimitExceeded)
    assert isinstance(error.__cause__, APIStatusError) and error.__cause__.status == 400
    assert [m["role"] for m in error.run.messages] == ["user", "assistant", "tool"] and len(error.run.usage) == 1
    assert output_limit_error(status_error(500, OPENROUTER_OUTPUT_LIMIT)) is None  # only a refused request


def test_a_cancel_before_the_first_request_sends_nothing():
    import threading
    from agent import Cancelled
    cancel = threading.Event()
    cancel.set()
    with pytest.raises(Cancelled) as caught:
        run_agent([{"role": "user", "content": "Task"}], "test", registry(),
                  client=ScriptedClient(lambda **kw: pytest.fail("no request after a cancel")), cancel=cancel)
    assert caught.value.run.messages == [{"role": "user", "content": "Task"}] and caught.value.run.usage == []


def test_a_cancel_during_a_batch_stores_it_and_marks_the_calls_left():
    import threading
    from agent import Cancelled
    cancel, batches, ran = threading.Event(), [], []
    def add(a, b):
        ran.append((a, b))
        cancel.set()  # another thread cancels while the first call runs
        return a + b
    calls = [call("a", '{"a":1,"b":2}'), call("b", '{"a":3,"b":4}')]
    with pytest.raises(Cancelled):
        run_agent([{"role": "user", "content": "Task"}], "test", registry(add), on_messages=batches.append,
                  client=ScriptedClient(lambda **kw: reply(calls)), cancel=cancel)
    [batch] = batches
    assert batch[1]["content"] == "3" and ran == [(1, 2)]
    assert json.loads(batch[2]["content"])["error"]["type"] == "Cancelled"



def test_loop_run_reads_as_its_steps_and_names_what_hardens_them():
    # Loop.run is what a reader opens to see one run, so it stays short: build the request, send it, then answer or
    # run the calls. Resuming a stopped batch, taking inputs and choosing the model, rebuilding a smaller request,
    # checking the answer's shape and asking the done check are methods of their own, called in that order.
    import inspect
    from agent.loop import Loop
    source = inspect.getsource(Loop.run)
    assert len(source.splitlines()) <= 40, f"Loop.run has {len(source.splitlines())} lines"
    steps = ["self._resume(run)", "self._begin_turn(run, input_ready)", "self._build(run)", "self._send(run, request)",
             "self._output(run, response, turn)", "self._done(run, response, turn)",
             "self._execute(run, response.message, calls, request)"]
    at = [source.index(step) for step in steps]
    assert at == sorted(at)
