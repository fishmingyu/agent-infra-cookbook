"""The streaming agent loop: events as they arrive, and the same history as run_agent()."""

import json
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest

from agent import (
    Agent, APIConnectionError, APIStatusError, AgentError, ExtractionError, JSONSession, MaxTurnsExceeded,
    SQLiteSession, Tool, ToolRegistry, run_agent, stream_agent,
)
from agent.model.client import Client
from agent.context.compaction import SUMMARY_PROMPT
from agent.model.client import ScriptedClient

ADD = ToolRegistry([Tool("add", "Add", {"type": "object", "properties": {}}, lambda a, b: a + b)])


def sse(*deltas, finish="stop", usage=None, model="m"):
    """SSE lines for one response: a chunk per delta, then the finish reason, usage and [DONE]."""
    chunks = [{"model": model, "choices": [{"index": 0, "delta": delta, "finish_reason": None}]} for delta in deltas]
    chunks.append({"model": model, "choices": [{"index": 0, "delta": {}, "finish_reason": finish}],
                   **({"usage": usage} if usage else {})})
    lines = []
    for chunk in chunks:
        lines += [f"data: {json.dumps(chunk)}", ""]
    return lines + ["data: [DONE]", ""]


def call_fragments(call_id, arguments):
    """One tool call split over two chunks, as providers stream it."""
    head = {"index": 0, "id": call_id, "type": "function", "function": {"name": "add", "arguments": ""}}
    return [{"tool_calls": [head]}, {"tool_calls": [{"index": 0, "function": {"arguments": arguments}}]}]


def scripted(*responses):
    """A stand-in for chat_stream() that answers in turn and records each request."""
    requests = []

    def respond(messages, model, **options):
        requests.append({"messages": json.loads(json.dumps(messages)), "model": model, **options})
        return iter(responses[len(requests) - 1])
    return respond, requests


def tool_then_answer():
    return scripted(
        sse({"reasoning": "Need "}, {"reasoning": "the sum."}, *call_fragments("c1", '{"a":2,"b":3}'),
            finish="tool_calls", usage={"total_tokens": 7}),
        sse({"content": "It is "}, {"content": "5."}, usage={"total_tokens": 9}),
    )


def test_events_arrive_in_order_and_end_with_the_result():
    respond, requests = tool_then_answer()
    events = list(stream_agent([{"role": "user", "content": "2+3?"}], "m", ADD, client=ScriptedClient(respond)))
    call = {"id": "c1", "type": "function", "function": {"name": "add", "arguments": '{"a":2,"b":3}'}}
    assert [(e["type"], e.get("text")) for e in events] == [
        ("reasoning", "Need "), ("reasoning", "the sum."), ("tool_call", None), ("tool_result", None),
        ("content", "It is "), ("content", "5."), ("done", None)]
    assert events[2]["call"] == call
    assert events[3]["message"] == {"role": "tool", "tool_call_id": "c1", "content": "5"}
    result = events[-1]["result"]
    assert (result.content, result.turns, result.usage) == ("It is 5.", 2, [{"total_tokens": 7}, {"total_tokens": 9}])
    assert requests[0]["tools"][0]["function"]["name"] == "add"
    assert requests[1]["messages"][1:] == [
        {"role": "assistant", "content": None, "tool_calls": [call], "reasoning": "Need the sum."},
        {"role": "tool", "tool_call_id": "c1", "content": "5"}]


def test_streamed_history_matches_run_agent():
    respond, _ = tool_then_answer()
    streamed = list(stream_agent([{"role": "user", "content": "2+3?"}], "m", ADD, client=ScriptedClient(respond)))[-1]["result"]
    replies = iter([
        {"role": "assistant", "content": None, "reasoning": "Need the sum.", "tool_calls": [
            {"id": "c1", "type": "function", "function": {"name": "add", "arguments": '{"a":2,"b":3}'}}]},
        {"role": "assistant", "content": "It is 5."}])
    def respond_plain(messages, model, **options):
        message = next(replies)
        finish = "tool_calls" if message.get("tool_calls") else "stop"
        return json.dumps({"model": "m", "choices": [{"message": message, "finish_reason": finish}]})
    plain_result = run_agent([{"role": "user", "content": "2+3?"}], "m", ADD, client=ScriptedClient(respond_plain))
    assert streamed.messages == plain_result.messages


