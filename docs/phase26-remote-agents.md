# Remote agents

An agent in another process, maybe another company's, is reached over a
protocol rather than a function call. A2A, the Agent2Agent protocol, is that
protocol: an agent publishes a card that says what it can do and where to
reach it, and a client sends it messages that become tasks. The agent stays
opaque: the client sees its answers, never its tools, prompt or history.

This chapter serves an `Agent` over A2A and reaches one as a child of
[Subagents](phase5-subagents.md), so a remote agent is spawned, waited for and
cancelled as a local one is. It speaks A2A 1.0 over its JSON-RPC binding.
[The A2A reference](reference/a2a.md) has the methods, objects and errors, and
how A2A sits beside MCP, AG-UI, ANP and the other agent protocols.

## Run it

After the [setup](../README.md#quickstart), run the offline example:

```bash
uv run python -m examples.75_a2a
```

```text
Agent card: policy - Answers questions about the expense rules.
Interface: JSONRPC 1.0 /a2a
Skills: expense-rules
wait_agent: completed - No. The hotel minibar is not reimbursable under the expense rules.
Parent answer: No: the expense rules exclude the minibar.
Task on the server: TASK_STATE_COMPLETED with 2 messages; tool calls stay there
Streaming a second question:
 task TASK_STATE_SUBMITTED
 statusUpdate TASK_STATE_WORKING
 statusUpdate TASK_STATE_WORKING (Calling read_policy)
 artifactUpdate Yes. Taxis to and from the airport are reimbursable.
 statusUpdate TASK_STATE_COMPLETED
```

A policy agent with one tool, `read_policy`, is served on loopback by a real
HTTP server. The report assistant's parent reads its card, spawns it with
`spawn_agent` as it would a local child, and waits for the answer. The tool takes
30 ms, so the server first replies with a task still at work, and the client gets
the answer by asking for that task again. The task on the server holds two
messages, the question and the answer: the policy agent's tool call and its
result stayed in its own Session. Then the same client streams a second question
and prints each update as the server sends it. Scripted replies stand in for both
models.

## Serve an agent

```python
from agent import Agent
from agent.ext.agents.a2a import A2AServer

policy = Agent(tools=[read_policy])  # read_policy is a Tool, as in examples/75_a2a.py
skills = [{"id": "expense-rules", "name": "Expense rules", "tags": ["expenses"],
           "description": "Answers what the expense rules cover."}]
with A2AServer(policy, name="policy", description="Answers questions about the expense rules.",
               skills=skills) as server:
    print(server.url)  # http://127.0.0.1:<port>; the card is at /.well-known/agent-card.json
    ...
```

`A2AServer` binds to `127.0.0.1` and a free port unless `host` and `port` say
otherwise. Bound to every interface, or behind a proxy, it needs `public_url`, the
address its card gives clients. It serves two things:

- **The card**, at `/.well-known/agent-card.json`: `name`, `description`,
  `version` and `skills` as given, one interface with the `JSONRPC` binding and
  protocol version `1.0` at `path` (`/a2a`), streaming on, push notifications
  and the extended card off, and text in and out.
- **JSON-RPC** at that path: `SendMessage`, `SendStreamingMessage`, `GetTask`,
  `ListTasks`, `CancelTask` and `SubscribeToTask`. Every request must carry the
  header `A2A-Version: 1.0`; one without it is taken for 0.3 and refused with
  `VersionNotSupportedError`.

Each message starts a task, which runs the agent once, in a thread of its own:

| A2A | The runtime |
| --- | --- |
| `contextId` | one `Session`: a later message with the same contextId continues the conversation |
| task | one run of the agent on that Session; one task at a time per context |
| `TASK_STATE_SUBMITTED`, then `TASK_STATE_WORKING` | the run starts; a status update before each tool call names the tool, never its arguments |
| `TASK_STATE_COMPLETED`, with an artifact | the run's answer, as one text part, also added to the task's history |
| `TASK_STATE_FAILED`, with a status message | the run raised: the message names the error, never a traceback |
| `CancelTask`, then `TASK_STATE_CANCELED` | the run's cancel event is set, and the run stops at its next check, as a cancelled run does |

A message without a contextId gets a new one. A message to a context whose task
is still working is refused with `UnsupportedOperationError`: one Session takes
one run at a time. `SendMessage` waits for the task to end unless its
configuration sets `returnImmediately`; `SendStreamingMessage` sends the task as
it was submitted, then each status and artifact update, and closes the stream
when the task ends. `SubscribeToTask` does the same from the task as it is now.
A stream quiet for 15 seconds, as during a long model call, gets an SSE comment,
so a client's read does not time out.

Tasks of different contexts run the same `Agent` at once, each on its own Session,
so the agent's tools must be safe to call from several threads.

A call of the served agent that needs approval asks `approve(call)`; without it
the call is rejected, since no person is there to ask. `token="..."` requires
`Authorization: Bearer <token>` on every JSON-RPC request and says so in the card,
which stays public. Bind to another address only when the network is meant to
reach the agent: the server has no TLS of its own.

## Reach a remote agent

```python
from agent.ext.agents.a2a import RemoteAgent
from agent.ext.agents.subagents import Subagent, Subagents

remote = RemoteAgent("http://127.0.0.1:8123")          # reads the card at once
subagents = Subagents([Subagent("policy", remote.about(), remote)])
agent = Agent(tools=[*tools, *subagents.tools()], inbox=subagents.finished)
```

`RemoteAgent(url)` reads the card from `url` and uses the first interface with
the `JSONRPC` binding and version `1.0`; a card without one raises `A2AError`.
`about()` turns the card's description and skills into the line the parent model
reads when it chooses whom to delegate to; that is the remote side's text, so read
it before you give it to a model. `token_env_var` names a variable whose value is
sent as a bearer token, read for each request, so the token is never written in a
file. The token goes over https, or over http to this machine only, and only to
the origin the card was read from: a card that puts its interface elsewhere is
refused while a token or headers would go with it.

`run()` is what makes it a child. It sends the task with `returnImmediately`,
then asks `GetTask` until the task ends, waiting 50 ms at first and doubling the
wait up to a second:

- **Completed**: the run's answer is the text of the task's artifacts.
- **Cancelled**: when `cancel_agent` sets the child's cancel event, `run()` sends
  `CancelTask` and raises `Cancelled`, and the child is reported cancelled.
- **Failed, rejected or needing a sign-in**: `run()` raises `AgentError` with the
  state and the server's message, and the child is reported failed.
- **Asking for input**: the question is the run's answer.

A message `send_agent` queues for the child is sent, once the remote agent has
answered, in the same context, so the remote side reads it with what came before.
Options for a local run, such as `max_turns`, `session` or `approve`, do not apply
to a remote agent and are ignored: the agent on the other side has its own, and
approves its own calls. A `done_check`, the application's own
[check of a final answer](phase28-done-check.md), is refused instead, since no
one would notice that it never ran: `run()` raises `ConfigError` before it sends
anything, and the child is reported failed with the reason. Give the remote
agent its check where it runs, and local children theirs on their own `Agent`s.
An error the remote agent answers stops the run as a failed one, and so does an
agent that can no longer be reached. Either error has the run so far as
`error.run`, so the child's record keeps the answers that came before.

The protocol's methods are there to call directly: `send()`, `stream()`,
`get_task()`, `cancel_task()` and `subscribe()`. An answer that is not an A2A
answer, an error answer, or one larger than 1 MB raises `A2AError`; a server that
cannot be reached raises an `APIError`, as the model client does.

## What crosses the wire

The parent sends the task's text and reads back the answer's text. Nothing else
of either agent's conversation crosses: the remote agent's tool calls, results
and system prompt stay in its Session, and the parent's history stays here. That
opacity is the point of the protocol, and its cost: the parent cannot check how
an answer was reached, only what it says. An answer that the remote agent's own
done check did not pass arrives without that word. Treat what a remote agent
answers as untrusted data, as any tool result is;
[Injection and authority](phase15-capabilities.md) marks and limits what such
text may make the parent do.

## What A2A leaves to the application

Take away the word "agent" and A2A is an RPC protocol for long-running tasks,
with a description of what the server can do: a card to find it, a task with
states, a stream of updates, and push notifications for clients that cannot hold
a stream open. It says nothing about what the tasks mean. Three questions stay
with the application:

- **How the work is split.** The client decides what each task asks; the
  protocol carries the text. Here the parent model writes it, as it writes a
  [swarm](phase19-agent-swarm.md)'s template.
- **How shared state stays consistent.** Only text crosses the wire. A contextId
  groups tasks, and what it holds is up to the server: here, one Session. Two
  remote agents cannot see each other's work, and neither can claim a task on the
  parent's [Board](phase14-coordination.md) or publish against its revision.
- **How conflicting answers are settled.** Two remote agents that disagree return
  two artifacts, and A2A does not compare them. Here the parent reads both as
  untrusted text and decides.

In this runtime a remote agent is only ever a child, of `Subagents` or of a
swarm: the parent splits the work, merges the answers and decides between them,
and the A2A server runs what it is given. It cannot work as a
[teammate](phase21-agent-teams.md), since a teammate's mailbox and Board tools
run in the teammate's own loop, and a remote agent's loop is on the other side. Peers that
publish to shared state across processes would need that state, and its revision
checks, served outside the protocol.

## Remote agents or MCP

| | [MCP](phase5-mcp.md) | A2A |
| --- | --- | --- |
| What the other side is | tools, resources and prompts | an agent, with its own model and tools |
| What the caller sees | each tool's schema, and calls it with arguments | a card with skills; it sends a message |
| Who decides the steps | the caller's model, call by call | the remote agent |
| How long one call lasts | one tool call, with a timeout | a task, which may run long, stream, be cancelled |
| State | none between calls, unless the server keeps some | a context the remote agent continues |

Use MCP when your model should drive each step, A2A when another system should
run the whole task. A served A2A agent may itself use MCP servers for its tools.

## Boundaries

What this server and client leave out of A2A 1.0, beside
[what the protocol itself leaves to the application](#what-a2a-leaves-to-the-application):

- Only the JSON-RPC binding of A2A 1.0. No gRPC or HTTP+JSON binding, and no 0.3
  methods such as `message/send`; a 0.3 client is refused.
- Text parts only. A message with a file or data part is refused with
  `ContentTypeNotSupportedError`; a remote agent's file part reaches the parent as
  a placeholder with its name, its data part as JSON.
- No push notifications and no extended card: their methods answer with the
  errors the protocol names.
- A served task never asks for input or a sign-in: the agent answers or fails. A
  message that names an earlier task is refused; continue a context without one.
- Tasks, contexts and Sessions live in memory, and none is dropped until the
  server closes: a restart forgets them, and a server that runs for long keeps
  every one. A task whose run is still going when `close()` is called is
  cancelled.
- Without a token, any process that reaches the port can list every task with
  `ListTasks` and continue or cancel any context. Set one when other users share
  the machine.
- No card signatures, OAuth or mTLS: a bearer token is the only scheme served,
  and the only one the client sends.
- `RemoteAgent.run()` polls; it does not hold a stream open. `stream()` and
  `subscribe()` do.

## Design notes

Read on 2026-12-04:

- A2A specification [v1.0.1](https://github.com/a2aproject/A2A/blob/v1.0.1/docs/specification.md),
  released 2026-05-28, and its normative [a2a.proto](https://github.com/a2aproject/A2A/blob/v1.0.1/specification/a2a.proto):
  the PascalCase JSON-RPC methods, `TASK_STATE_*` and `ROLE_*` enums, parts
  told apart by their member (`text`, `raw`, `url`, `data`) rather than a `kind`,
  `supportedInterfaces` on the card, the required `A2A-Version` header, and a
  stream that ends when the server closes it, with no `final` flag.
- [What's new in v1.0](https://github.com/a2aproject/A2A/blob/main/docs/whats-new-v1.md)
  for the changes from 0.3: `message/send` became `SendMessage`, `blocking` became
  `returnImmediately`, and the card's `url` moved into `supportedInterfaces`.
- [A2A and MCP](https://github.com/a2aproject/A2A/blob/main/docs/topics/a2a-and-mcp.md):
  MCP connects an agent to tools, A2A connects agents as peers.

Where the specification's prose and its proto differ, as on `securityRequirements`
against `security`, this follows the proto, as the specification says to.
