"""Phase 1, offline: a streamed reply arrives in pieces; its text can be shown as it comes, its call runs only after.

A scripted provider streams the reply the Streaming lesson plays to "Compute 2 + 3." with the add tool on offer: a
sentence, then a call whose arguments arrive a few characters at a time. `iter_sse_data` reads each event's data and
`StreamAccumulator` joins the pieces, as the runtime's model client does. Each piece is printed as it lands; the call
is printed once the stream has ended with [DONE], since a call cut off halfway must not run.
"""

import json
from contextlib import closing

from agent import ScriptedClient, StreamAccumulator, iter_sse_data

ADD = {"type": "function", "function": {"name": "add", "description": "Add two numbers.", "parameters": {
    "type": "object", "properties": {"a": {"type": "number"}, "b": {"type": "number"}}, "required": ["a", "b"]}}}
# The pieces the provider sends, two words at a time, as the book's scripted model sends them.
TEXT = ["Let me ", "add those."]
ARGUMENTS = ['{"a": 2, ', '"b": 3}']


def stream(messages, model, **params):
    """The SSE lines of the reply: each event a data line and a blank line, then [DONE]."""
    def event(delta, finish=None):
        return {"model": model, "choices": [{"index": 0, "delta": delta, "finish_reason": finish}]}

    events = [event({"role": "assistant", "content": ""}), *(event({"content": piece}) for piece in TEXT),
              event({"tool_calls": [{"index": 0, "id": "call_1", "type": "function",
                                     "function": {"name": "add", "arguments": ""}}]}),
              *(event({"tool_calls": [{"index": 0, "function": {"arguments": piece}}]}) for piece in ARGUMENTS),
              event({}, "tool_calls")]
    for data in [*map(json.dumps, events), "[DONE]"]:
        yield f"data: {data}"
        yield ""


client = ScriptedClient(lambda **request: "", stream=stream)
accumulated = StreamAccumulator()
print("user:      Compute 2 + 3.")
with closing(client.chat_stream([{"role": "user", "content": "Compute 2 + 3."}], model="offline", tools=[ADD])) as lines:
    for data in iter_sse_data(lines):
        new = accumulated.feed(data)
        delta = json.loads(data)["choices"][0]["delta"]
        if new["content"]:
            print("text:     ", json.dumps(new["content"]))
        for fragment in delta.get("tool_calls", []):
            if fragment["function"].get("name"):
                print("call:     ", fragment["function"]["name"], "(its arguments follow)")
            if fragment["function"].get("arguments"):
                print("arguments:", json.dumps(fragment["function"]["arguments"]))
result = accumulated.result()
print("finish:   ", result["finish_reason"])
for call in result["tool_calls"]:
    print("complete: ", f'{call["function"]["name"]}({call["function"]["arguments"]})', "may run now")
print("content:  ", json.dumps(result["content"]))
