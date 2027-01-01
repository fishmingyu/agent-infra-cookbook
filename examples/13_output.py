"""Phase 6, offline: ask for an answer that matches a JSON schema, and send back one that does not.

The scripted model first answers in prose, then with JSON whose population is
text rather than a number, then with JSON that matches. Each answer that fails the check comes back to it as
a notice saying what is wrong; the run's `output` holds the decoded answer.
"""

import json

from agent import Agent, ScriptedClient

FACTS = {"type": "object", "properties": {
    "country": {"type": "string"},
    "population": {"type": "number"},
}, "required": ["country", "population"], "additionalProperties": False}

ANSWERS = iter(["France has about 68 million people.",
                '{"country": "France", "population": "68 million"}',
                '```json\n{"country": "France", "population": 68000000}\n```'])


def model(messages, response_format=None, **params):
    if len(messages) == 1:
        print("asked for:", json.dumps(response_format)[:80] + "...")
    message = {"role": "assistant", "content": next(ANSWERS)}
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": "stop"}]})


agent = Agent(model="offline", client=ScriptedClient(model), compact_at=None)
result = agent.run("Return France's population as a JSON object.", output_schema=FACTS, max_turns=3)
for message in result.messages[1:]:
    print(f"{message['role']}: {message['content']}")
print("output:", result.output)
print("model turns:", result.turns)
