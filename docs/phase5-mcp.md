# Phase 5: MCP client

Start Model Context Protocol servers over stdio, or reach them over Streamable
HTTP, and offer their tools to the agent like any other tool, with explicit
timeouts and shutdown.

## Run it

After the [setup](../README.md#quickstart), run the offline example:

```bash
uv run python -m examples.11_mcp
```

It starts [mcp_server.py](../examples/mcp_server.py), a server of fifty lines
with two tools, and lets scripted replies call both:

```text
server: example 1.0, protocol 2025-11-25
tool: mcp__example__word_count
tool: mcp__example__shout  (asks first)
asked to approve: ['mcp__example__shout']
```

`word_count` is marked read-only and the server is trusted, so it runs without
asking; `shout` asks first.

## Connect servers

From code, one server:

```python
from agent import Agent
from agent.mcp import McpServer

server = McpServer("files", "npx", ["-y", "@modelcontextprotocol/server-filesystem", "/workspace"])
server.start()
try:
    agent = Agent(tools=server.tools())
    print(agent.run("List the files.").content)
finally:
    server.close()
```

Or several, from a file in the format of Claude Code's `.mcp.json`:

```json
{"mcpServers": {
  "files": {"command": "npx", "args": ["-y", "@modelcontextprotocol/server-filesystem", "/workspace"],
            "env": {"LOG_LEVEL": "warn"}, "env_vars": ["NPM_CONFIG_REGISTRY"],
            "call_timeout": 120, "disabled_tools": ["write_file"]},
  "docs": {"type": "http", "url": "https://mcp.example.com/mcp",
           "headers": {"X-Team": "infra"}, "bearer_token_env_var": "DOCS_MCP_TOKEN"}
}}
```

```python
from agent.mcp import McpServers

with McpServers.from_file("mcp.json") as servers:
    agent = Agent(tools=servers.tools())
```

A stdio entry, `"type": "stdio"` or no type, takes `command`, `args`, `env`,
`env_vars` and `cwd`. Its server does not inherit this process's environment,
which may hold API keys: as in Codex, it gets only `HOME`, `LOGNAME`, `PATH`,
`SHELL`, `USER`, `LANG`, `LC_ALL`, `TERM`, `TMPDIR`, `TZ` and macOS's
`__CF_USER_TEXT_ENCODING` (on Windows, the official Python SDK's list, such as
`PATH` and `SYSTEMROOT`), then the variables `env_vars` names, then `env`, which
sets values. An HTTP entry, `"type":
"http"` as in Claude Code, takes `url`, `headers` and `bearer_token_env_var`,
which Codex also uses, naming the variable that holds the token so it need not
be written in the file. Both take `startup_timeout` and `call_timeout` in
seconds, `trusted`, `enabled_tools` and `disabled_tools`. `"type": "sse"`, the
deprecated HTTP+SSE transport, another type, or an unknown field is rejected
rather than ignored. From code, `McpServer("docs", url=...)` reaches an HTTP
server.
As in Claude Code, `${VAR}` and `${VAR:-default}` in `command`, `args`, `env`,
`url` and `headers`, and here in `cwd` too, are replaced from this process's
environment, so a header
can read `"Authorization": "Bearer ${DOCS_TOKEN}"`. The default also replaces an
empty value, as in a shell; a variable without a default must be set, or the
file is rejected.
`McpServers.start()` starts the servers in order; if one fails, those already
started are closed and the error is raised.

`python -m agent --mcp mcp.json` does the same for the CLI and lists each
server's tools at startup; the servers are closed when the CLI exits.

## What a server goes through

1. **Start**: the command runs in a new process group with piped standard
   streams. Its stderr is kept, last 4,000 bytes, for error messages.
2. **Handshake**: `initialize` with protocol version 2025-11-25, then
   `notifications/initialized`. The server may answer with 2025-11-25,
   2025-06-18, 2025-03-26 or 2024-11-05; any other version stops the start.
3. **Tools**: `tools/list`, following `nextCursor` across pages. The handshake
   and the listing share `startup_timeout`, 30 seconds by default, as in Codex.
4. **Calls**: `tools/call`, one JSON-RPC message per line. A reader thread
   matches each response to its request by id, and writes happen under a
   lock, so the parent agent and its [subagents](phase5-subagents.md) can call
   one server at the same time.
5. **Close**: stdin is closed; after two seconds the process group gets SIGTERM,
   then after two more SIGKILL, as the official Python SDK does.

A request the server sends to the client, such as `roots/list` or
`sampling/createMessage`, is answered with "method not supported". Lines on
stdout that are not JSON are skipped.

An HTTP server goes through the same handshake, listing and calls, following
the 2025-11-25 Streamable HTTP transport:

- Every message is a POST to `url`, accepting `application/json` and
  `text/event-stream`. Each request is posted from its own thread while the
  caller waits, so timeouts and cancels work as over stdio.
- An answer is one JSON object or an SSE stream, which may carry notifications
  and requests from the server before the response. A stream that ends before
  the response, after events with ids, is resumed with a GET carrying
  `Last-Event-ID`, after the server's `retry` delay.
- The `MCP-Session-Id` the server assigns at `initialize` goes with every later
  request, as does `MCP-Protocol-Version`. An HTTP 404 to a request with a
  session id means the session ended: the client starts a new one and retries
  the request once, as the spec requires.
- Redirects are not followed, so headers and the token reach only `url`.
  Closing sends DELETE with the session id; a server may refuse it with 405.

## Tools in the registry

| MCP | Registry |
| --- | --- |
| tool `get.user` on server `crm` | `mcp__crm__get_user`: characters outside `[A-Za-z0-9_-]` become `_`, as in Codex and Claude Code |
| a name over 64 characters, or one already taken | cut, with an 8-character hash of the original, as in the OpenAI Agents SDK |
| `inputSchema` | `parameters`, made an object with `properties` |
| `description` | the same, followed by `(MCP server crm)` |
| text blocks | joined with newlines |
| images and audio | `[image image/png: not shown to the model]` |
| embedded text resources, resource links | their text, `[resource link URI]` |
| `structuredContent` without blocks | its JSON, as Pi does |
| `isError: true` | a tool error `McpToolError` with the text, which the model reads |

Results are bounded like any tool result, to 100,000 bytes by default.

## Approval

Every call to an MCP tool needs approval, as the specification asks: "there
SHOULD always be a human in the loop with the ability to deny tool
invocations". Its annotations decide only for a server marked `"trusted":
true`: a tool with `readOnlyHint` and without `destructiveHint` then runs
unasked, as Codex decides in its automatic mode. Annotations from an unknown
server prove nothing, so they are ignored. Without an `approve` callback, as in
an evaluation or a subagent, those calls are rejected; the CLI gives its
subagents no tool that always needs approval.

Approval covers calls, not what the model reads. A server's tool names,
descriptions and schemas reach the model as the server wrote them, and so do its
results: like annotations, they can say anything, including instructions to
call other tools. Connect servers you would trust to run code on your machine.

## Timeouts and stopping

| Event | What happens |
| --- | --- |
| no answer within `call_timeout`, 60 s by default | `notifications/cancelled` with reason "timed out"; the call fails with `McpError` |
| the run's `cancel` event is set | `notifications/cancelled`; the call fails with `Cancelled` within a tenth of a second |
| Ctrl+C while waiting | `notifications/cancelled`; the interrupt propagates as [sessions](reference/sessions.md#recording-and-recovery) describes |
| the server exits | waiting calls fail with `McpError` naming the end of its stderr; later calls fail as "not running" |
| an HTTP error or a lost connection | the call fails with `McpError` naming the status, and the start of the body if it is JSON or plain text |

A late answer to a cancelled request is ignored. A server that exits is not
restarted, as Claude Code does not restart stdio servers.

## Boundaries

- Only the `initialize` protocol of 2024-11-05 to 2025-11-25. Servers that speak
  only 2026-07-28, which drops the handshake for per-request metadata and
  `server/discover`, are not reached.
- HTTP without OAuth: authorization is a fixed header or a bearer token from the
  environment. The client does not open a GET stream for messages the server
  sends outside a request, and does not speak the deprecated HTTP+SSE transport.
  The address checks of the web tools do not apply: the URL comes from your
  configuration, not from the model.
- Tools only: no resources, prompts, sampling, roots or elicitation; the last
  three are deprecated in 2026-07-28 anyway.
- The tool list is read once at start; `notifications/tools/list_changed` is
  ignored.
- A stdio server runs outside any [sandbox](phase5-safety.md), with the user's
  permissions; only its environment is limited.

## Design notes

These projects and documents were read on 2026-10-20 at the commits shown:

- MCP specification, 1155ca4: [stdio transport](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/1155ca4/docs/specification/2026-07-28/basic/transports/stdio.mdx),
  [Streamable HTTP in 2025-11-25](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/1155ca4/docs/specification/2025-11-25/basic/transports.mdx),
  [tools](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/1155ca4/docs/specification/2026-07-28/server/tools.mdx)
  and the [2025-11-25 lifecycle](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/1155ca4/docs/specification/2025-11-25/basic/lifecycle.mdx).
- Codex, 0910087: a 30 s startup and 300 s call timeout, `mcp__<server>__<tool>`
  names, approval unless a tool is read-only, in
  [codex-mcp](https://github.com/openai/codex/tree/0910087/codex-rs/codex-mcp/src).
- OpenAI Agents SDK, 64cd5df: [mcp/util.py](https://github.com/openai/openai-agents-python/blob/64cd5df/src/agents/mcp/util.py)
  names prefixed tools within 64 characters with a hash, and turns text and
  image blocks into tool output.
- Pi, 73f8de8: a standalone client without the official SDK,
  [packages/mcp](https://github.com/badlogic/pi-mono/tree/73f8de8/packages/mcp),
  speaking the `initialize` versions only.
- Claude Code: [MCP](https://code.claude.com/docs/en/mcp) for the `.mcp.json`
  format, timeouts, output limits and shutdown signals.

A stdio server's environment follows these, read on 2026-10-27:

- Official Python SDK, a525a3d: [client/stdio.py](https://github.com/modelcontextprotocol/python-sdk/blob/a525a3d/src/mcp/client/stdio.py)
  passes only `HOME`, `LOGNAME`, `PATH`, `SHELL`, `TERM` and `USER`, with `env`
  over them; the TypeScript SDK, b415e60, the same list, and the OpenAI Agents
  SDK through the Python SDK.
- Codex, ce7adb6: [rmcp-client/src/utils.rs](https://github.com/openai/codex/blob/ce7adb6/codex-rs/rmcp-client/src/utils.rs)
  passes a slightly longer list, the variables `env_vars` names, then `env`.
- Pi, 6c384aa, passes the whole environment unless `inheritEnv` is false.

Read [mcp.py](../agent/mcp.py) for the client and
[11_mcp.py](../examples/11_mcp.py) for the example. The
[roadmap](../ROADMAP.md) lists what comes next.
