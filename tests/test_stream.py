import json

import pytest

from agent.errors import APIConnectionError, ExtractionError, InternalServerError
from agent.model.stream import StreamAccumulator, iter_sse_data

TEXT_STREAM = r''': OPENROUTER PROCESSING

data: {"choices":[{"index":0,"delta":{"role":"assistant","content":""},"finish_reason":null}]}

data: {"choices":[{"index":0,"delta":{"content":"Hel"},"finish_reason":null}]}

data: {"choices":[{"index":0,"delta":{"content":"lo \"you\""},"finish_reason":null}]}

data: {"choices":[{"index":0,"delta":{"content":""},"finish_reason":"stop"}]}

data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":3,"total_tokens":8}}

data: [DONE]

data: {"choices":[{"delta":{"content":"after done, must be ignored"}}]}
'''.split("\n")


def run(lines):
    acc = StreamAccumulator()
    deltas = [d for chunk in iter_sse_data(lines) if (d := acc.feed(chunk)["content"])]
    return deltas, acc.result()


def test_text_stream():
    deltas, r = run(TEXT_STREAM)
    assert deltas == ["Hel", 'lo "you"']
    assert r["content"] == 'Hello "you"'
    assert r["finish_reason"] == "stop"
    assert r["usage"] == {"prompt_tokens": 5, "completion_tokens": 3, "total_tokens": 8}


def test_groq_usage_and_standard_usage_take_precedence():
    acc = StreamAccumulator()
    groq_usage = {"prompt_tokens": 10, "completion_tokens": 2, "total_tokens": 12}
    acc.feed(json.dumps({"choices": [], "x_groq": {"usage": groq_usage}}))
    assert acc.result()["usage"] == groq_usage
    standard = {"prompt_tokens": 20, "completion_tokens": 3, "total_tokens": 23}
    acc.feed(json.dumps({"choices": [], "usage": standard, "x_groq": {"usage": groq_usage}}))
    acc.feed('{"choices": [], "usage": null}')
    assert acc.result()["usage"] == standard


def test_multiline_data_and_missing_trailing_blank_line():
    lines = ["data: first", "data:second", "", "data: [DONE]"]
    assert list(iter_sse_data(lines)) == ["first\nsecond"]



class Lines:
    """An iterable of SSE lines that records whether it was closed."""

    def __init__(self, lines):
        self._it = iter(lines)
        self.closed = False

    def __iter__(self):
        return self

    def __next__(self):
        return next(self._it)

    def close(self):
        self.closed = True


@pytest.mark.parametrize("lines", [["data: a", "", "data: b", ""], ["data: a", "", "data: b"], []])
def test_missing_done_raises(lines):
    source = Lines(lines)
    with pytest.raises(APIConnectionError):
        list(iter_sse_data(source))
    assert source.closed  # a cut stream still releases its connection


def test_wrong_delta_shape():
    with pytest.raises(ExtractionError):
        StreamAccumulator().feed('{"choices":[{"delta":["x"]}]}')


def test_other_choices_are_not_mixed_in():
    lines = [
        'data: {"choices":[{"index":0,"delta":{"content":"A"}}]}', "",
        'data: {"choices":[{"index":1,"delta":{"content":"x"}}]}', "",
        'data: {"choices":[{"index":0,"delta":{"content":"B"},"finish_reason":"stop"}]}', "",
        "data: [DONE]", "",
    ]
    deltas, r = run(lines)
    assert deltas == ["A", "B"]
    assert r["content"] == "AB"


def test_reasoning_then_answer():
    lines = [
        'data: {"model":"m/x","choices":[{"delta":{"content":"","reasoning":"Let me "}}]}', "",
        'data: {"model":"m/x","choices":[{"delta":{"content":"","reasoning":"think."}}]}', "",
        'data: {"model":"m/x","choices":[{"delta":{"content":"Hi","reasoning":null}}]}', "",
        'data: {"model":"m/x","choices":[{"delta":{"reasoning_content":"(vLLM style)"}}]}', "",
        "data: [DONE]", "",
    ]
    acc = StreamAccumulator()
    news = [acc.feed(c) for c in iter_sse_data(lines)]
    assert news[0] == {"reasoning": "Let me ", "content": None, "refusal": None}
    assert news[2] == {"reasoning": None, "content": "Hi", "refusal": None}
    r = acc.result()
    assert r["model"] == "m/x"
    assert r["reasoning"] == "Let me think.(vLLM style)"
    assert r["content"] == "Hi"


def test_refusal_fragments_and_partial_error():
    acc = StreamAccumulator()
    pieces = ["I cannot ", "answer that request."]
    for piece in pieces:
        new = acc.feed(json.dumps({"choices": [{"delta": {"refusal": piece, "content": None}}]}))
        assert new["refusal"] == piece
        assert new["content"] is None
    acc.feed('{"choices":[{"delta":{},"finish_reason":"stop"}]}')
    assert acc.result()["refusal"] == "".join(pieces)
    assert acc.result()["content"] is None
    with pytest.raises(InternalServerError) as caught:
        acc.feed('{"error":{"code":502,"message":"disconnected"}}')
    assert caught.value.partial["refusal"] == "".join(pieces)


def test_choice_error_mid_stream_keeps_partial_answer():
    lines = [
        'data: {"choices":[{"index":0,"delta":{"content":"Python "}}]}', "",
        'data: {"choices":[{"index":0,"delta":{"content":"is a"},"finish_reason":"error",'
        '"error":{"code":502,"message":"Provider disconnected"}}]}', "",
        "data: [DONE]", "",
    ]
    acc = StreamAccumulator()
    with pytest.raises(InternalServerError) as e:
        for chunk in iter_sse_data(lines):
            acc.feed(chunk)
    assert e.value.message == "Provider disconnected"
    assert e.value.partial["content"] == "Python is a"
    assert e.value.partial["finish_reason"] == "error"
    assert acc.result()["content"] == "Python is a"  # still available after the error


