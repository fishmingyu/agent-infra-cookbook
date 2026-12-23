# Skills and discovery

Bring a tool's definition or a skill's instructions into a request only when the model asks for it, and only within
what the run's permissions allow.

## The question

A calendar assistant has 100 registered tools and a calendar Skill. Only three controls need to appear in every request: find_tools, call_tool and read_skill. Finding a tool must still respect the current capability policy.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.17_skills
uv run python -m examples.69_tool_search
```

`17_skills` writes three skills to disk and runs a catalog without tool search. The system prompt lists each skill
under `Catalog.listing`'s heading. The model reads the calendar skill with `read_skill`, then searches the calendar
before it cancels, and the other two skills are never read, as the book's Skills figure draws it.

`69_tool_search` holds a hundred tools, keeps `run_command` resident and names twelve groups. A search for "calendar"
finds three tools, and two of them are called through call_tool. The other 96 definitions are never sent, as the
book's Tool Search figure draws it.

## How it works

### Selection is per request

As a hook, Catalog reads which tools were found from the `find_tools` results in the request's messages, each
matched to its call by id. Added as an extension, with `Agent(extensions=[catalog])` as the CLI does, it keeps them
in its own state instead, saved in the Session with the search's batch. Either way a resumed session keeps what it
found, and nothing found in one conversation carries over to another.

Pass a callable such as `servers.tools` for a live cached catalog, and refresh
its registrations before the discovery hook. `always=[qualified_name]` keeps
common tools resident, subject to current permission. `groups={name: line}` lists
the groups of the other tools in the system prompt, so the model knows what to
search for without seeing any of their definitions. `search_tool()` exposes
only the search control for a catalog without Skills. The same function-calling
mechanism handles local functions and MCP-adapted tools; see
[context loading and native API differences](reference/tool-discovery.md).

### Skill loading is text access

The standard-library reader supports a documented subset of the frontmatter that the [Agent Skills specification](https://agentskills.io/specification) defines, and bounded resource reads. Traversal and escaping symlinks are rejected. Loading a skill runs none of its scripts; the model runs one only through a tool, as it runs any other command.

### Discovery cannot grant permission

A request hook only narrows the registry it receives. Removing a capability in another policy hook keeps it removed after discovery. `find_tools` and `call_tool` stay in every request: they grant nothing, and what they find and reach follows the rules for those tools. Skill allowed-tools metadata grants no authority here.

## Connect it

```python
catalog = Catalog(candidates, [Skill.load("skills/calendar")])
agent = Agent(tools=catalog.tools(), hooks=[catalog.hook()])
# find_tools returns a candidate's definition; call_tool runs it by name.
# read_skill loads text separately; policy still applies.
```

Catalog.tools() supplies discovery controls and configured candidates. Catalog.hook() keeps the same tool list in every request and reads the found names from successful `find_tools` results in the request's messages, matched to their calls by id; `Agent(extensions=[catalog])` keeps them in the extension's state, committed with each batch. The model calls a found tool through `call_tool`, which runs it under its own name. Skill.load(directory) reads metadata; read_skill(name, path) reads bounded UTF-8 text inside that skill root.

Read the [implementation](../agent/ext/scale/skills.py) and
[contract reference](reference/skills.md).

## Boundaries

The loader reads a plain or quoted name and description, and a folded or literal description, not arbitrary YAML. Tool search is lexical. No script execution, automatic skill routing, filesystem watcher or cross-conversation activation cache is included. With `Catalog.hook()`, if compaction removes a search result from what the model sees, the model must search for the tool again; as an extension the catalog still holds what it found. A summary grants no permission.