def test_reasoning_details_are_joined_and_sent_back():
    respond, requests = scripted(
        sse({"reasoning_details": [{"type": "reasoning.text", "index": 0, "text": "Think"}]},
            {"reasoning_details": [{"type": "reasoning.text", "index": 0, "text": "ing", "signature": "sig"}]},
            *call_fragments("c1", '{"a":1,"b":1}'), finish="tool_calls"),
        sse({"content": "2"}))
    list(stream_agent([{"role": "user", "content": "1+1?"}], "m", ADD, client=ScriptedClient(respond)))
    assert requests[1]["messages"][1]["reasoning_details"] == [
        {"type": "reasoning.text", "index": 0, "text": "Thinking", "signature": "sig"}]


def test_summary_fragments_and_distinct_encrypted_blocks_survive_roundtrip():
    details = [
        {"type": "reasoning.summary", "index": 0, "summary": "Need "},
        {"type": "reasoning.summary", "index": 0, "summary": "the sum."},
        {"type": "reasoning.encrypted", "index": 0, "id": "r1", "data": "opaque-1"},
        {"type": "reasoning.encrypted", "index": 0, "id": "r2", "data": "opaque-2"},
        {"type": "reasoning.text", "index": 0, "text": "Think", "signature": "sig"},
        {"type": "reasoning.text", "index": 0, "text": "ing", "signature": None},
        {"type": "reasoning.text", "index": 1, "text": "Another block."},
    ]
    respond, requests = scripted(
        sse(*[{"reasoning_details": [detail]} for detail in details],
            *call_fragments("c1", '{"a":2,"b":3}'), finish="tool_calls"),
        sse({"content": "5"}))
    events = list(stream_agent([{"role": "user", "content": "2+3?"}], "m", ADD, client=ScriptedClient(respond)))
    assert "".join(e["text"] for e in events if e["type"] == "reasoning") == "Need the sum.ThinkingAnother block."
    assert requests[1]["messages"][1]["reasoning_details"] == [
        {"type": "reasoning.summary", "index": 0, "summary": "Need the sum."},
        details[2], details[3],
        {"type": "reasoning.text", "index": 0, "text": "Thinking", "signature": "sig"},
        details[6],
    ]


def test_each_batch_is_handed_over_before_the_next_request():
    respond, requests = tool_then_answer()
    batches = []
    events = stream_agent([{"role": "user", "content": "2+3?"}], "m", ADD, client=ScriptedClient(respond), on_messages=batches.append)
    for event in events:
        if event["type"] == "content":
            assert len(batches) == 1 and len(requests) == 2  # the tool batch was stored first
    assert [len(batch) for batch in batches] == [2, 1]


def test_an_error_in_the_stream_keeps_the_partial_text_and_the_history():
    respond, _ = scripted(
        sse(*call_fragments("c1", '{"a":2,"b":3}'), finish="tool_calls"),
        ["data: " + json.dumps({"choices": [{"index": 0, "delta": {"content": "It is"}}]}), "",
         "data: " + json.dumps({"error": {"code": 502, "message": "upstream died"}}), ""])
    seen = []
    with pytest.raises(APIStatusError) as e:
        for event in stream_agent([{"role": "user", "content": "2+3?"}], "m", ADD, client=ScriptedClient(respond)):
            seen.append(event["type"])
    assert seen == ["tool_call", "tool_result", "content"]
    assert e.value.partial["content"] == "It is"
    assert [m["role"] for m in e.value.run.messages] == ["user", "assistant", "tool"]


def test_limits_and_refusals_raise_as_in_run_agent():
    respond, _ = scripted(sse(*call_fragments("c1", '{"a":2,"b":3}'), finish="tool_calls"))
    with pytest.raises(MaxTurnsExceeded) as e:
        list(stream_agent([{"role": "user", "content": "x"}], "m", ADD, client=ScriptedClient(respond), max_turns=1))
    assert e.value.pending_calls[0]["id"] == "c1"
    respond, _ = scripted(sse({"refusal": "No."}))
    with pytest.raises(AgentError, match="refused"):
        list(stream_agent([{"role": "user", "content": "x"}], "m", ADD, client=ScriptedClient(respond)))


