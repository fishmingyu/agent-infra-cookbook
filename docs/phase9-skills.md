# Phase 9: Skills & discovery

Discover relevant context on demand, then intersect it with current authority.

## The question

A calendar assistant has 100 registered tools and a calendar Skill. Only three controls need to appear in every request: find_tools, call_tool and read_skill. Finding a tool must still respect the current capability policy.

The browser question starts with a prediction, then lets the reader change a condition,
inspect the authored engineering figure and debug a faulty implementation. Its values
are illustrative. The Python example below exercises real handlers through the runtime.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.17_skills
uv run python -m examples.69_tool_search
```

`17_skills` writes three skills to disk and runs a catalog without tool search: the system prompt lists each skill
under `Catalog.listing`'s heading, the model reads the calendar skill with `read_skill`, then searches the calendar
before it cancels, and the other two skills are never read, as the book's Skills figure draws it.
`69_tool_search` holds a hundred tools, keeps `bash` resident and names twelve groups. A search for "calendar"
finds three tools, two of them are called through call_tool, and 96 definitions are never sent, as the book's Tool
Search figure draws it.

The scripted client makes the example deterministic; it demonstrates the harness
contract, not a live model's competence. Tests check actual state and denied effects.

## How it works

### Selection is per request

Catalog reconstructs activation from successful discovery receipts in the current conversation. It keeps no shared activated set across unrelated runs.

Pass a callable such as `servers.tools` for a live cached catalog, and refresh
its registrations before the discovery hook. `always=[qualified_name]` keeps
common tools resident, subject to current permission. `groups={name: line}` lists
the groups of the other tools in the system prompt, so the model knows what to
search for without seeing any of their definitions. `search_tool()` exposes
only the search control for a catalog without Skills. The same function-calling
mechanism handles local functions and MCP-adapted tools; see
[context loading and native API differences](reference/tool-discovery.md).

### Skill loading is text access

The standard-library reader supports a documented subset of frontmatter and bounded resource reads. Traversal and escaping symlinks are rejected; scripts are never executed.

### Discovery cannot grant permission

A request hook only narrows the registry it receives. Removing a capability in another policy hook keeps it removed after discovery. `find_tools` and `call_tool` stay in every request: they grant nothing, and what they find and reach follows the rules for those tools. Skill allowed-tools metadata grants no authority here.

## Connect it

```python
catalog = Catalog(candidates, [Skill.load("skills/calendar")])
agent = Agent(tools=catalog.tools(), hooks=[catalog.hook()])
# find_tools returns a candidate's definition; call_tool runs it by name.
# read_skill loads text separately; policy still applies.
```

Catalog.tools() supplies discovery controls and configured candidates. Catalog.hook() keeps the same tool list in every request and derives the found names from successful, correlated tool results; the model calls a found tool through `call_tool`, which runs it under its own name. Skill.load(directory) reads metadata; read_skill(name, path) reads bounded UTF-8 text inside that skill root.

Read the [implementation](../agent/ext/scale/skills.py) and
[contract reference](reference/skills.md). The owning layer is `agent/ext/`;
it uses the public runtime, registry and hook interfaces and adds no runtime dependency.

## Reference and adaptation

[Primary reference](https://agentskills.io/specification) supplies context for the mechanism.
This cookbook's API, examples, fixtures and browser experiments are original teaching
implementations with the explicit limits below; no reported performance improvement
from another system is attributed to this implementation.

## Boundaries

The loader supports plain/quoted name and description plus folded/literal descriptions, not arbitrary YAML. Tool search is lexical. No script execution, automatic skill routing, filesystem watcher or cross-conversation activation cache is included. If compaction removes a discovery receipt from the request view, rediscover the tool; no permission is inferred from a summary.

Keep world-facing validation in tool handlers and backends. A diagram or scripted
success does not establish live-model reliability. See [runtime design](design.md)
for the layer, run-record and whole-batch contracts that remain in effect.
