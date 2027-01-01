# Handoffs reference

For the walkthrough, start with [Handoffs](../phase20-handoffs.md).

## Roles and options

`Role(prompt, tools, to=())` and `Handoffs(roles, *, start, max_handoffs=8)` are
in [handoffs.py](../../agent/ext/agents/handoffs.py). A role is one of the agents the
walkthrough speaks of: its instructions, its tools and the agents it may hand to.
Connect the roles at two points:

```python
handoffs = Handoffs(roles, start="triage")
agent = Agent(tools=handoffs.tools(), extensions=[handoffs])
```

`handoffs.tools()` lists every role's tools, each once, for the agent's
registry. The runtime calls `handoffs.extension()` for the extension, named
`handoffs`, as it does for `Memory` and `Catalog`.

| Field | Meaning |
| --- | --- |
| `roles` | Maps each role's name to its `Role`. A name is 1 to 52 letters, digits, `_` or `-`, so that `transfer_to_<name>` is a valid function name of at most 64 characters |
| `Role.prompt` | The role's section of the system prompt. An empty prompt adds no section |
| `Role.tools` | The tools offered while the role is active. Roles may share a tool; `tools()` lists it once |
| `Role.to` | The roles this role may hand to, in the order their transfer tools are offered. Empty means every other role, in the order of `roles` |
| `start` | The role that answers a conversation's first request |
| `max_handoffs` | The transfers allowed while answering one user request |

The constructor raises `ValueError` for an empty `roles`, a role name outside
that pattern, a `to` that names an unknown role or the role itself, two
different tools with one name, in one role or in two, a role tool named
`transfer_to_<role>` for a role in `roles`, a `start` that is not a role, and a
`max_handoffs` below 1. These are the options of a run; values are checked, not
types.

## What each request gets

