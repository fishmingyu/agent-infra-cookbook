"""Scripted model replies and local HTTP data for offline examples."""

import json


def one_tool_chat(**kwargs):
    return json.dumps({"model": "offline", "choices": [{"index": 0,
        "message": {"role": "assistant", "content": None, "tool_calls": [{
            "id": "sum", "type": "function", "function": {
                "name": "add", "arguments": '{"a":2,"b":3}',
            },
        }]}, "finish_reason": "tool_calls"}]})
