"""Phase 1, offline: the model keeps no history, so the program sends the conversation again with every request.

The program keeps the conversation in a list, `messages`, and sends it whole with the second question; then it
runs the same two turns sending only the last message, as a bug might. A scripted model answers from what each
request carries, and finds the name only in the request that holds it.
"""

import json

from agent import ScriptedClient, extract_response

MODEL = "offline"
INTRO, ASK = "My name is Ada.", "What is my name?"


def model(messages, **params):
    """Answer from this request alone: nothing is kept between calls."""
    said = [message["content"] for message in messages if message["role"] == "user"]
    content = ("Hello, Ada." if messages[-1]["content"] == INTRO
               else "Your name is Ada." if INTRO in said else "I don't know your name.")
    message = {"role": "assistant", "content": content}
    return json.dumps({"model": MODEL, "choices": [{"index": 0, "message": message, "finish_reason": "stop"}]})


def roles(messages):
    return ", ".join(message["role"] for message in messages)


client = ScriptedClient(model)
for history in (True, False):
    print(f"---- send history: {'yes' if history else 'no'} ----")
    messages = [{"role": "user", "content": INTRO}]
    print("user:     ", INTRO)
    raw = client.chat(messages, model=MODEL)
    r = extract_response(raw, include_message=True)
    print("request 1:", roles(messages))
    print("assistant:", r["content"])
    messages.append(r["message"])
    messages.append({"role": "user", "content": ASK})
    print("user:     ", ASK)
    sent = messages if history else messages[-1:]
    raw = client.chat(sent, model=MODEL)
    r = extract_response(raw, include_message=True)
    print("request 2:", roles(sent))
    print("assistant:", r["content"])
    messages.append(r["message"])
    print("list:     ", roles(messages))
