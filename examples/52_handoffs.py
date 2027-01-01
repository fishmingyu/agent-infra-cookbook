"""Phase 20, offline: the report assistant passes one conversation between three agents.

triage hands the first question to policy, which reads the expense rules and answers. Each request carries the
active agent's instructions and offers only its tools and its transfer tools, over the same history. Which agent is
active is the handoffs extension's state, stored in the session with the tool batch, so the second user request
starts with policy; policy hands it to writer, which changes the July report. Scripted replies stand in for the
model: they read the agent from the end of the system prompt and answer from the real tool results.
"""

import json

from agent import Agent, JSONSession, ScriptedClient, Tool
from agent.ext.agents.handoffs import Handoffs, Role

POLICY = {"hotel": "hotel refunds need an itemized receipt, and a card statement is not one"}
DRAFT: list[str] = []  # the July report's lines


def read_policy(topic: str) -> str:
    return POLICY.get(topic, f"the rules say nothing about {topic}")


def read_draft() -> list[str]:
    return list(DRAFT)


def add_to_draft(line: str) -> dict:
    DRAFT.append(line)
    return {"month": "July", "lines": len(DRAFT)}


ROLES = {  # the agents: the instructions and the tools of each
    "triage": Role("You are triage. Hand questions about expenses and refunds to policy, and changes to the "
                   "report to writer. Do not answer yourself.", []),
    "policy": Role("You are policy. Answer from the expense rules, which read_policy returns. Hand changes to "
                   "the report to writer.", [
                       Tool("read_policy", "Read the expense rules on one topic",
                            {"type": "object", "properties": {"topic": {"type": "string"}}, "required": ["topic"]},
                            read_policy)]),
    "writer": Role("You are writer. Change the July report with the draft tools, then say what changed.", [
        Tool("read_draft", "Read the lines of the July report", {"type": "object", "properties": {}}, read_draft),
        Tool("add_to_draft", "Add one line to the July report",
             {"type": "object", "properties": {"line": {"type": "string"}}, "required": ["line"]}, add_to_draft),
    ], to=("policy",)),
}


def model(requests):
    """Authored replies: the agent comes from the system prompt, the results from the tools that ran."""
    def respond(messages, tools=(), **options):
        role = next(name for name, role in ROLES.items() if messages[0]["content"].endswith(role.prompt))
        offered = [tool["function"]["name"] for tool in tools]
        requests.append(role)
        print(f"  request {len(requests)}  {role:6}  {len(messages)} messages  tools: {', '.join(offered)}")
        last = max(index for index, message in enumerate(messages) if message["role"] == "user")
        report, since = "report" in messages[last]["content"], messages[last + 1:]
        names = {call["id"]: call["function"]["name"] for message in since
                 for call in message.get("tool_calls") or ()}
        done = {names[message["tool_call_id"]]: message["content"] for message in since if message["role"] == "tool"}
        answers = [message["content"] for message in messages[:last]
                   if message["role"] == "assistant" and message.get("content")]
        if role == "triage":
            call = ("transfer_to_writer" if report else "transfer_to_policy", {})
        elif role == "policy" and report:
            call = ("transfer_to_writer", {})
        elif role == "policy" and "read_policy" not in done:
            call = ("read_policy", {"topic": "hotel"})
        elif role == "policy":
            call, text = None, f"It was rejected under the expense rules: {done['read_policy']}."
        elif "add_to_draft" not in done:
            call = ("add_to_draft", {"line": answers[-1]})  # policy's answer, read from the shared history
        else:
            call, text = None, "Added it to the July report."
        if call is not None:
            print(f"             calls {call[0]}")
            message = {"role": "assistant", "content": None, "tool_calls": [{
                "id": f"call-{len(requests)}", "type": "function",
                "function": {"name": call[0], "arguments": json.dumps(call[1])}}]}
        else:
            message = {"role": "assistant", "content": text}
        return json.dumps({"model": "offline", "choices": [
            {"message": message, "finish_reason": "tool_calls" if call is not None else "stop"}]})
    return respond


def main():
    DRAFT.clear()
    requests = []
    handoffs = Handoffs(ROLES, start="triage")
    agent = Agent(model="offline", system_prompt="You help with expense reports.", tools=handoffs.tools(),
                  extensions=[handoffs], client=ScriptedClient(model(requests)), compact_at=None)
    session = JSONSession()
    for prompt in ("Why was my hotel refund rejected?", "Add it to the July report"):
        print(f"you: {prompt}")
        result = agent.run(prompt, session=session)
        print(f"answer: {result.content}")
        print(f"active agent: {result.extension_state['handoffs']['active']}")
    for line in DRAFT:
        print(f"July report: {line}")


if __name__ == "__main__":
    main()
