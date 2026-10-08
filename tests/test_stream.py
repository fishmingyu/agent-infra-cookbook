import pytest

from agent.errors import APIConnectionError, ExtractionError, InternalServerError
from agent.stream import StreamAccumulator, iter_sse_data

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


def test_multiline_data_and_missing_trailing_blank_line():
    lines = ["data: first", "data:second", "", "data: [DONE]"]
    assert list(iter_sse_data(lines)) == ["first\nsecond"]


@pytest.mark.parametrize("lines", [["data: a", "", "data: b", ""], ["data: a", "", "data: b"], []])
def test_missing_done_raises(lines):
    with pytest.raises(APIConnectionError):
        list(iter_sse_data(lines))


def test_wrong_delta_shape():
    with pytest.raises(ExtractionError):
        StreamAccumulator().feed('{"choices":[{"delta":["x"]}]}')


def test_error_mid_stream_raises():
    lines = ['data: {"error":{"message":"Provider overloaded","code":502}}', ""]
    with pytest.raises(InternalServerError) as e:
        run(lines)
    assert e.value.status == 502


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
    assert news[0] == {"reasoning": "Let me ", "content": None}
    assert news[2] == {"reasoning": None, "content": "Hi"}
    r = acc.result()
    assert r["model"] == "m/x"
    assert r["reasoning"] == "Let me think.(vLLM style)"
    assert r["content"] == "Hi"