def test_top_level_error_mid_stream_keeps_partial_answer():
    # OpenRouter's documented mid-stream shape: a top-level error plus finish_reason "error"
    lines = [
        'data: {"choices":[{"index":0,"delta":{"content":"Hel"}}]}', "",
        'data: {"error":{"code":502,"message":"Provider disconnected"},'
        '"choices":[{"index":0,"delta":{"content":""},"finish_reason":"error"}]}', "",
    ]
    acc = StreamAccumulator()
    with pytest.raises(InternalServerError) as e:
        for chunk in iter_sse_data(lines):
            acc.feed(chunk)
    assert e.value.partial["content"] == "Hel"


def test_no_partial_result_is_built_while_there_is_no_error(monkeypatch):
    calls = []
    monkeypatch.setattr(StreamAccumulator, "result", lambda self: calls.append(1) or {})
    acc = StreamAccumulator()
    for _ in range(1000):
        acc.feed('{"choices":[{"index":0,"delta":{"content":"ab"}}]}')
    assert calls == []  # building it per chunk made long streams quadratic


@pytest.mark.parametrize(
    "chunks, lines",
    [
        ([b"a\nb\n"], [b"a", b"b"]),
        ([b"a\r\nb\r\n"], [b"a", b"b"]),
        ([b"a\rb\r"], [b"a", b"b"]),
        ([b"a\r", b"\nb\r", b"\n"], [b"a", b"b"]),  # \r\n split across reads is one line end
        ([b"a\r", b"\r", b"\n"], [b"a", b""]),  # \r then \r\n: two line ends
        ([b"\n\n"], [b"", b""]),
        ([b"da", b"ta: x", b"\n"], [b"data: x"]),
        ([b"tail"], [b"tail"]),  # a last line without a line end
        ([b"x \xc3", b"\xa9\n"], [b"x \xc3\xa9"]),  # a UTF-8 character split across reads stays whole
    ],
)
def test_split_lines(chunks, lines):
    from agent.model.client import _split_lines

    assert list(_split_lines(chunks)) == lines


def test_interleaved_tool_call_fragments():
    acc = StreamAccumulator()
    fragments = [
        [{"index": 1, "id": "call_", "type": "function", "function": {"name": "ad", "arguments": '{"a":'}}],
        [{"index": 0, "id": "call_", "type": "function", "function": {"name": "add", "arguments": '{"a":2,'}}],
        [{"index": 1, "id": "b", "function": {"name": "d", "arguments": '4,"b":5}'}},
         {"index": 0, "id": "a", "function": {"arguments": '"b":3}'}}],
    ]
    for fragment in fragments:
        acc.feed(json.dumps({"choices": [{"index": 0, "delta": {"tool_calls": fragment}}]}))
    acc.feed('{"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}')
    result = acc.result()
    assert result["content"] is None
    assert result["finish_reason"] == "tool_calls"
    assert result["tool_calls"] == [
        {"id": "call_a", "type": "function", "function": {"name": "add", "arguments": '{"a":2,"b":3}'}},
        {"id": "call_b", "type": "function", "function": {"name": "add", "arguments": '{"a":4,"b":5}'}},
    ]


@pytest.mark.parametrize("kind", ["content", "reasoning", "refusal"])
def test_an_emoji_split_over_two_chunks_is_shown_and_kept_whole(kind):
    acc = StreamAccumulator()
    pieces = ["Ready ", "\ud83d", "\ude00 or \ud83d", " cut \ud83d"]  # whole; then a half alone, twice
    shown = [acc.feed(json.dumps({"choices": [{"delta": {kind: piece}}]}))[kind] for piece in pieces]
    assert shown == ["Ready ", None, "\U0001f600 or ", "\ufffd cut "]  # a half waits for the next piece
    assert acc.result()[kind] == acc.message()[kind] == "Ready \U0001f600 or \ufffd cut \ufffd"


def test_an_emoji_split_inside_a_tool_call_or_a_reasoning_block_is_joined():
    acc = StreamAccumulator()
    for head, half in (({"id": "c", "type": "function"}, '{"text": "\ud83d'), ({}, '\ude00"}')):
        acc.feed(json.dumps({"choices": [{"delta": {
            "tool_calls": [{"index": 0, **head, "function": {"name": "send" if head else "", "arguments": half}}],
            "reasoning_details": [{"type": "reasoning.text", "text": half}]}}]}))
    assert acc.result()["tool_calls"] == acc.message()["tool_calls"] == [
        {"id": "c", "type": "function", "function": {"name": "send", "arguments": '{"text": "\U0001f600"}'}}]
    assert acc.message()["reasoning_details"] == [{"type": "reasoning.text", "text": '{"text": "\U0001f600"}'}]


@pytest.mark.parametrize("fragments", [
    {}, [None], [{"index": -1}], [{"index": True}],
    [{"index": 0, "function": []}], [{"index": 0, "function": {"arguments": 3}}],
    [{"index": 0, "id": 1}], [{"index": 0, "type": "unknown"}],
])
def test_malformed_tool_fragments_use_phase1_errors(fragments):
    raw = json.dumps({"choices": [{"delta": {"tool_calls": fragments}}]})
    with pytest.raises(ExtractionError):
        StreamAccumulator().feed(raw)