def test_an_incomplete_streamed_call_is_not_run():
    ran = []
    tools = ToolRegistry([Tool("add", "Add", {"type": "object", "properties": {}}, lambda: ran.append(1))])
    respond, _ = scripted(sse({"tool_calls": [{"index": 0, "type": "function", "function": {"name": "add"}}]},
                              finish="tool_calls"))  # no ID
    with pytest.raises(ExtractionError):
        list(stream_agent([{"role": "user", "content": "x"}], "m", tools, client=ScriptedClient(respond)))
    assert ran == []


def test_options_are_checked_when_called_and_requests_wait_for_iteration():
    respond, requests = tool_then_answer()
    with pytest.raises(ValueError):
        stream_agent([], "m", ADD, client=ScriptedClient(respond), max_turns=0)
    with pytest.raises(TypeError):
        stream_agent([], "m", ADD, client=ScriptedClient(respond), stream=True)
    events = stream_agent([{"role": "user", "content": "x"}], "m", ADD, client=ScriptedClient(respond))
    assert requests == []
    next(events)
    assert len(requests) == 1


def test_stopping_early_closes_the_stream():
    closed = []

    def lines():
        try:
            yield from sse({"content": "a"}, {"content": "b"})
        finally:
            closed.append(True)
    events = stream_agent([{"role": "user", "content": "x"}], "m", ADD, client=ScriptedClient(lambda **kwargs: lines()))
    assert next(events)["text"] == "a"
    events.close()
    assert closed == [True]


# ---- Agent.run_stream ----

def test_run_stream_stores_what_run_stores():
    agent = Agent(model="m", tools=ADD, system_prompt="Be brief.", compact_at=None)
    respond, requests = tool_then_answer()
    session = JSONSession()
    stream = agent.run_stream("2+3?", session=session, client=ScriptedClient(respond))
    assert session.get_items() == []  # nothing happens before iteration
    done = list(stream)[-1]
    assert done["result"].content == "It is 5."
    assert requests[0]["messages"][0] == {"role": "system", "content": "Be brief."}
    assert [m["role"] for m in session.get_items()] == ["user", "assistant", "tool", "assistant"]
    assert session.get_items()[1]["reasoning"] == "Need the sum."


@pytest.mark.parametrize("storage", ["json", "sqlite"])
@pytest.mark.parametrize("streaming", [False, True])
def test_invalid_tool_text_keeps_the_loop_history_and_usage(storage, streaming, tmp_path):
    tool_call = {"id": "bad-text", "type": "function", "function": {"name": "echo", "arguments": '{"text":"\\ud800"}'}}
    usage = {"prompt_tokens": 20, "completion_tokens": 10, "cost": 0.01}
    requests = []
    path = tmp_path / "session"
    session = SQLiteSession(path) if storage == "sqlite" else JSONSession()

    def respond(messages, **options):
        json.dumps(messages, ensure_ascii=False).encode("utf-8")
        requests.append(messages)
        if len(requests) == 1:
            message = {"role": "assistant", "content": None, "tool_calls": [tool_call]}
            finish = "tool_calls"
        else:
            assert session.get_items()[-1] == messages[-1]
            assert json.loads(messages[-1]["content"])["error"]["type"] == "UnicodeEncodeError"
            message, finish = {"role": "assistant", "content": "Recovered."}, "stop"
        if streaming:
            delta = {**message, **({"tool_calls": [{**tool_call, "index": 0}]} if finish == "tool_calls" else {})}
            return iter(sse(delta, finish=finish, usage=usage))
        return json.dumps({"choices": [{"message": message, "finish_reason": finish}], "usage": usage})

    agent = Agent(model="m", compact_at=None, tools=[Tool("echo", "Echo", {}, lambda text: text)])
    try:
        if streaming:
            result = list(agent.run_stream("Echo the text.", session=session, client=ScriptedClient(respond)))[-1]["result"]
        else:
            result = agent.run("Echo the text.", session=session, client=ScriptedClient(respond))
        assert result.content == "Recovered." and result.turns == len(requests) == 2
        assert result.usage == [usage, usage]
        assert result.messages == session.get_items()
        assert [message["role"] for message in result.messages] == ["user", "assistant", "tool", "assistant"]
        if storage == "json":
            session.save(path)
            assert JSONSession.load(path).get_items() == result.messages
    finally:
        if storage == "sqlite":
            session.close()
    if storage == "sqlite":
        with SQLiteSession(path) as restored:
            assert restored.get_items() == result.messages


