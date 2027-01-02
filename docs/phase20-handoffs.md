# Handoffs

A conversation can move to work that needs other instructions and tools, while
the next agent still needs everything said so far. A handoff gives it both: the
model passes the conversation to another agent by calling `transfer_to_<name>`,
and from the next request that agent's instructions and tools apply, over the
same history.

An agent here is a set of instructions and tools, which the code calls a `Role`.
The agents take turns on one session, where a
[subagent](phase5-subagents.md) has a session of its own.

This is the decentralized handoff of OpenAI Swarm, the Agents SDK, LangGraph
Swarm, AutoGen's `Swarm` and ADK's `transfer_to_agent`: one agent answers at a
time, and none of them is in charge. It is not the context layer's
[source-bound handoff](reference/branches.md) between branches, nor the
"handoff summary" a compaction writes.

## Run it

After the [setup](../README.md#quickstart), run the offline example:

```bash
uv run python -m examples.52_handoffs
```

```text
you: Why was my hotel refund rejected?
  request 1  triage  2 messages  tools: transfer_to_policy, transfer_to_writer
             calls transfer_to_policy
  request 2  policy  4 messages  tools: read_policy, transfer_to_triage, transfer_to_writer
             calls read_policy
  request 3  policy  6 messages  tools: read_policy, transfer_to_triage, transfer_to_writer
answer: It was rejected under the expense rules: hotel refunds need an itemized receipt, and a card statement is not one.
active agent: policy
you: Add it to the July report
  request 4  policy  8 messages  tools: read_policy, transfer_to_triage, transfer_to_writer
             calls transfer_to_writer
  request 5  writer  10 messages  tools: read_draft, add_to_draft, transfer_to_policy
             calls add_to_draft
  request 6  writer  12 messages  tools: read_draft, add_to_draft, transfer_to_policy
answer: Added it to the July report.
active agent: writer
July report: It was rejected under the expense rules: hotel refunds need an itemized receipt, and a card statement is not one.
```

Scripted replies stand in for the model: each finds the active agent at the end
of the system prompt, and answers from the tool results that really came back.
The report assistant has three agents. `triage` hands the refund question to
`policy`, which reads the expense rules and answers. The user's second message
starts with `policy`, since the session keeps which agent is active, and
`policy` hands it to `writer`. The message count only grows: every agent reads the whole
conversation, and `writer` copies `policy`'s answer from it.

## Set up handoffs

```python
from agent import Agent
from agent.ext.agents.handoffs import Handoffs, Role

# read_policy, read_draft and add_to_draft are Tools, as in examples/52_handoffs.py
roles = {
    "triage": Role("Hand refund questions to policy and report changes to writer.", []),
    "policy": Role("Answer from the expense rules.", [read_policy]),
    "writer": Role("Change the July report with the draft tools.", [read_draft, add_to_draft], to=("policy",)),
}
handoffs = Handoffs(roles, start="triage")
agent = Agent(system_prompt="You help with expense reports.", tools=handoffs.tools(), extensions=[handoffs])
```

A `Role` holds an agent's instructions, which join the system prompt, its tools
and the agents it may hand to; an empty `to` means every other one. `start`
answers first. One `Agent` object runs them all. Its registry holds the tools of
every agent, which `handoffs.tools()` lists once each, and it runs
`handoffs.extension()`, an
[extension](reference/request-pipeline.md#extension-stages) that adds nothing
to the loop. The extension plays four parts, each reading the active agent from
its state:

| Part | What it does |
| --- | --- |
| `prompt(view)` | appends the active agent's instructions to the system prompt |
| `tools(view)` | supplies one `transfer_to_<name>` for each agent the active one may hand to |
| `allowed_tools(view)` | leaves only the active agent's tools and those transfer tools in the request; a call to any other tool in the registry is answered as an unknown tool |
| `request(action, value, state)` | turns a transfer into the new state, or refuses it |

Only the transfer tools are the extension's own. An agent's tools run as any
tool in the registry does, and see the run's context as the caller passed it;
none of them can change which agent is active.

## What a handoff changes

Compare requests 1 and 2 of the example. The app's own prompt is the same, the
instructions after it are `policy`'s instead of `triage`'s, and the tools are
`policy`'s. The messages are the same messages with two more at the end: the
assistant's call to `transfer_to_policy` and its result,
`{"from": "triage", "to": "policy"}`. Nothing is removed or rewritten, so
`policy` sees the question and that `triage` passed it on.

A handoff does not return. A subagent's answer goes back to its parent; here
the new agent answers the user, and keeps answering, until it transfers again.

## When the change takes effect

The active agent lives in the extension's state, `{"active": "policy",
"handoffs": 1, "user_requests": 1}`, and only a transfer tool changes it,
through the extension's own action, `handoffs.transfer`. As with every
[owned change](reference/request-pipeline.md#owned-changes-and-whole-batches),
the new state is published with the complete tool batch, in the same session
write, and the next request is the first to see it.

So the rest of the transfer's batch still runs as the old agent. In a response
that calls `transfer_to_policy` and then `read_policy`, `read_policy` is an
unknown tool: `triage` was asked, and `triage` does not have it.

## Several transfers in one response

A model that may call several tools at once can ask for two transfers in one
response. The first counts. Each later one is refused, as the tool's error,
with the name of the agent that took over:

```json
{"error": {"type": "ValueError", "message": "writer took over earlier in this batch; only the first transfer counts"}}
```

The frameworks disagree here. The Agents SDK and AutoGen take the first
transfer; OpenAI Swarm takes the last, since each overwrites the one before.
The [reference](reference/handoffs.md#several-transfers-in-one-batch) links
the code.

## Stop a ping-pong

Two agents that each think the other should answer can pass a request back and
forth until `max_turns` ends the run. `max_handoffs`, 8 by default, bounds the
transfers made while answering one user request. One past it is refused, and
the agent that asked keeps the conversation:

```json
{"error": {"type": "ValueError", "message": "this request has been handed on 8 times, the most allowed; answer it as policy"}}
```

The count belongs to the user request: the state keeps how many user requests
the history held when it counted. A new user request starts again at 0; a
resumed one, which adds no user message, keeps its count.

## What survives

The state is stored with the batch, so whatever keeps the history keeps the
active agent:

- A `JSONSession` saved and loaded, or a `SQLiteSession` reopened, starts its
  next request with the agent that was active.
- A `DurableSession` keeps the pending state with each saved tool result. When
  the batch with the transfer was saved but not published, `resume()` publishes
  it with its state, without running the transfer again. A transfer that
  started but has no saved result is answered as interrupted, and the agent
  stays, unless the transfer tools are replay-safe; they have no effect outside
  the state, so pass `DurableSession(path, replay_safe=[f"transfer_to_{name}" for name in roles])`.
- Compaction never removes state records. After a summary has replaced the
  transfer call in what the model sees, the state still names the active agent,
  which could no longer be read from the transcript.

[test_handoffs.py](../tests/test_handoffs.py) checks each of these, and that a
streamed run leaves the same history and state as a synchronous one.

## What a handoff costs

The history stays and the prompt changes. A provider that caches prompt
prefixes matches a request from its start up to the first difference. A handoff
makes one at the agent's instructions, and changes the tools with it.

Where tool definitions come first in a request, as they do for the providers
[Prompt Caching](phase6-context-engineering.md#keep-the-prefix-stable)
describes, the first request after a handoff reads nothing from the cache.
Where they do not, the app's prompt before the instructions still matches, and
the rest is read again. Either way it happens once, on the first request after
the handoff. Each handoff is also a model request of its own, which answers
nothing.

A long conversation that changes hands often pays for its history each time.
Keep the agents few, put what they share in the app's prompt, and hand off when
the work changes, not for every message.

## Handoffs or subagents

| | Handoff | [Subagent](phase5-subagents.md) |
| --- | --- | --- |
| Who answers the user | the new agent | the parent, after reading the child's result |
| What the other side reads | the whole conversation | only its task |
| Does control come back | no, unless it transfers again | yes, as a tool result or a notice |
| Parallel | no, one agent at a time | yes, children run in threads |
| Where it lives | the active agent, in extension state stored with the batch | child records in the `Subagents` object, in memory |
| Context cost | each handoff reads the history again after the new instructions | each child starts on a short history of its own |

Hand off when the conversation moves to work that needs other instructions and
tools, and the new agent should see everything said so far. Delegate when a
bounded task can be written down and its result is all the parent needs.
LangChain's comparison of the two on one multi-domain request counts "Subagents
5 calls, ~9K tokens; Handoffs 7+ calls, ~14K+ tokens"
([multi-agent](https://docs.langchain.com/oss/python/langchain/multi-agent),
read 2026-11-25); that is one example, not a rule.

## Boundaries

- An agent reads the whole history. There is no input filter, summary or
  separate history per agent.
- An agent has no model of its own: routing sees the run's context and usage,
  not the extension's state.
- A transfer carries no arguments, such as a reason; the new agent reads the
  conversation instead.
- A request offers only the active agent's tools and its transfer tools. A tool
  in the registry that no `Role` lists is never offered.
- A tool another extension supplies, such as memory's `remember`, is offered
  only to an agent that lists it. Leave it out of the registry then, since its own
  extension adds it already: a name in both raises `duplicate tool name`.
- A session whose saved active agent was removed from `roles` stops with
  `ConfigError` before its next request; a state migration names a current one.

## Design notes

These projects were read on 2026-11-25 at the commits shown:

- OpenAI Swarm, 6af0b4c: a function that returns an `Agent` switches the
  active agent after the batch
  ([core.py](https://github.com/openai/swarm/blob/6af0b4caf37dca4526dfd98e9fbd8ce36e7eeb22/swarm/core.py#L280-L286)),
  and "the system prompt will change, but the chat history will not"
  ([README](https://github.com/openai/swarm/blob/6af0b4caf37dca4526dfd98e9fbd8ce36e7eeb22/README.md#L167));
  the last handoff in a response wins. It keeps no state between calls.
- OpenAI Agents SDK, 6afdd47: a handoff is a tool named
  `transfer_to_<agent_name>`, the new agent sees the whole history by default,
  and the first of several handoffs wins
  ([handoffs](https://github.com/openai/openai-agents-python/blob/6afdd47b4fab14d61e0e6f7c002e6ec9b36fcd71/docs/handoffs.md)).
  The application carries `result.last_agent` to the next turn itself.
- LangGraph Swarm, 8956b13: `transfer_to_<agent>` takes no arguments and sets
  `active_agent` in graph state, which a checkpointer saves, so the next turn
  starts with the agent that was active
  ([handoff.py](https://github.com/langchain-ai/langgraph-swarm-py/blob/8956b138bbb475b00c98d040176dbb8da667c612/langgraph_swarm/handoff.py#L43-L96)).
  The state kept here plays that part.
- AutoGen AgentChat, 8390985: the next speaker is the target of the latest
  `HandoffMessage`, and only the first handoff in a response runs
  ([_swarm_group_chat.py](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-agentchat/src/autogen_agentchat/teams/_group_chat/_swarm_group_chat.py#L82-L98)).
- Google ADK, 03725e8: one `transfer_to_agent` tool whose `agent_name` is an
  enum of the valid targets
  ([transfer_to_agent_tool.py](https://github.com/google/adk-python/blob/03725e8c67ca27b2c07569797a0c18e867e0b217/src/google/adk/tools/transfer_to_agent_tool.py#L49-L118)),
  and the runner picks the agent that replied last from the session's events.

One tool per target, as the Agents SDK and LangGraph do, lets `allowed_tools`
leave out a target an agent may not reach, so the model never sees it.

Read [handoffs.py](../agent/ext/agents/handoffs.py) for the implementation,
[the reference](reference/handoffs.md) for the exact contract and
[52_handoffs.py](../examples/52_handoffs.py) for the example.
