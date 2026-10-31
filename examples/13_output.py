"""Phase 6, offline: ask for an answer that matches a JSON schema, and send back one that does not.

The scripted model first answers in prose, then with JSON that misses a field,
then with JSON that matches. Each answer that fails the check comes back to it as
a notice saying what is wrong; the run's `output` holds the decoded answer.
"""

import json

from agent import Agent, ScriptedClient

CONTACT = {"type": "object", "properties": {
    "name": {"type": "string"},
    "email": {"type": "string"},
    "role": {"enum": ["viewer", "editor"]},
}, "required": ["name", "email", "role"], "additionalProperties": False}

ANSWERS = iter(["Ada Lovelace can edit; write to ada@example.com.",
                '{"name": "Ada Lovelace", "email": "ada@example.com"}',
                '```json\n{"name": "Ada Lovelace", "email": "ada@example.com", "role": "editor"}\n```'])


def model(messages, response_format=None, **params):
    if len(messages) == 1:
        print("asked for:", json.dumps(response_format)[:80] + "...")
    message = {"role": "assistant", "content": next(ANSWERS)}
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": "stop"}]})


agent = Agent(model="offline", client=ScriptedClient(model), compact_at=None)
result = agent.run("Ada Lovelace (ada@example.com) edits the drafts. Give her contact as JSON.",
                   output_schema=CONTACT, max_turns=3)
for message in result.messages[1:]:
    print(f"{message['role']}: {message['content']}")
print("output:", result.output)
print("model turns:", result.turns)
