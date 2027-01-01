# Tool discovery and context loading

A host can register hundreds of tools without placing every schema in model
context. Which definitions a request carries is the client's choice: a hundred
Python function tools cost the same context as a hundred equivalent tools from an
MCP server. MCP lists tools and runs them; it does not ask for every definition
to be sent to the model.

## Four inventories

| Inventory | What it contains | Owner |
| --- | --- | --- |
| Host catalog | Full schemas and handlers discovered or configured locally | Application and MCP client |
| Offered definitions | Resident tools, `find_tools` and `call_tool`, the same in every request | Function-calling adapter |
| Found definitions | Tools a search found in this conversation, carried in its results | Conversation history |
| Executable authority | Current tool availability, argument guards and approval | Runtime and world-facing handlers |

Searching returns a definition; it never grants permission. Put the hook that
refreshes the catalog first, then the policy hooks that narrow it, then the one
that picks what a request offers. A changed MCP list refreshes the host catalog;
it does not load the whole server into model context.

## This cookbook

The CLI enables MCP tool search by default:

```bash
uv run python -m agent --mcp .mcp.json
uv run python -m agent --mcp .mcp.json --mcp-always mcp__expenses__read_policy
uv run python -m agent --mcp .mcp.json --mcp-tool-search off    # or --no-mcp-tool-search
uv run python -m agent --mcp .mcp.json --mcp-tool-search auto:5
uv run python -m examples.25_mcp_discovery
uv run python -m examples.74_mcp_loading
```

Each MCP server is a group: the first request lists the servers whose tools can
be searched, with the server's title when it gives one, and none of their tools.
A server's `"always_load": true` in the file offers its tools in every request,
and `false` keeps them behind search whatever the mode; `--mcp-tool-search` decides
for the others: `on`, `off`, or `auto`, which offers them upfront while their
definitions fit in 10% of the context window (`auto:N`, N%) and searches beyond.
[Load servers eagerly or lazily](../phase5-mcp.md#load-servers-eagerly-or-lazily)
has `McpServers.split()`, which makes that choice, and `lazy_start`, which leaves a
server stopped until a call needs it. `--mcp-always NAME` is repeatable and uses
qualified registry names. It requires MCP tool search; a misspelled or
unregistered name stops startup, and a tool already offered upfront is skipped. Search changes
no approval: an untrusted server's tools and resource reads still ask, and a
trusted server's run without asking. Resources keep
their two small tools, one to list and one to read; what a resource holds enters
context only when the model reads it.

The same extension works with ordinary function tools:

```python
class Refresh(Hook):
    def __init__(self, servers):
        self.servers = servers

    def before_request(self, request):
        return replace(request, tools=self.servers.update(request.tools))

loaded, searched = servers.split()  # a server's always_load decides, the rest are searched
catalog = Catalog(lambda: servers.tools(searched), always=["mcp__expenses__read_policy"])
agent = Agent(
    tools=[*servers.tools(), catalog.search_tool()],
    hooks=[Refresh(servers), catalog.hook()],
)
# A policy hook goes between Refresh(servers) and catalog.hook().
# A normal function catalog can pass an iterable instead of a callable.
```

[25_mcp_discovery.py](../../examples/25_mcp_discovery.py) defines this `Refresh` hook; the CLI refreshes through its own hook in [cli.py](../../agent/cli.py).

[69_tool_search.py](../../examples/69_tool_search.py) does that with a hundred function tools, `run_command` resident and
twelve groups: the run the book's Tool Search figure draws.

`Catalog` lives in [the extension layer](../../agent/ext/scale/skills.py), with no
MCP protocol dependency. Given a callable, it reads the tools as they were last
listed; the refresh hook before it asks the servers. `always` keeps chosen
candidates resident, subject to current policy. `groups` names the groups of the
other candidates, one line each, in the system prompt, so the model knows what it
can search for; the tools themselves are not offered, and a search returns their definitions. `search_tool()` registers only
`find_tools`; `tools()` additionally registers candidates and the Skill reader.

A successful search result, matched to its call, makes the names it returned
callable through `call_tool`, and carries their definitions in the conversation.
The tool list itself never changes, so a search leaves the start of every later
request as it was.

The loop resolves a `call_tool` call to a call of the found tool with the same id,
so the run's `before_tool` hooks, approval, `after_tool` hooks and audit see that
tool, as for a direct call; the conversation keeps the model's call. A found tool
whose definition has changed since the search must be found again. A search finds
only the candidates the request's registry still holds: a tool a policy removed is
neither found nor called.

`Catalog(..., search=lambda context: ...)` turns searching off for some runs, such
as one user's. Those runs get every tool policy left in the list itself, as a
small set is best offered, and nothing to search.

With `catalog.hook()`, what was found comes from this conversation's search
results, a resumed session's included, and if compaction removes a search result,
the tool must be found again. The CLI adds the catalog as an extension, which keeps
what was found in its own state, saved in the session with each batch, so compaction
does not drop it. Nothing found is shared across users or agents. A stale or removed
tool cannot run through a registry that no longer holds it, and a failed search
finds nothing.

With request hooks, automatic context control initially counts definitions after
selection, avoiding a summary request caused only by the full host catalog.
Later checks use the last selected schema estimate. Manual compaction still
reserves the configured registry because it has no model request to filter.
If compaction changes discovery receipts, the rebuilt request is checked again
and its selected schemas become the next estimate's baseline.

The offline example connects to 100 local demonstration MCP tools. Every request
has the same three schemas: `find_tools`, resident `word_count` and `call_tool`.
Finding one rare tool adds its definition to the conversation, and `call_tool`
runs it; the real handler returns `DONE`. The replies are scripted: the example
shows what each request holds, not how well a model searches.

## Anthropic's native API is a different adapter

Anthropic's [Tool Search documentation](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-search-tool)
allows `defer_loading: true` on ordinary function tools. It still receives their
full definitions in the API request, while deferring their model-context loading.
The search tool remains resident. These fields are not MCP wire protocol fields.

For its [MCP connector](https://platform.claude.com/docs/en/agents-and-tools/mcp-connector),
configuration can defer an entire server while retaining a common tool:

```json
{
  "type": "mcp_toolset",
  "mcp_server_name": "expenses",
  "default_config": {"defer_loading": true},
  "configs": {"read_policy": {"defer_loading": false}}
}
```

This is an Anthropic API configuration fragment, not this repository's
`.mcp.json` format. The cookbook has no Anthropic Messages adapter and does not
send these fields to its Chat Completions endpoint.

Anthropic explicitly documents [cache preservation](https://platform.claude.com/docs/en/agents-and-tools/tool-use/tool-use-with-prompt-caching):
searched definitions expand inline at `tool_reference` positions in conversation
history, preserving the earlier tool prefix. This cookbook reaches the same
effect without native support: the `tools` array never changes, a found
definition arrives in the search result, and the model calls it through
`call_tool`. Whether a provider then reuses its cache is the provider's; no cache
hits are measured here.

The price is the found tool's schema. Natively, the expanded definition is one
of the request's tools and the model calls it by its own name. Here the request
offers only `call_tool`, whose `arguments` is any object: the found tool's
parameters reach the model as text in the search result, never as a tool
definition, so the provider's tool calling does not hold the arguments to them.
An argument that does not fit fails when the tool runs, and the error goes back
to the model like any tool error.

[Claude Code's MCP documentation](https://code.claude.com/docs/en/mcp#configure-tool-search)
also describes default on-demand loading, with configuration and model/platform
fallbacks that can load tools upfront. Its client behavior is separate from the
MCP protocol and from this cookbook's CLI. These provider details were checked
on 2026-11-03.
