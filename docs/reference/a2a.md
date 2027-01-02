# A2A reference

For the walkthrough, start with [Remote agents](../phase26-remote-agents.md). Both
classes are in [a2a.py](../../agent/ext/agents/a2a.py). They speak A2A 1.0 over its
JSON-RPC binding, as the [v1.0.1 specification](https://github.com/a2aproject/A2A/blob/v1.0.1/docs/specification.md)
defines it.

## The server

`A2AServer(agent, *, name, description, skills=(), version="1.0.0", host="127.0.0.1", port=0, path="/a2a",
approve=None, token=None, public_url=None)`

| Option | Meaning |
| --- | --- |
| `agent` | The `Agent` that runs each task; its hooks run, with one more that reports each tool call. Its own [done check](verification.md), if it has one, rules on each answer, and the task does not say what it ruled |
| `name`, `description`, `version` | The card's fields of the same names |
| `skills` | The card's skills, each `{"id", "name", "description", "tags"}` and optionally `examples`; a skill without one of the four raises `ValueError` |
| `host`, `port` | Where to listen; port 0 picks a free one. `url` gives the base URL |
| `path` | Where JSON-RPC is served; it must start with `/` and differ from the card's path |
| `approve` | `approve(call)` for each call that needs approval; without it, such calls are rejected |
| `token` | When given, every JSON-RPC request needs `Authorization: Bearer <token>`; others get 401 |
| `public_url` | The base URL the card gives, and `url` returns, in place of the address the server listens on; required when `host` is every interface (`""`, `0.0.0.0` or `::`) |

`start()` serves in a background thread and returns `url`; `close()` cancels the
tasks still running and stops serving, and may be called before `start()`. Tasks
of different contexts run `agent` at the same time, so its tools must be safe to
call from several threads; a request that stops sending for 30 seconds is dropped. A `with` block does both. `card()` returns
the card, and `tasks` maps each task id to its record, for inspection.

### Methods

| Method | Params read | Result |
| --- | --- | --- |
| `SendMessage` | `message`, `configuration.returnImmediately`, `configuration.historyLength` | `{"task": Task}`, once the task ends unless `returnImmediately` |
| `SendStreamingMessage` | `message` | an SSE stream: `{"task"}` as submitted, then `{"statusUpdate"}` and `{"artifactUpdate"}` events, until the task ends |
| `GetTask` | `id`, `historyLength` | the Task |
| `ListTasks` | `contextId`, `status`, `pageSize` (1 to 100, default 50), `pageToken`, `historyLength`, `includeArtifacts` | `{tasks, nextPageToken, pageSize, totalSize}`, the most recently changed first; `nextPageToken` is `""` on the last page |
| `CancelTask` | `id` | the Task, after waiting up to 5 s for the run to stop |
| `SubscribeToTask` | `id` | an SSE stream: the Task as it is, then its updates until it ends |
| push notification config methods | | error -32003 |
| `GetExtendedAgentCard` | | error -32007 |

Each SSE event is one line, `data: {"jsonrpc": "2.0", "id": ..., "result": ...}`,
and the server closes the stream after the last. A status update before each tool
call has the state `TASK_STATE_WORKING` and the message `Calling <tool>`. After 15
seconds with no update the server sends the comment `: keepalive`, which a client
skips, so its read does not time out.

### What a request must be

The server checks each request where it arrives, in this order:

1. A body of known length, at most 1,000,000 bytes, or HTTP 411 or 413.
2. The JSON-RPC path, or HTTP 404, and the bearer token when one is set, or 401.
3. JSON, or -32700; a JSON-RPC 2.0 request with a method and a string or integer
   id, or -32600.
4. `A2A-Version: 1.0`, in a header or the `A2A-Version` query parameter; none means
   0.3, and anything but 1.0 gets -32009.
5. `params` an object, and the method's own checks: a `configuration` that is an
   object, with `returnImmediately` true or false and a `historyLength` of 0 or more,
   then a message with a `messageId`, the role `ROLE_USER` and at least one part
   (-32602), every part text (-32005), a contextId and taskId that are nonempty
   strings. All of these are checked before a task starts.

A message that names a `taskId` gets -32001 for an unknown task and -32004 for a
known one: each message starts a task of its own. A message to a context whose
task is still working gets -32004.

### Errors

| Code | Name | When |
| --- | --- | --- |
| -32700 | parse error | the body is not JSON |
| -32600 | invalid request | not a JSON-RPC 2.0 request with a method and an id |
| -32601 | method not found | a method A2A 1.0 does not have |
| -32602 | invalid params | params that break the method's rules |
| -32001 | `TaskNotFoundError` | no task with that id |
| -32002 | `TaskNotCancelableError` | `CancelTask` on a task that has ended |
| -32003 | `PushNotificationNotSupportedError` | any push notification config method |
| -32004 | `UnsupportedOperationError` | a message to a busy context or an earlier task, or a subscription to an ended task |
| -32005 | `ContentTypeNotSupportedError` | a part that is not text |
| -32007 | `ExtendedAgentCardNotConfiguredError` | `GetExtendedAgentCard` |
| -32009 | `VersionNotSupportedError` | an `A2A-Version` other than 1.0, or none |

An A2A error carries, as the specification asks, `data` with one
`google.rpc.ErrorInfo`: its `reason`, such as `TASK_NOT_FOUND`, and the domain
`a2a-protocol.org`.

## The client

`RemoteAgent(url, *, token_env_var=None, headers=None, timeout=30)` reads the card
from `url + "/.well-known/agent-card.json"` when it is made.

| Attribute or method | What it is |
| --- | --- |
| `card`, `name`, `description` | the card, checked for `name`, `description`, `version` and a list of interfaces with URLs |
| `endpoint` | the URL of the first interface with the `JSONRPC` binding and version `1.0` |
| `streaming` | whether the card says the agent streams |
| `about()` | the description and skills in a line, for a `Subagent`'s description |
| `send(text, *, context_id=None, task_id=None, return_immediately=False)` | `SendMessage`: `{"task": ...}` or `{"message": ...}` |
| `stream(text, *, context_id=None, task_id=None)` | `SendStreamingMessage`: an iterator of stream responses |
| `get_task(id, *, history_length=None)`, `cancel_task(id)` | `GetTask` and `CancelTask`: the task |
| `subscribe(id)` | `SubscribeToTask`: an iterator of stream responses |
| `run(prompt, *, cancel=None, inputs=None, done_check=None, **unused)` | one task, waited for, as `Subagents` runs a child; see below |

Every request carries `A2A-Version: 1.0`, `headers`, and the bearer token from
`token_env_var` when one is named; an unset variable raises `A2AError`. A token is
sent over https, or over http to a loopback address only, else `ValueError`. With a
token or headers, the card's interface must be at the origin the card was read
from, else `A2AError`; redirects are not followed. So neither reaches another host.

The client checks what comes back, since the remote agent is another process: a
JSON object, or a streamed event, of at most 1,000,000 bytes; a JSON-RPC result, or an error, which
raises `A2AError` with its `code`; a task with an `id`, a `contextId` and a known
state; and stream events that are a task, a message, a status update or an
artifact update. An HTTP error raises the `APIError` the model client would, such
as `AuthenticationError` for 401. Half an emoji, which a text cut to a length can
end with and no session can store, is read as U+FFFD.

`run()` returns an `AgentResult` whose messages are the prompt and the answer. It
sends with `returnImmediately` and polls `GetTask`, 50 ms at first, then twice as
long each time, up to one second. A message `inputs("idle")` returns once the agent
has answered is sent in the same context, and joins the messages. A set `cancel`
sends `CancelTask` and raises `Cancelled`, whether or not the agent can still be
reached. A task that ends failed, rejected or needing a sign-in, or an error the
agent answers, as `A2AError`, raises `AgentError`; an agent that cannot be reached,
or an HTTP error, raises the `APIError`. `error.run` of each holds the run so far,
with the answers that came before. A task that asks for input ends the run with
its question as the answer.

Options for a local run, such as `session` or `max_turns`, are ignored, except
that a `done_check` raises `ConfigError` before anything is sent: give the check
to the agent where it runs. A remote child of `Subagents(..., done_check=...)` is
reported `failed` with that error.

`artifact_text(task)`, `message_text(message)` and `part_text(part)` read the text
out of A2A objects: text as it is, data as JSON, a file as a placeholder with its
name.

## Objects

A2A 1.0 spells its objects as ProtoJSON: camelCase members, enum values in
capitals, and a part told apart by which member it has.

```json
{"id": "6f1c...", "contextId": "0b9e...",
 "status": {"state": "TASK_STATE_COMPLETED", "timestamp": "2026-12-04T10:00:00.000Z"},
 "artifacts": [{"artifactId": "a1", "name": "answer", "parts": [{"text": "Yes.", "mediaType": "text/plain"}]}],
 "history": [{"messageId": "m1", "role": "ROLE_USER", "parts": [{"text": "Is a taxi reimbursable?"}],
              "taskId": "6f1c...", "contextId": "0b9e..."},
             {"messageId": "m2", "role": "ROLE_AGENT", "parts": [{"text": "Yes."}],
              "taskId": "6f1c...", "contextId": "0b9e..."}]}
```

| State | Kind |
| --- | --- |
| `TASK_STATE_SUBMITTED`, `TASK_STATE_WORKING` | under way |
| `TASK_STATE_COMPLETED`, `TASK_STATE_FAILED`, `TASK_STATE_CANCELED`, `TASK_STATE_REJECTED` | ended: no message continues it |
| `TASK_STATE_INPUT_REQUIRED`, `TASK_STATE_AUTH_REQUIRED` | waiting for the client; a stream closes |

A part has exactly one of `text`, `raw` (base64 bytes), `url` or `data` (any JSON
value), with an optional `mediaType` and `filename`.

## A2A and the other agent protocols

Several protocols cover different joins of an agent system. They are
complementary more than competing:

| Protocol | Joins | Status, December 2026 |
| --- | --- | --- |
| [MCP](https://modelcontextprotocol.io/) | an agent and its tools, resources and prompts | active, revision 2026-07-28; under the Linux Foundation's Agentic AI Foundation since 2025-12 |
| [A2A](https://a2a-protocol.org/) | agents, as opaque peers | active, v1.0.1 (2026-05-28); contributed by Google to the Linux Foundation in 2025-06 |
| ACP (IBM BeeAI) | agents, over REST | merged into A2A in 2025-08; its repository is archived |
| [AG-UI](https://docs.ag-ui.com/) | an agent and the application a person uses: run, text, tool-call and state events over HTTP or WebSockets | active |
| [ANP](https://github.com/agent-network-protocol/AgentNetworkProtocol) | agents on the open internet: identity by W3C DIDs, encrypted messages, discovery and agent descriptions | active, ANP 1.2 (2026-09); incubated in a W3C community group |
| [AP2](https://ap2-protocol.org/) | an agent and a payment: signed mandates that a person authorized a purchase | active, v0.2; moving to the FIDO Alliance; works as an extension of A2A or MCP |

In this runtime MCP gives the agent tools ([MCP client](../phase5-mcp.md)) and
A2A gives it other agents (this page). A2A carries tasks between agents; how they
split the work, keep shared state consistent and settle conflicting answers is left
to the application, as [Remote agents](../phase26-remote-agents.md#what-a2a-leaves-to-the-application)
explains. An agent served over A2A may use MCP servers itself. The rest are
described here only. AG-UI standardizes what this
runtime's [stream events](agent-loop.md) carry to an interface: text as it
arrives, tool calls and their results. ANP replaces a card at a well-known URL
with decentralized identity. AP2 adds proof of a person's consent to a payment,
which the [approval](../phase5-safety.md) of a tool call gives only locally.

These sources were read on 2026-12-04: the A2A releases and
[A2A and MCP](https://github.com/a2aproject/A2A/blob/main/docs/topics/a2a-and-mcp.md);
the archived [ACP repository](https://github.com/i-am-bee/acp), whose README says ACP is now part of A2A;
the [AG-UI events](https://docs.ag-ui.com/concepts/events); the ANP repository;
Google's [AP2 announcement](https://cloud.google.com/blog/products/ai-machine-learning/announcing-agents-to-payments-ap2-protocol)
and the [AP2 v0.2 specification](https://ap2-protocol.org/ap2/specification/); and the Linux Foundation's
[Agentic AI Foundation announcement](https://www.linuxfoundation.org/press/linux-foundation-announces-the-formation-of-the-agentic-ai-foundation).
