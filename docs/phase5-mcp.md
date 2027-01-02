# MCP client

A Model Context Protocol (MCP) server is a separate program that offers tools,
resources and prompts over one protocol, so an agent can use them without an
adapter written for each. This chapter starts such servers as child processes
over stdio, or reaches them over Streamable HTTP. Their tools are offered to the
agent like any other tool, their resources through two tools, and their prompts
to the person, with explicit timeouts, restarts and shutdown.

## Run it

After the [setup](../README.md#quickstart), run the offline example:

```bash
uv run python -m examples.11_mcp
```

It starts [mcp_server.py](../examples/mcp_server.py), a small server with two
tools, a resource and a prompt. The prompt, filled in, is the request;
scripted replies read the resource, then call both tools:

```text
server: example 1.0, protocol 2025-11-25
tool: mcp__example__word_count
tool: mcp__example__shout  (asks first)
resource: note://style  How answers should read
prompt count: 'How many words: the quick brown fox'
asked to approve: ['mcp__example__shout']
```

`word_count` is marked read-only and the server is trusted, so it runs without
asking; `shout` asks first.

## Connect servers

From code, one server:

```python
from agent import Agent
from agent.mcp import StdioServer

server = StdioServer("files", "npx", ["-y", "@modelcontextprotocol/server-filesystem", "/workspace"])
server.start()
try:
    agent = Agent(tools=server.tools())
    print(agent.run("List the files.").content)
finally:
    server.close()
```

Or several, from a file in the `.mcp.json` format:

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

Each entry takes the fields of its type:

- **stdio**, `"type": "stdio"` or no type: `command`, `args`, `env`, `env_vars`,
  `cwd` and `max_restarts`.
- **HTTP**, `"type": "http"`: `url`, `headers`, and either
  `bearer_token_env_var`, naming the variable that holds the token so it need not
  be written in the file, or `oauth` to [sign in](#sign-in-with-oauth).
- **Both**: `startup_timeout` and `call_timeout` in seconds, `trusted`,
  `enabled_tools` and `disabled_tools`; and `always_load` and `lazy_start`, which
  [load the server eagerly or lazily](#load-servers-eagerly-or-lazily).

`"type": "sse"`, the deprecated HTTP+SSE transport, another type, or an unknown
field is rejected rather than ignored. From code, `HttpServer("docs", url)`
reaches an HTTP server.

A stdio server does not inherit this process's environment, which may hold API
keys. It gets only `HOME`, `LOGNAME`, `PATH`, `SHELL`, `USER`, `LANG`, `LC_ALL`,
`TERM`, `TMPDIR`, `TZ` and macOS's `__CF_USER_TEXT_ENCODING` (on Windows, a
similar list, such as `PATH` and `SYSTEMROOT`). Then come the variables
`env_vars` names, then `env`, which sets values.

`${VAR}` and `${VAR:-default}` in `command`, `args`, `env`, `cwd`, `url` and
`headers` are replaced from this process's environment, so a header can read
`"Authorization": "Bearer ${DOCS_TOKEN}"`. The default also replaces an empty
value, as in a shell; a variable without a default must be set, or the file is
rejected. `McpServers.start()` starts the servers at the same time, each in a
thread of its own, so startup takes as long as the slowest server rather than
all of them together. If one fails, or Ctrl+C comes, all are closed and the error
of the first that failed, in the file's order, is raised. Two servers that ask
the person to sign in ask one after the other.

`python -m agent --mcp mcp.json` does the same for the CLI and lists each
server's tools at startup; the servers are closed when the CLI exits. It holds
every tool's full definition, but by default a request offers a server's tools
only through tool search, as the next section says.
`--mcp-always mcp__expenses__read_policy` offers a common tool in every request;
repeat it for more tools. `--mcp-tool-search off`, or `--no-mcp-tool-search`,
offers them all in every request, and `--mcp-tool-search auto` decides from their
size; a server's own `always_load` comes first.

## Keep tool catalogs out of the initial context

A tool's definition takes context in every request that offers it, whether the
tool is a Python function or a server's. Listing a server's tools only fills the
runtime's catalog; which definitions a request sends is decided apart from that,
so a request need not carry every tool a server lists.

The CLI pairs the `Catalog` extension with MCP refresh. Before each request it
updates the catalog from the servers, applies the request's policy, then offers
the same resident tools and the two search controls. A search returns the
definitions of the tools it matched, and `call_tool` runs them. A tool a server
adds stays unoffered until a search finds it; the run's permissions still apply
to it, and it asks for approval as it would if offered. Resources keep their own
two tools, which list and read them within a size limit.

Run `uv run python -m examples.25_mcp_discovery` for a real local server with a
hundred tools: every request offers the same three definitions, and the tool a
search found runs through `call_tool`. The replies are scripted, and the example
approves the call that asks first.

[Tool discovery and context loading](reference/tool-discovery.md) has the API,
the same setup for plain Python functions, and Anthropic's native tool search.
There a found tool's definition is expanded inline from a `tool_reference`,
which Anthropic says keeps its cached prefix. This runtime keeps its Chat
Completions `tools` array fixed and claims no cache hits. Deferring a tool is the
client's choice: MCP has no field for it.

## Load servers eagerly or lazily

Loading a server is two decisions. One is when the server starts: with the
others at startup, or on the first call that needs it. The other is when its
tools' definitions enter context: in every request, or once a search finds them.
Each server's entry can make both:

| Entry | Starts | Its tools in a request |
| --- | --- | --- |
| `"always_load": true` | at startup | in every request |
| no field | at startup | as `--mcp-tool-search` says: found by search by default |
| `"always_load": false` | at startup | once a search finds them |
| `"lazy_start": true` | on the first call, when the cache holds its list | as the fields above say |

```json
{"mcpServers": {
  "text":     {"command": "text-mcp", "always_load": true},
  "catalog":  {"command": "catalog-mcp"},
  "archive":  {"command": "archive-mcp", "lazy_start": true, "trusted": true}
}}
```

`McpServers.split(search)` returns the servers whose tools every request offers
and those whose tools wait for a search: a server's `always_load` decides for it,
and the others follow `search`. Given `budget=` a number of tokens, the others are
offered upfront while their definitions together fit in it, and searched once they
do not. `--mcp-tool-search auto` uses 10% of the model's context window as that
budget, and `auto:N` uses N%; the CLI decides once, at startup, because a tool
list that changes mid-conversation restarts the provider's prompt cache. The
window comes from `--context-window` or the model's limits; when neither gives
one, auto searches. Claude Code's `ENABLE_TOOL_SEARCH=auto:N` and its per-server
`alwaysLoad` make the same choices.

A server with `lazy_start` needs its tool list before it runs, so the list must
come from somewhere else: a `ToolCache`, a JSON file that keeps each such server's
last list. `McpServers(servers, cache=ToolCache(path))`, or `from_file(...,
cache=)`, gives it one; the CLI keeps it in `~/.cache/agent-infra-cookbook/mcp-tools.json`
(`$XDG_CACHE_HOME` when set), or where `--mcp-cache FILE` says.

- **The first start.** With nothing cached, the server starts with the others,
  and its list is written to the cache.
- **Later starts.** With a list still fresh, `start()` leaves the server stopped.
  It is `waiting`: its tools are the cached ones, so a search can find them and
  approval follows their cached annotations.
- **The first call.** The first request that needs the server starts it: a tool
  call, a resource read, a prompt. A call made from a cached definition is sent
  only if the server lists the tool as the cache did: name, description, input
  schema and annotations. That holds for every such call, not only the one that
  started the server: the second call of a batch, or a subagent's call, had its
  approval decided by the cached annotations too. If the server lists the tool
  otherwise, or not at all, the call fails with `McpToolError`, saying the tool
  changed, and the next request offers the server's current tools. With tool
  search, a found tool whose definition changed must be found again.

How long a list holds is the server's to say. Protocol 2026-07-28 gives `ttlMs`
and `cacheScope` with every tools/list page; the list is fresh for the shortest
`ttlMs`, so `0`, or a page without one, means it is never reused and the server
always starts at startup. An older server says neither, and `ToolCache(max_age=)`
bounds its list, 24 hours by default. A list marked `private` belongs to one
authorization: it is kept only when that authorization is part of the entry's
fingerprint, as headers and a token variable are, and never for a server the
person signs in to with OAuth.

Each entry is keyed by a SHA-256 of how the server starts: command, arguments,
directory and environment for stdio; URL, headers and token for HTTP. A changed
configuration finds no entry, and values that may hold secrets reach the file only
inside that hash. An unreadable file, or an entry of the wrong shape, counts as no
entry. Only servers with `lazy_start` are written to the file. Codex starts
optional stdio servers lazily from a cached list in the same way, and Claude Code
does so for remote servers with `MCP_DISCOVERY_CACHE`.

Run `uv run python -m examples.74_mcp_loading` for three real servers, each
started eagerly or lazily, its tools sent eagerly or lazily. The first run starts
all three; the second leaves `archive` waiting, finds its receipt tool in the
cached list, and starts it for the call. Lazy tools keep each request's
definitions small:

```text
First run, started: text, catalog, archive
Second run, started: text, catalog
archive waits, offering 2 tools from the cache
Every request offers the tools of: text
A search finds the tools of: catalog, archive
Offered in every request: find_tools, mcp__text__word_count, mcp__text__shout, call_tool
Definitions in each request: about 382 tokens, or 8,597 with every tool loaded
Same tools in every request: True
archive waiting before each request: [True, True, False]
Backend reply: Receipt 41: hotel night, 212.40 EUR
```

The CLI prints `MCP server archive: 2 tools from the cache; it starts on its first
call` for a waiting server, and counts no resources or prompts for it, since
asking would start it.

## What a server goes through

1. **Start**: the command runs in a new process group with piped standard
   streams. Its stderr is kept, last 4,000 bytes, for error messages.
2. **Protocol**: first `server/discover`.
   - A server of protocol 2026-07-28 answers with the versions it speaks, its
     capabilities and its name. It has no handshake: every later request
     carries the version and the client's details in `params._meta`, and its
     results say `"resultType": "complete"`. One that speaks no version this
     client does (error -32022) stops the start.
   - Any other answer, or none within five seconds over stdio or within
     `startup_timeout` over HTTP, means an older server. The client sends
     `initialize` with protocol version 2025-11-25, then
     `notifications/initialized`. The server may answer with 2025-11-25,
     2025-06-18, 2025-03-26 or 2024-11-05; any other version stops the start.
   - An older stdio server that exits on a first request other than
     `initialize`, as some do, is started once more for it, which does not count
     as a restart. The client remembers an older server, so a restart sends
     `initialize` at once.
3. **Tools**: `tools/list`, following `nextCursor` across pages. Learning the
   protocol and the listing share `startup_timeout`, 30 seconds by default. The
   capabilities the server answered with are kept: resources and prompts are
   listed only from a server that offers them.
   - A 2026-07-28 server that can announce new tool lists is then sent
     `subscriptions/listen`, whose announcements arrive like any other message.
     Over HTTP that request is a stream held open in a thread of its own.
   - An older HTTP server that can announce is asked for its GET stream
     instead; one that answers 404 or 405 is not asked again.
   - A stream that ends is opened again after a pause that grows from one
     second to thirty; `close()` ends it.
4. **Calls**: `tools/call`, one JSON-RPC message per line. One thread writes the
   messages and another reads the responses, matching each to its request by id,
   so the parent agent and its [subagents](phase5-subagents.md) can call one
   server at the same time. A server that stops reading holds up only the thread
   that writes: its calls still time out, and it can still be closed.
5. **Close**: stdin is closed; after two seconds the process group gets SIGTERM,
   then after two more SIGKILL. Windows has no such signals: there the server itself
   is ended after the first two seconds, and a program it started keeps running.

A request the server sends to the client on its own, outside a result, such as
an older server's `roots/list` or `sampling/createMessage`, is answered with
"method not supported". Only `ping`, with which a server asks whether the client
is still there, gets its empty answer. A 2026-07-28 server asks for the others
inside a result instead, and the client answers when given the callback; see
[Input the server asks for](#input-the-server-asks-for). Lines on stdout that
are not JSON are skipped; one that holds an array, as 2025-03-26 allowed, is
several messages.

A server can change its tools while it runs. Its
`notifications/tools/list_changed` sets `server.changed`, and `refresh()` lists
the tools again; if that fails, the old list stays and the next refresh tries
again.

`McpServers.update(registry)` refreshes every server that announced a change,
and returns the registry with each server's tools as they are now:

- A registry that holds every tool a server offered at its start gets all its
  current tools, new ones included.
- One that holds only some, as a hook that offers fewer leaves it, keeps those
  that remain.
- A server that offered no tools at its start gets its first ones on a later
  update; a registry they are then removed from does not get them back.

So a [hook](phase6-context-engineering.md) keeps the agent's tools current
before each request, as the CLI does; put it before hooks that offer fewer tools:

```python
from dataclasses import replace
from agent import Hook

class McpTools(Hook):
    def before_request(self, request):
        return replace(request, tools=servers.update(request.tools))

agent = Agent(tools=servers.tools(), hooks=[McpTools()])
```

The registry `update()` returns runs calls as the given one does, so a rule in
the `execute()` of a `ToolRegistry` subclass holds for a server's new tools too.

A stdio server that exits on its own is started again by the next request,
handshake and all, at most `max_restarts` times (3 by default); the request it
was answering fails, and its tools are listed again on the next refresh. Other
requests wait until the restart has shaken hands. A restart that fails stops
the new process and fails its request, and the next request tries again while
restarts remain. A server closed with `close()` is not started again, even by
a restart already under way.

An HTTP server goes through the same steps. A 2026-07-28 server gets every
message as a POST with `MCP-Protocol-Version: 2026-07-28`, `Mcp-Method`, and for
`tools/call`, `resources/read` and `prompts/get` an `Mcp-Name` with the tool,
resource or prompt. An HTTP error whose JSON body answers the request, such as
the 400 of -32022, counts as that answer.

A tool argument whose schema has `"x-mcp-header": "Region"` goes in
`Mcp-Param-Region` too. A value that is not plain printable ASCII, or has spaces
at either end, is sent as `=?base64?...?=`. A tool whose marks break the spec's
rules is left out, with the reason in `server.rejected`: a mark must name a
header, be unique ignoring case, sit on a string, integer or boolean, and be
reached from the root through `properties` only.

There are no sessions. A call is cancelled by shutting down the connection of
its response stream, not with `notifications/cancelled`. A call whose answer has
not begun is abandoned; if its headers arrive later, that response is closed
before its body is read.

An older server follows the 2025-11-25 Streamable HTTP transport:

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
  the request once, as the spec requires. Authentication has a separate retry,
  so signing in does not prevent recovery of an expired session.
- Redirects are not followed, so headers and the token reach only `url`.
  Closing sends DELETE with the session id; a server may refuse it with 405.

## Sign in with OAuth

A server that wants each person to sign in answers 401. With `"oauth": true` in
its entry, or `HttpServer(name, url, oauth=True)`, the client follows MCP's
authorization spec:

1. **Find the authorization server.** It reads the server's protected resource
   metadata (RFC 9728): at the address the 401's `WWW-Authenticate` names, else
   at `/.well-known/oauth-protected-resource`. The metadata must name this
   server as its `resource`. It then reads the authorization server's own
   metadata (RFC 8414, or OpenID Connect discovery), which must be for the
   issuer it was asked for and must support PKCE with `S256`.
2. **Get a client id.** It uses `oauth.clientId` when set. Otherwise it
   registers itself (RFC 7591) as a native client without a secret, if the
   authorization server allows that, for the local address the browser returns
   to.
3. **Ask the person.** It opens the browser, and prints the address too. The
   authorization code flow uses PKCE, a `state` and `resource` naming the server
   (RFC 8707). The browser returns to `http://127.0.0.1:PORT/callback`. A
   request there without the same `state`, which any web page could send, is
   ignored; the answer must also carry the issuer when the server says it sends
   one (RFC 9207). The person has five minutes; a cancelled run stops waiting.
4. **Keep the token.** The code is exchanged for a token, kept in
   `~/.agent-infra-cookbook/mcp-oauth.json`, which only this user can read and
   which holds a refresh token: [hide it](reference/safety.md#hidden-paths) from
   sandboxed commands. Every request then carries it as `Authorization: Bearer`.

A token about to expire, or one refused with 401 later, is renewed with the
refresh token, without the person. If the authorization server refuses that,
the person signs in again; if it cannot be reached, the request fails. A
403 with `insufficient_scope` signs in again for the scope it names, together
with the scope already granted. The scope asked for is the one the 401 names,
else `oauth.scopes`, else every scope the resource metadata lists. Threads
refused at the same time sign in once. When the resource metadata names
another authorization server, nothing of the old one, its client or its
tokens, is sent to the new one.

```json
"docs": {"type": "http", "url": "https://mcp.example.com/mcp",
         "oauth": {"clientId": "registered-id", "callbackPort": 8765, "scopes": ["docs:read"]}}
```

These are Claude Code's names, so one `.mcp.json` serves both; `client_id` and
`callback_port` work too. A client registered in advance usually needs a fixed
`callbackPort`; without one, a free port is taken. A server with `oauth` must be
at an `https` address, or on this machine, and so must every address its
metadata names; a server elsewhere cannot name an address on this machine. At
startup, signing in happens outside `startup_timeout`, which applies again
afterwards; later it happens in the thread whose request was refused.

## Resources and prompts

MCP gives the model tools, the application resources and the person prompts.
`servers.resource_tools()` offers the resources to the model through two tools,
when a server has any:

| Tool | Does |
| --- | --- |
| `list_mcp_resources(server?)` | `resources/list` on one server or all, following pages: `server`, `uri`, `name`, `description`, `mimeType` |
| `read_mcp_resource(server, uri)` | `resources/read`: text contents as they are, binary ones as `[binary resource URI]` |

Both need approval unless every server they would reach is trusted: the server
decides what reading does, and the model chooses the `uri` it sends. What a
resource says reaches the model as the server wrote it. From code, `server.resources()` and
`server.read_resource(uri)` do the same.

`servers.prompts()` lists each server's prompts with their arguments, and
`servers.get_prompt(server, name, arguments)` fills one in, returning its
messages as `{"role", "content"}` text. A prompt is for the person to pick: in
the CLI, `/prompt` lists them and `/prompt example:count text="the quick brown
fox"` sends the filled-in text as your message, an assistant message in it
marked `(assistant)`.

## Input the server asks for

A 2026-07-28 server may answer `tools/call`, `resources/read` or `prompts/get`
by asking for input first (`"resultType": "input_required"`). Give the servers
an `elicit` callback, as `McpServers.from_file(path, elicit=...)` or
`StdioServer(..., elicit=...)`, and the client says it can fill in forms
(`"elicitation": {"form": {}}` in its capabilities). Each form the server asks
for reaches `elicit(server, params)`, with the server's `message` and
`requestedSchema`; it returns `{"action": "accept", "content": {...}}`,
`{"action": "decline"}` or `{"action": "cancel"}`. The client then sends the
request again, with a new id, the answers as `inputResponses` and the server's
`requestState` exactly as it came, at most five times for one call.

```python
def elicit(server, params):
    print(params["message"])
    return {"action": "accept", "content": {"name": input("name: ")}}
```

The CLI asks `Answer it? [y/N]`, then each field of the schema, converting
integers, numbers and booleans; Ctrl+D cancels. `elicit` runs in the thread that
made the request; in the CLI, a subagent's thread declines, since only the main
thread may ask the person.

Two more callbacks answer the other requests a server may make, and each is
offered only when given:

| Callback | Answers | Declares |
| --- | --- | --- |
| `sample(server, params)` | `sampling/createMessage`: the server asks the model, with its `messages`, `systemPrompt` and `maxTokens`; return `{"role": "assistant", "content": {"type": "text", "text": ...}, "model": ..., "stopReason": ...}` | `"sampling": {}` |
| `roots=[{"uri": "file:///...", "name": ...}]` | `roots/list`: the directories the server may work in | `"roots": {}` |

A sampling request spends the person's tokens on the server's prompt, so the
CLI shows the prompt and asks `Let it? [y/N]` first, sends text messages only,
and uses the chat's model; a refusal fails the call. An answer cut at the server's
`maxTokens` goes back with that as its `stopReason`. Its roots are the
`--workspace` directory. A request for a URL to open still fails the call.

## Tools in the registry

| MCP | Registry |
| --- | --- |
| tool `get.user` on server `crm` | `mcp__crm__get_user`: characters outside `[A-Za-z0-9_-]` become `_` |
| a name over 64 characters, or one already taken | cut, with an 8-character hash of the original |
| `inputSchema` | `parameters`, made an object with `properties` |
| `description` | the same, followed by `(MCP server crm)` |
| text blocks | joined with newlines |
| images and audio | `[image image/png: not shown to the model]` |
| embedded text resources, resource links | their text, `[resource link URI]` |
| `structuredContent` without blocks | its JSON |
| `isError: true` | a tool error `McpToolError` with the text, which the model reads |

Results are bounded like any tool result, to 100,000 bytes by default.

## Approval

Every call to an MCP tool needs approval, as the specification asks: "there
SHOULD always be a human in the loop with the ability to deny tool
invocations". A tool's annotations decide only for a server marked `"trusted":
true`: a tool with `readOnlyHint` and without `destructiveHint` then runs
unasked. Annotations from an unknown
server prove nothing, so they are ignored. Without an `approve` callback, as in
an evaluation, those calls are rejected; a [subagent's](phase5-subagents.md#approve-a-childs-calls)
are asked from the parent's thread when `Subagents` has one.

Approval covers calls, not what the model reads. A server's tool names,
descriptions and schemas reach the model as the server wrote them, and so do its
results: like annotations, they can say anything, including instructions to
call other tools. Connect servers you would trust to run code on your machine.

## Timeouts and stopping

| Event | What happens |
| --- | --- |
| no answer within `call_timeout`, 60 s by default | `notifications/cancelled` with reason "timed out"; the call fails with `McpError` |
| the run's `cancel` event is set | `notifications/cancelled`, or for a 2026-07-28 HTTP server its stream shut down; the call fails with `Cancelled` within a tenth of a second |
| Ctrl+C while waiting | `notifications/cancelled`; the interrupt propagates as [sessions](reference/sessions.md#recording-and-recovery) describes |
| the server exits | waiting calls fail with `McpError` naming the end of its stderr; the next request starts it again, up to `max_restarts` times, after which calls fail as "not running" |
| an HTTP error, a redirect, a lost connection or an answer that is cut off | the call fails at once with `McpError`, naming the status, and the start of an error's body if it is JSON or plain text |

A late answer to a cancelled request is ignored.

## Boundaries

- Of 2026-07-28's requests for input, the client offers form elicitation,
  sampling and roots, each when given its callback; a URL elicitation fails the
  call. Sampling sends text only. An older server's own requests, such as
  `elicitation/create` or `sampling/createMessage` sent outside a result, are
  answered as unsupported.
- Over HTTP the client does not ask a stream that broke for the request again,
  and does not retry after a `HeaderMismatch` error.
- `ttlMs` and `cacheScope` decide only whether a lazily started server's cached
  list may be reused. A running server is listed again after it announces a
  change, not when its `ttlMs` runs out, and resources and prompts are never
  cached.
- Processes that share one tool cache file do not lock it. Each reads the file
  again before it writes, so it keeps what others wrote, but two that write at the
  same moment can lose one entry. A cache that cannot be written costs a start next
  time.
- The fingerprint hashes secret values with SHA-256, which is fast: a secret short
  enough to guess could be found from the file, which only its owner can read.
- OAuth registers through RFC 7591 or takes a client id; it does not publish a
  Client ID Metadata Document, which needs an HTTPS address of its own.
- The client opens a GET stream of its own only to hear an older server
  announce a new tool list, as step 3 says, and none for a server that cannot
  announce. Otherwise a GET with `Last-Event-ID` only resumes a response stream
  that broke off. The deprecated HTTP+SSE transport is not spoken.
- The address checks of the web tools do not apply: the URL comes from your
  configuration, not from the model.
- No resource templates (`resources/templates/list`) or resource subscriptions
  (`resources/subscribe`). Prompts with images or audio show placeholders.
- A new tool list reaches the agent through `update()`, before the next request.
- An HTTP server is not reconnected: a lost connection fails the call, and the
  next call tries again.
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

OAuth follows these, read on 2026-10-30:

- MCP specification 2025-11-25: [authorization](https://modelcontextprotocol.io/specification/2025-11-25/basic/authorization)
  for the discovery order, PKCE, `resource` and step-up after `insufficient_scope`;
  2026-07-28 adds the issuer check of RFC 9207 and native dynamic registration.
- Official Python SDK, d7845c0: [client/auth/oauth2.py](https://github.com/modelcontextprotocol/python-sdk/blob/d7845c073a2b9ba5ab2817ecf93d3e45ef24cd14/src/mcp/client/auth/oauth2.py),
  which checks the metadata's `resource` and issuer, the same way.
- Claude Code: [MCP](https://code.claude.com/docs/en/mcp) signs in through the
  browser and offers `--callback-port` for a client registered in advance.

Loading follows these, read on 2026-12-04:

- MCP specification 2026-07-28: [caching](https://modelcontextprotocol.io/specification/2026-07-28/server/utilities/caching),
  SEP-2549's `ttlMs`, freshness from the time a page arrives and `0` when absent,
  and `cacheScope` `public` or `private`. Neither the spec nor the SEP says
  anything about keeping a list across restarts; that is the client's choice.
- Claude Code: [MCP tool search](https://code.claude.com/docs/en/mcp) with
  `ENABLE_TOOL_SEARCH` `auto` and `auto:N`, the per-server `alwaysLoad`, servers
  connected in parallel, and `MCP_DISCOVERY_CACHE`, which serves a remote server's
  cached tools and connects it on the first call.
- Codex: [MCP configuration](https://learn.chatgpt.com/docs/extend/mcp?surface=cli),
  where `features.mcp_lazy_stdio_startup` starts an optional stdio server on its
  first tool call when a cached tool list exists.

A stdio server's environment follows these, read on 2026-10-27:

- Official Python SDK, a525a3d: [client/stdio.py](https://github.com/modelcontextprotocol/python-sdk/blob/a525a3d/src/mcp/client/stdio.py)
  passes only `HOME`, `LOGNAME`, `PATH`, `SHELL`, `TERM` and `USER`, with `env`
  over them; the TypeScript SDK, b415e60, the same list, and the OpenAI Agents
  SDK through the Python SDK.
- Codex, ce7adb6: [rmcp-client/src/utils.rs](https://github.com/openai/codex/blob/ce7adb6/codex-rs/rmcp-client/src/utils.rs)
  passes a slightly longer list, the variables `env_vars` names, then `env`.
- Pi, 6c384aa, passes the whole environment unless `inheritEnv` is false.

Restarts, list changes, resources and prompts follow these, read on 2026-10-30:

- MCP specification 2026-07-28, 5f5440b: [versioning](https://modelcontextprotocol.io/specification/2026-07-28/basic/versioning)
  for `server/discover`, the fallback to `initialize` and -32022;
  [Streamable HTTP](https://modelcontextprotocol.io/specification/2026-07-28/basic/transports/streamable-http)
  for the headers, `x-mcp-header` and cancelling by closing the stream;
  [subscriptions](https://modelcontextprotocol.io/specification/2026-07-28/basic/patterns/subscriptions)
  for `subscriptions/listen`. The [stdio transport](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/5f5440bb26a62e2cf3440b92da5a667efa03b267/docs/specification/2026-07-28/basic/transports/stdio.mdx)
  says a client SHOULD restart a server that exits unexpectedly, and that
  requests in flight are lost. The 2025-11-25 [schema](https://github.com/modelcontextprotocol/modelcontextprotocol/blob/38c84e9f93ad191d9eb26d92b945d17bd0efcaf3/schema/2025-11-25/schema.ts)
  defines `resources/list`, `resources/read`, `prompts/list`, `prompts/get` and
  `notifications/tools/list_changed`.
- Claude Code: [MCP](https://code.claude.com/docs/en/mcp) lists the tools again
  after `list_changed` and keeps the old list if that fails; `claude -p` starts
  a stdio server again on the next tool call.
- Official Python SDK, d7845c0: [client/stdio.py](https://github.com/modelcontextprotocol/python-sdk/blob/d7845c073a2b9ba5ab2817ecf93d3e45ef24cd14/src/mcp/client/stdio.py)
  does not restart a server; a new client connects again.

Read [mcp/](../agent/mcp/) for the client, [cli.py](../agent/cli.py) for the
hook and `/prompt`, and
[11_mcp.py](../examples/11_mcp.py) for the example.
