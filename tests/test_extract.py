import pytest

from agent.errors import APIStatusError, AuthenticationError, ExtractionError
from agent.extract import extract_response

PLAIN = r'''{"id":"gen-1","model":"openai/gpt-4o-mini","choices":[{"finish_reason":"stop","native_finish_reason":"stop","index":0,"message":{"role":"assistant","content":"Hello!\nHe said \"hi\" \u4f60\u597d \ud83d\ude00 C:\\tmp"}}],"usage":{"prompt_tokens":12,"completion_tokens":7,"total_tokens":19,"cost":0.00012}}'''


def test_plain_text_response():
    r = extract_response(PLAIN)
    assert r["content"] == 'Hello!\nHe said "hi" 你好 😀 C:\\tmp'
    assert r["finish_reason"] == "stop"
    assert r["usage"] == {"prompt_tokens": 12, "completion_tokens": 7, "total_tokens": 19, "cost": 0.00012}


def test_error_status_and_message():
    with pytest.raises(APIStatusError) as e:
        extract_response('{"error":{"message":"Invalid model","code":400}}')
    assert e.value.status == 400
    assert e.value.message == "Invalid model"
    assert e.value.body == '{"error":{"message":"Invalid model","code":400}}'
    assert str(e.value) == "HTTP 400: Invalid model"


def test_only_first_choice_is_used():
    text = '{"choices":[{"index":1,"message":{"content":"second"}},{"index":0,"message":{"content":"first"}}]}'
    assert extract_response(text)["content"] == "first"


def test_content_as_list_of_parts():
    text = '{"choices":[{"message":{"content":[{"type":"text","text":"Hel"},{"type":"image_url"},{"type":"text","text":"lo"}]}}]}'
    assert extract_response(text)["content"] == "Hello"


def test_error_body_raises():
    with pytest.raises(AuthenticationError) as e:
        extract_response('{"error":{"message":"No auth credentials found","code":401}}')
    assert e.value.status == 401


@pytest.mark.parametrize("text", ['{"choices": [', "[1, 2]", "<html>Bad Gateway</html>"])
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