@pytest.mark.parametrize("storage", ["json", "sqlite"])
@pytest.mark.parametrize("tool_count", [1, 2])
def test_closing_after_a_tool_result_keeps_the_whole_batch(storage, tool_count, tmp_path):
    executed = []

    def add(a, b):
        executed.append((a, b))
        return a + b

    tools = ToolRegistry([Tool("add", "Add", {"type": "object", "properties": {}}, add)])
    calls = [{"index": i, "id": f"c{i}", "type": "function", "function": {
        "name": "add", "arguments": json.dumps({"a": i, "b": 1})}} for i in range(tool_count)]
    respond, requests = scripted(sse({"tool_calls": calls}, finish="tool_calls"), sse({"content": "Done."}))
    agent = Agent(model="m", tools=tools, compact_at=None)
    path = tmp_path / ("session.db" if storage == "sqlite" else "session.json")
    session = SQLiteSession(path) if storage == "sqlite" else JSONSession()
    events = agent.run_stream("Add the numbers.", session=session, client=ScriptedClient(respond))
    try:
        for event in events:
            if event["type"] == "tool_call":
                assert executed == []  # every call is announced before any tool runs
            elif event["type"] == "tool_result":
                assert executed == [(i, 1) for i in range(tool_count)]
                stored = session.get_items()
                assert [item["role"] for item in stored] == ["user", "assistant", *["tool"] * tool_count]
                assert [item["tool_call_id"] for item in stored[2:]] == [f"c{i}" for i in range(tool_count)]
                break
        else:
            pytest.fail("no tool result was emitted")
    finally:
        events.close()
        if storage == "sqlite":
            session.close()

    if storage == "sqlite":
        session = SQLiteSession(path)
    else:
        session.save(path)  # JSON reaches disk only through an explicit snapshot
        session = JSONSession.load(path)
    try:
        done = list(agent.resume_stream(session, client=ScriptedClient(respond)))[-1]["result"]
        assert done.content == "Done."
        assert requests[1]["messages"] == stored
        assert executed == [(i, 1) for i in range(tool_count)]
    finally:
        if storage == "sqlite":
            session.close()


def test_a_failed_batch_save_does_not_emit_tool_results():
    respond, _ = tool_then_answer()

    def fail_save(batch):
        raise OSError("disk full")

    seen = []
    with pytest.raises(OSError, match="disk full"):
        for event in stream_agent([{"role": "user", "content": "2+3?"}], "m", ADD,
                                  client=ScriptedClient(respond), on_messages=fail_save):
            seen.append(event["type"])
    assert seen == ["reasoning", "reasoning", "tool_call"]


def test_run_stream_checks_arguments_before_storing_anything():
    session = JSONSession()
    agent = Agent(model="m", tools=ADD)
    for bad in [lambda: agent.run_stream("x", session=session, max_turns=0), lambda: agent.resume_stream(session)]:
        with pytest.raises(ValueError):
            bad()
    assert session.get_items() == []


def test_resume_stream_answers_the_stored_request():
    session = JSONSession()
    session.add_items([{"role": "user", "content": "hi"}])
    respond, requests = scripted(sse({"content": "hello"}))
    events = list(Agent(model="m", tools=ADD, compact_at=None).resume_stream(session, client=ScriptedClient(respond)))
    assert events[-1]["result"].content == "hello"
    assert requests[0]["messages"] == [{"role": "user", "content": "hi"}]
    assert [m["role"] for m in session.get_items()] == ["user", "assistant"]


