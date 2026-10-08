"""Scripted model replies and local HTTP data for offline examples."""

import json


def one_tool_chat(**kwargs):
    return json.dumps({"model": "offline", "choices": [{"index": 0,
        "message": {"role": "assistant", "content": None, "tool_calls": [{
            "id": "sum", "type": "function", "function": {
                "name": "add", "arguments": '{"a":2,"b":3}',
            },
        }]}, "finish_reason": "tool_calls"}]})


def arithmetic_chat():
    def call(call_id, a, b):
        return {"id": call_id, "type": "function", "function": {
            "name": "add", "arguments": json.dumps({"a": a, "b": b}),
        }}

    def respond(messages, **kwargs):
        results = [json.loads(message["content"]) for message in messages if message["role"] == "tool"]
        if any(isinstance(result, dict) and "error" in result for result in results):
            raise RuntimeError("offline arithmetic tool failed; check the tool configuration")
        if not results:
            message = {"role": "assistant", "content": None, "tool_calls": [call("a", 2, 3), call("b", 4, 5)]}
        elif len(results) == 2:
            message = {"role": "assistant", "content": None, "tool_calls": [call("c", *results)]}
        elif len(results) == 3:
            message = {"role": "assistant", "content": f"(2 + 3) + (4 + 5) = {results[-1]}."}
        else:
            raise RuntimeError("unexpected offline arithmetic tool results")
        return json.dumps({"choices": [{"index": 0, "message": message,
            "finish_reason": "tool_calls" if message.get("tool_calls") else "stop"}]})
    return respond
