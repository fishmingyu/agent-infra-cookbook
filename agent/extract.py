"""Pull the fields we need out of a response body.

The body (or, when streaming, each SSE chunk) is parsed with `json.loads`,
then we read the few fields we care about: model, reasoning, content, refusal, tool_calls,
finish_reason, usage and error. Only the first choice (`index` 0) is used.
"""

import json

from agent.errors import ExtractionError, status_error


def parse(text: str) -> dict:
    """Parse one JSON object, raising ExtractionError if it is not one."""
    try:
        data = json.loads(text)
    except ValueError as e:  # JSONDecodeError, or an integer too long to convert (Python 3.11+)
        raise ExtractionError(f"invalid JSON: {e}") from None
    except RecursionError:
        raise ExtractionError("JSON nested too deeply") from None
    if not isinstance(data, dict):
        raise ExtractionError(f"expected a JSON object, got {type(data).__name__}")
    return data


def raise_error(error, text: str, partial: dict | None = None):
    """Raise the APIStatusError for an `error` object found in response `text`.

    `partial` is what was generated before the failure, if anything.
    """
    code = error.get("code") if isinstance(error, dict) else None
    message = error.get("message") if isinstance(error, dict) else None
    exc = status_error(code if isinstance(code, int) else 0, text, message if isinstance(message, str) else None)
    exc.partial = partial
    raise exc


def check_error(data: dict, text: str) -> None:
    """Raise if the body carries a top-level `error` object instead of a result."""
    if error := data.get("error"):
        partial = {"usage": data["usage"]} if data.get("usage") is not None else None
        raise_error(error, text, partial=partial)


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


def refusal_text(message: dict) -> str | None:
    """Refusals are separate from ordinary answer content."""
    value = message.get("refusal")
    return value if isinstance(value, str) else None


def check_tool_calls(calls: list) -> None:
    """Require complete function calls with distinct, nonempty IDs (streamed or not)."""
    ids: set[str] = set()
    for call in calls:
        if not isinstance(call, dict):
            raise ExtractionError("tool call must be an object")
        call_id, function = call.get("id"), call.get("function")
        if not isinstance(call_id, str) or not call_id or call_id in ids:
            raise ExtractionError("tool calls require distinct nonempty IDs")
        if (call.get("type") != "function" or not isinstance(function, dict)
                or not isinstance(function.get("name"), str) or not function["name"]
                or not isinstance(function.get("arguments"), str)):
            raise ExtractionError("invalid function tool call")
        ids.add(call_id)


def extract_response(text: str, *, include_message: bool = False) -> dict:
    """Extract choice 0, optionally keeping the full message for tool feedback."""
    data = parse(text)
    check_error(data, text)
    try:
        choice = first_choice(data) or {}
        message = as_object(choice.get("message"), "message")
        calls = message.get("tool_calls")
        result = {
            "model": data.get("model"),
            "reasoning": reasoning_text(message),
            "content": content_text(message.get("content")),
            "refusal": refusal_text(message),
            "tool_calls": calls or [],
            "finish_reason": choice.get("finish_reason"),
            "usage": data.get("usage"),
        }
        if error := choice.get("error"):  # failed mid-generation: HTTP 200, finish_reason "error"
            raise_error(error, text, partial=result)
        if calls is not None and not isinstance(calls, list):
            raise ExtractionError("tool_calls must be a list")
        check_tool_calls(calls or [])
        if include_message:
            result["message"] = message
        return result
    except ExtractionError as error:
        if data.get("usage") is not None:
            error.partial = {"usage": data["usage"]}
        raise