def test_run_stream_compacts_before_the_last_event(monkeypatch):
    summaries = []

    def chat(messages, model, **options):  # the summary is requested whole, with the run's client
        assert messages[0]["content"] == SUMMARY_PROMPT
        assert 0 < options.pop("max_tokens") < 1000  # within what the window leaves
        assert options == {}  # none of the run's request options
        summaries.append(model)
        return json.dumps({"choices": [{"message": {"role": "assistant", "content": "S."}, "finish_reason": "stop"}],
                           "usage": {"total_tokens": 3}})
    session = JSONSession()
    # Below half the window before the request, so the summary comes after it; above the kept budget.
    session.add_items([{"role": "user", "content": "old " * 150}, {"role": "assistant", "content": "ok " * 150}])
    respond, _ = scripted(sse({"content": "new"}, usage={"prompt_tokens": 900, "completion_tokens": 10}))
    agent = Agent(model="m", tools=ADD, compact_at=0.5, context_window=1000)
    events = []
    for event in agent.run_stream("next", session=session, client=ScriptedClient(chat, stream=respond),
                                  response_format={"type": "json_object"}, stream_options={"include_usage": True}):
        if event["type"] == "compacting":
            assert summaries == [] and session.get_items()[-1]["role"] == "assistant"
        events.append(event)
    assert [event["type"] for event in events] == ["content", "compacting", "done"]
    done = events[-1]["result"]
    assert done.compacted and done.compaction_usage == [{"total_tokens": 3}] and summaries == ["m"]
    assert session.get_items()[-1]["role"] == "compaction"


# ---- over HTTP ----