The extension reads the active role from its state when a request is
assembled, and contributes through the ordinary [extension roles](request-pipeline.md#extension-stages):

| Role | Returns |
| --- | --- |
| `prompt(view)` | The active role's `prompt`, appended to the system prompt after a blank line, among the other extensions' sections in their order |
| `tools(view)` | One transfer tool for each role in the active role's `to` |
| `allowed_tools(view)` | The names of the active role's tools and those transfer tools. Every other tool is left out of the request; a call to one is answered as `unknown tool: NAME`, which the loop already does for a tool the request did not offer |
| `initial_state()` | `{"active": start, "handoffs": 0, "user_requests": 0}` |
| `request(action, value, state)` | The state after a `handoffs.transfer`, or `ValueError`; any other action raises `ValueError` |

Only the transfer tools are the extension's own, so only they can queue a
`handoffs.` action. A role's tools come from the registry and run as any tool
does: `run_context()` returns the caller's context, not an owned proxy.

A tool in the registry that no role lists is never offered. A tool another
extension adds, such as `Memory`'s `remember`, is offered to a role that lists
it; leave it out of the registry then, since its extension adds it already,
and a name in both raises `duplicate tool name` at the first request.

The allowed set intersects with every other extension's, so a
[`Capabilities`](capabilities.md) policy must allow the transfer tools by name
for a run to see them. A `Hook` still changes the request after the extension;
it cannot add back a tool the allowed set left out.

A saved active role that is not in `roles`, because the roles changed since the
session was saved, raises `ConfigError` while the request is assembled, before
it is sent. To move saved sessions to the current roles, pass
`handoffs.extension()` itself in `extensions`, with a higher `version` and a
`migrate(old_version, state)` that names a current role; see
[session configuration](request-pipeline.md#full-session-log).

## The transfer tool

`transfer_to_<name>` takes no arguments; its schema is
`{"type": "object", "properties": {}, "additionalProperties": false}`. Its
description is "Hand this conversation to NAME, which answers from the next
reply on with its own instructions and tools. It does not hand it back unless
it transfers again." It needs no approval.

A call queues the owned action `handoffs.transfer` with
`{"from": active, "to": name, "user_requests": k}`, where `k` counts the `user`
and `input` entries of the history when the request was assembled, and returns
`{"from": active, "to": name}`. The tool's result is in the batch at once; the
state changes only when the whole batch is stored. A call with arguments fails
with the `TypeError` Python raises for an unexpected keyword.

`request()` refuses a transfer with `ValueError`, which the registry sends as
`{"error": {"type": "ValueError", "message": ...}}`. A refused transfer queues
nothing, and the active role stays:

| When | Message |
| --- | --- |
| an earlier call in the same batch transferred already | `NAME took over earlier in this batch; only the first transfer counts`, where NAME is the role that took over |
| this user request has had `max_handoffs` transfers | `this request has been handed on N times, the most allowed; answer it as ACTIVE` |

The first check reads `state`, which within a batch is the pending state the
first transfer left: its active role is no longer the `from` of a later call.

## State

The state is `{"active": name, "handoffs": n, "user_requests": k}`: the role
that answers, and `n` transfers counted while the history held `k` user
requests. A transfer whose `user_requests` differs from the state's starts the
count at 0 again, so each new user request, or steering input, gets
`max_handoffs` transfers; a resumed request, which adds no user entry, keeps
its count.

The state follows the runtime's [owned-change contract](request-pipeline.md#owned-changes-and-whole-batches):

- The whole new state is published with the complete tool batch, as a `state`
  record in the same session write. A failed write leaves the earlier state.
- Every call in the batch runs with the request's registry: a call to the new
  role's tool in the transfer's own batch is an unknown tool. The request's
  view, and so its prompt and tools, stays as it was; only `request()` sees the
  pending state an earlier transfer of the batch queued.
- A `DurableSession` keeps the pending state with each saved tool result, so a
  batch whose publication failed is recovered with its transfer, which does not
  run again. A transfer that started but has no saved result is answered as
  interrupted unless its name is in `replay_safe`; the transfer tools touch
  nothing but the state, so
  `DurableSession(path, replay_safe=[f"transfer_to_{name}" for name in roles])`
  is safe, and lets recovery run such a transfer again.
- Compaction replaces conversation entries in the model's view and never
  removes `state` records. A summary may hide the transfer call; the next
  request still has the role it named.
- `get_items()` and the provider's messages never hold the state; `get_log()`
  does. A cold `resume()` restores it before the first request.

## Several transfers in one batch

Frameworks pick different transfers when one response asks for several:

| Framework | Takes | Source |
| --- | --- | --- |
| OpenAI Agents SDK | the first; the others get "Multiple handoffs detected, ignoring this one." | [turn_resolution.py, 6afdd47](https://github.com/openai/openai-agents-python/blob/6afdd47b4fab14d61e0e6f7c002e6ec9b36fcd71/src/agents/run_internal/turn_resolution.py#L581-L645) |
| AutoGen AgentChat | the first ("Only the first is executed") and warns to turn off parallel tool calls | [_assistant_agent.py, 8390985](https://github.com/microsoft/autogen/blob/8390985108cb1e3881f5f7297765758d8ad2540c/python/packages/autogen-agentchat/src/autogen_agentchat/agents/_assistant_agent.py#L1328-L1403) |
| OpenAI Swarm | the last: each handoff overwrites the one before | [core.py, 6af0b4c](https://github.com/openai/swarm/blob/6af0b4caf37dca4526dfd98e9fbd8ce36e7eeb22/swarm/core.py#L134-L135) |
| This extension | the first; the others are refused with the name of the role that took over | [handoffs.py](../../agent/ext/agents/handoffs.py) |

Taking the first follows the order the loop runs a batch in, the order the
model sent its calls: the first transfer runs first, and each later one finds
the state it left.

## Not included

- No input filter or summary for the new role: it reads the whole history, as
  the Agents SDK does by default. Its `input_filter` and `nest_handoff_history`
  have no counterpart here.
- No model per role. `route(view)` sees the run's context and usage, not
  extension state.
- No arguments on a transfer, such as a reason or a task description.
- One role at a time, in one thread. For work in parallel, use
  [subagents](../phase5-subagents.md).
