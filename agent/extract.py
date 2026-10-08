"""Pull the fields we need out of a response body.

The body (or, when streaming, each SSE chunk) is parsed with `json.loads`,
then we read the few fields we care about: model, reasoning, content,
finish_reason, usage and error. Only the first choice (`index` 0) is used.
"""

import json

from agent.errors import ExtractionError, status_error


def parse(text: str) -> dict:
    """Parse one JSON object, raising ExtractionError if it is not one."""
    try:
        data = json.loads(text)
    except json.JSONDecodeError as e:
        raise ExtractionError(f"invalid JSON: {e}") from None
    except RecursionError:
        raise ExtractionError("JSON nested too deeply") from None
    if not isinstance(data, dict):
        raise ExtractionError(f"expected a JSON object, got {type(data).__name__}")
    return data


def check_error(data: dict, text: str) -> None:
    """Raise if the body carries an `error` object instead of (or inside) a result."""
    error = data.get("error")
    if not error:
        return
    code = error.get("code") if isinstance(error, dict) else None
    raise status_error(code if isinstance(code, int) else 0, text)


def as_object(value, what: str) -> dict:
    """`value` as a dict: None becomes {}, anything else that is not a dict is an error."""
    if value is None:
        return {}
    if not isinstance(value, dict):
        raise ExtractionError(f"expected `{what}` to be an object, got {type(value).__name__}")
    return value


def first_choice(data: dict) -> dict | None:
    choices = data.get("choices")
    if not isinstance(choices, list):
        return None
    return next((c for c in choices if isinstance(c, dict) and c.get("index", 0) == 0), None)


def content_text(content) -> str | None:
    """`content` is usually a string, but may be a list of parts like `{"type": "text", "text": ...}`."""
    if content is None or isinstance(content, str):
        return content
    if isinstance(content, list):
        texts = [p.get("text") for p in content if isinstance(p, dict) and p.get("type") == "text"]
        return "".join(t for t in texts if isinstance(t, str)) or None
    raise ExtractionError(f"unexpected `content` of type {type(content).__name__}")


def reasoning_text(message: dict) -> str | None:
    """A reasoning model's thinking. OpenRouter calls it `reasoning`; some
    OpenAI-compatible servers (vLLM, DeepSeek) call it `reasoning_content`."""
    value = message.get("reasoning") or message.get("reasoning_content")
    return value if isinstance(value, str) else None


def extract_response(text: str) -> dict:
    """All the fields we need from a non-streaming response body."""
    data = parse(text)
    check_error(data, text)
    choice = first_choice(data) or {}
    message = as_object(choice.get("message"), "message")
    return {
        "model": data.get("model"),
        "reasoning": reasoning_text(message),
        "content": content_text(message.get("content")),
        "finish_reason": choice.get("finish_reason"),
        "usage": data.get("usage"),
    }