def test_stream_agent_over_http():
    bodies = []
    replies = [sse({"reasoning_content": "Need the sum."},
                   *call_fragments("c1", '{"a":2,"b":3}'), finish="tool_calls"), sse({"content": "5"})]

    class Handler(BaseHTTPRequestHandler):
        def do_POST(self):
            bodies.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
            payload = "\n".join(replies.pop(0)).encode()
            self.send_response(200)
            self.send_header("Content-Type", "text/event-stream")
            self.send_header("Content-Length", str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

        def log_message(self, *args):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        events = list(stream_agent([{"role": "user", "content": "2+3?"}], "m", ADD,
                                   client=Client(f"http://127.0.0.1:{server.server_port}", "k")))
    finally:
        server.shutdown()
        server.server_close()
    assert events[-1]["result"].content == "5"
    assert [body["stream"] for body in bodies] == [True, True]
    assert bodies[1]["messages"][-1] == {"role": "tool", "tool_call_id": "c1", "content": "5"}
    assert bodies[1]["messages"][1]["reasoning_content"] == "Need the sum."
    assert "reasoning" not in bodies[1]["messages"][1]


def test_streamed_failures_carry_the_usage_of_every_response_received():
    respond, _ = scripted(sse(*call_fragments("c1", '{"a":2,"b":3}'), finish="tool_calls", usage={"total_tokens": 1}),
                          sse(*call_fragments("c2", '{"a":5,"b":3}'), finish="tool_calls", usage={"total_tokens": 2}))
    with pytest.raises(MaxTurnsExceeded) as e:
        list(stream_agent([{"role": "user", "content": "x"}], "m", ADD, client=ScriptedClient(respond), max_turns=2))
    assert [entry["total_tokens"] for entry in e.value.run.usage] == [1, 2]
    respond, _ = scripted(
        sse(*call_fragments("c1", '{"a":2,"b":3}'), finish="tool_calls", usage={"total_tokens": 1}),
        ["data: " + json.dumps({"error": {"code": 502, "message": "upstream died"}}), ""])
    with pytest.raises(APIStatusError) as e:
        list(stream_agent([{"role": "user", "content": "x"}], "m", ADD, client=ScriptedClient(respond)))
    assert [entry["total_tokens"] for entry in e.value.run.usage] == [1]


@pytest.mark.parametrize("failure, error_type", [
    ("choice", APIStatusError), ("top", APIStatusError), ("top_same_chunk", APIStatusError),
    ("disconnect", APIConnectionError), ("invalid_json", ExtractionError), ("invalid_calls", ExtractionError),
])
def test_streamed_generation_error_keeps_known_usage(failure, error_type):
    usage = {"total_tokens": 2}
    error = {"code": 502, "message": "generation failed"}
    chunks = {
        "choice": [{"usage": usage, "choices": [{"index": 0, "delta": {"content": "cut"},
                    "finish_reason": "error", "error": error}]}],
        "top": [{"choices": [], "usage": usage}, {"error": error}],
        "top_same_chunk": [{"error": error, "usage": usage}],
        "disconnect": [{"choices": [], "usage": usage}],
        "invalid_json": [{"choices": [], "usage": usage}],
        "invalid_calls": [{"usage": usage, "choices": [{"delta": {"tool_calls": [
            {"index": 0, "function": {"arguments": "{"}}]}}]}],
    }[failure]
    failed = [line for chunk in chunks for line in ("data: " + json.dumps(chunk), "")]
    if failure == "invalid_json":
        failed += ["data: not JSON", ""]
    elif failure == "invalid_calls":
        failed += ["data: [DONE]", ""]
    respond, _ = scripted(
        sse(*call_fragments("c1", '{"a":2,"b":3}'), finish="tool_calls", usage={"total_tokens": 1}),
        failed)
    with pytest.raises(error_type) as caught:
        list(stream_agent([{"role": "user", "content": "x"}], "m", ADD, client=ScriptedClient(respond)))
    assert [entry["total_tokens"] for entry in caught.value.run.usage] == [1, 2]
    assert caught.value.partial["usage"] == usage
    assert [m["role"] for m in caught.value.run.messages] == ["user", "assistant", "tool"]


def test_run_stream_compacts_before_a_request_that_may_not_fit(monkeypatch):
    summaries = []
    def chat(messages, model, **options):
        summaries.append(model)
        return json.dumps({"choices": [{"message": {"role": "assistant", "content": "S."}, "finish_reason": "stop"}]})
    session = JSONSession()
    session.add_items([{"role": "user", "content": "old " * 300}, {"role": "assistant", "content": "ok " * 300}])
    respond, requests = scripted(sse({"content": "new"}))
    agent = Agent(model="m", compact_at=0.5, context_window=1000)
    events = list(agent.run_stream("next", session=session, client=ScriptedClient(chat, stream=respond)))
    assert [event["type"] for event in events] == ["compacting", "content", "done"]
    assert "old " * 300 not in json.dumps(requests[0]["messages"])  # the request went out compacted
    done = events[-1]["result"]
    assert done.compacted and summaries == ["m"] and len(done.compaction_usage) == 1
    assert [m["role"] for m in session.get_items()] == ["user", "assistant", "user", "compaction", "assistant"]


def test_a_streamed_request_that_does_not_fit_raises_context_limit_exceeded():
    from agent import ContextLimitExceeded
    from agent.errors import status_error
    def respond(**kwargs):
        raise status_error(400, "maximum context length is 8192 tokens. However, you requested about 9000 tokens")
    with pytest.raises(ContextLimitExceeded) as caught:
        list(stream_agent([{"role": "user", "content": "x"}], "m", ADD, client=ScriptedClient(respond)))
    assert (caught.value.requested, caught.value.window) == (9000, 8192)


def test_an_interrupted_streamed_batch_is_recorded_without_tool_result_events():
    def interrupt(a, b):
        raise KeyboardInterrupt
    tools = ToolRegistry([Tool("add", "Add", {"type": "object", "properties": {}}, interrupt)])
    respond, _ = scripted(sse(*call_fragments("a", '{"a":2,"b":3}'), finish="tool_calls"))
    batches, events = [], []
    with pytest.raises(KeyboardInterrupt):
        for event in stream_agent([{"role": "user", "content": "2+3?"}], "m", tools, client=ScriptedClient(respond),
                                  on_messages=batches.append):
            events.append(event["type"])
    assert events == ["tool_call"]
    [batch] = batches
    assert [m["role"] for m in batch] == ["assistant", "tool"]
    assert json.loads(batch[1]["content"])["error"]["type"] == "Interrupted"


@pytest.mark.parametrize("usage", [{"prompt_tokens": 30, "completion_tokens": 10, "cost": 0.25}, None])
def test_an_interrupted_stream_keeps_known_usage_without_recording_an_unfinished_answer(usage):
    first_usage = {"cost": 0.1}
    def interrupted():
        yield from sse({"content": "5"}, usage=usage)[:-2]  # received usage, waiting for [DONE]
        raise KeyboardInterrupt
    respond, _ = scripted(sse(*call_fragments("a", '{"a":2,"b":3}'), finish="tool_calls", usage=first_usage),
                          interrupted())
    with pytest.raises(KeyboardInterrupt) as caught:
        list(stream_agent([{"role": "user", "content": "2+3?"}], "m", ADD, client=ScriptedClient(respond)))
    assert caught.value.run.usage == [first_usage] + ([usage] if usage is not None else [])
    assert [m["role"] for m in caught.value.run.messages] == ["user", "assistant", "tool"]
