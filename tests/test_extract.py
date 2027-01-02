import json

import pytest

from agent.errors import APIStatusError, ExtractionError, InternalServerError
from agent.model.extract import extract_response

PLAIN = r'''{"id":"gen-1","model":"openai/gpt-4o-mini","choices":[{"finish_reason":"stop","native_finish_reason":"stop","index":0,"message":{"role":"assistant","content":"Hello!\nHe said \"hi\" \u4f60\u597d \ud83d\ude00 C:\\tmp"}}],"usage":{"prompt_tokens":12,"completion_tokens":7,"total_tokens":19,"cost":0.00012}}'''


def test_plain_text_response():
    r = extract_response(PLAIN)
    assert r["content"] == 'Hello!\nHe said "hi" \u4f60\u597d \U0001f600 C:\\tmp'
    assert r["finish_reason"] == "stop"
    assert r["usage"] == {"prompt_tokens": 12, "completion_tokens": 7, "total_tokens": 19, "cost": 0.00012}


def test_error_status_and_message():
    with pytest.raises(APIStatusError) as e:
        extract_response('{"error":{"message":"Invalid model","code":400}}')
    assert e.value.status == 400
    assert e.value.message == "Invalid model"
    assert e.value.body == '{"error":{"message":"Invalid model","code":400}}'
    assert str(e.value) == "HTTP 400: Invalid model"
    assert e.value.partial is None  # a top-level error comes with no answer at all


def test_only_first_choice_is_used():
    text = '{"choices":[{"index":1,"message":{"content":"second"}},{"index":0,"message":{"content":"first"}}]}'
    assert extract_response(text)["content"] == "first"


def test_content_as_list_of_parts():
    text = '{"choices":[{"message":{"content":[{"type":"text","text":"Hel"},{"type":"image_url"},{"type":"text","text":"lo"}]}}]}'
    assert extract_response(text)["content"] == "Hello"


@pytest.mark.parametrize(
    "text",
    [
        '{"choices": [',
        "[1, 2]",
        "<html>Bad Gateway</html>",
        # Python 3.11+ refuses to convert integers longer than 4300 digits.
        pytest.param('{"usage":{"prompt_tokens":' + "1" * 5000 + "}}", id="5000-digit-integer"),
    ],
)
def test_not_a_json_object(text):
    with pytest.raises(ExtractionError):
        extract_response(text)


@pytest.mark.parametrize(
    "text",
    [
        '{"error": "plain string"}',
        '{"error": ["a"]}',
    ],
)
def test_error_of_any_shape_raises_status_error(text):
    with pytest.raises(APIStatusError) as e:
        extract_response(text)
    assert e.value.message == text  # no `error.message` to pick out, so the whole body


@pytest.mark.parametrize(
    "text, content",
    [
        ('{"choices": "nope"}', None),
        ('{"choices": [1, 2]}', None),
        ('{"choices": [{"message": {"content": [{"type": "text", "text": 7}, {"type": "text", "text": "ok"}, 3]}}]}', "ok"),
    ],
)
def test_odd_shapes_are_tolerated(text, content):
    assert extract_response(text)["content"] == content


@pytest.mark.parametrize(
    "text",
    [
        '{"choices": [{"message": "str"}]}',
        '{"choices": [{"message": {"content": 5}}]}',
        "[" * 100000 + "]" * 100000,
    ],
)
def test_wrong_shapes_raise_extraction_error(text):
    with pytest.raises(ExtractionError):
        extract_response(text)


def test_model_and_reasoning():
    text = '{"model":"m/x","choices":[{"message":{"content":"Hi","reasoning":"Let me think."}}]}'
    r = extract_response(text)
    assert (r["model"], r["reasoning"], r["content"]) == ("m/x", "Let me think.", "Hi")
    assert extract_response('{"choices":[{"message":{"content":"Hi"}}]}')["reasoning"] is None


def test_refusal_is_separate_from_answer_content():
    message = {"role": "assistant", "content": None, "refusal": "I cannot answer that request."}
    result = extract_response(json.dumps({"choices": [{"message": message, "finish_reason": "stop"}]}))
    assert result["content"] is None
    assert result["refusal"] == message["refusal"]
    assert extract_response(PLAIN)["refusal"] is None


def test_half_an_emoji_becomes_a_replacement_character():
    # JSON writes an emoji as two escapes; an answer cut between them ends with half of one, which UTF-8 cannot hold.
    call = {"id": "c", "type": "function", "function": {"name": "send", "arguments": '{"text": "cut \ud83d"}'}}
    message = {"role": "assistant", "content": "Ready \ud83d\ude00 \ud83d", "reasoning": "First \ud83d",
               "refusal": "No \ud83d", "tool_calls": [call], "reasoning_details": [{"text": "First \ud83d"}]}
    result = extract_response(json.dumps({"choices": [{"message": message}]}), include_message=True)
    json.dumps(result, ensure_ascii=False).encode("utf-8")  # a file or a database takes all of it
    assert result["content"] == result["message"]["content"] == "Ready \U0001f600 \ufffd"
    assert result["reasoning"] == "First \ufffd" and result["refusal"] == "No \ufffd"
    assert result["tool_calls"][0]["function"]["arguments"] == '{"text": "cut \ufffd"}'
    assert result["message"]["reasoning_details"] == [{"text": "First \ufffd"}]


CHOICE_ERROR = (
    '{"model":"m/x","choices":[{"index":0,"finish_reason":"error",'
    '"message":{"role":"assistant","content":"Python is a"},'
    '"error":{"code":502,"message":"Provider disconnected"}}],'
    '"usage":{"prompt_tokens":5,"completion_tokens":3}}'
)


def test_choice_error_raises_with_partial_answer():
    with pytest.raises(InternalServerError) as e:
        extract_response(CHOICE_ERROR)
    assert e.value.status == 502
    assert e.value.message == "Provider disconnected"
    assert e.value.body == CHOICE_ERROR
    assert e.value.partial["content"] == "Python is a"
    assert e.value.partial["finish_reason"] == "error"
    assert e.value.partial["model"] == "m/x"


def test_tool_calls_with_null_content():
    calls = [{"id": "a", "type": "function", "function": {"name": "add", "arguments": '{"a":1,"b":2}'}}]
    result = extract_response(json.dumps({"choices": [{"index": 0,
        "message": {"role": "assistant", "content": None, "tool_calls": calls}, "finish_reason": "tool_calls"}]}))
    assert result["content"] is None
    assert result["tool_calls"] == calls


@pytest.mark.parametrize("calls", [
    False, "not-list", [None],
    [{"id": "", "type": "function", "function": {"name": "add", "arguments": "{}"}}],
    [{"id": "a", "type": "other", "function": {"name": "add", "arguments": "{}"}}],
    [{"id": "a", "type": "function", "function": {"name": "", "arguments": "{}"}}],
    [{"id": "a", "type": "function", "function": {"name": "add", "arguments": {}}}],
    [{"id": "a", "type": "function", "function": {"name": "add", "arguments": "{}"}}] * 2,
])
def test_invalid_tool_call_batches(calls):
    raw = json.dumps({"choices": [{"message": {"tool_calls": calls}}]})
    with pytest.raises(ExtractionError):
        extract_response(raw)


def test_choice_error_with_incomplete_tool_call_keeps_provider_error():
    data = json.loads(CHOICE_ERROR)
    calls = [{"type": "function", "function": {"arguments": "{"}}]
    data["choices"][0]["message"]["tool_calls"] = calls
    with pytest.raises(InternalServerError) as caught:
        extract_response(json.dumps(data))
    assert caught.value.status == 502
    assert caught.value.message == "Provider disconnected"
    assert caught.value.partial["content"] == "Python is a"
    assert caught.value.partial["tool_calls"] == calls
