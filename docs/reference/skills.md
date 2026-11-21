# Skills & discovery reference

The [phase guide](../phase9-skills.md) develops the learning question.

## Interface and state

Catalog.tools() supplies discovery controls and configured candidates. Catalog.hook() derives activated names from successful, correlated tool results, then narrows the request registry. Skill.load(directory) reads metadata; read_skill(name, path) reads bounded UTF-8 text inside that skill root.

### Selection is per request

Catalog reconstructs activation from successful discovery receipts in the current conversation. It keeps no shared activated set across unrelated runs.

### Skill loading is text access

The standard-library reader supports a documented subset of frontmatter and bounded resource reads. Traversal and escaping symlinks are rejected; scripts are never executed.

### Discovery cannot grant permission

A request hook only narrows the registry it receives. Removing a capability in another policy hook keeps it removed after discovery. Skill allowed-tools metadata grants no authority here.

## API

| Call | Contract |
| --- | --- |
| `Skill.load(directory)` | Reads only the frontmatter of `directory/SKILL.md`, at most 8192 bytes. `name` must equal the directory name: lowercase words joined by hyphens, at most 64 characters. `description` has 1–1024 characters. Otherwise `ValueError`; the body is not read. |
| `skill.read(path="SKILL.md")` | The text of a file under the skill directory, at most 100,000 bytes of UTF-8. Traversal, absolute paths and symlinks that leave the directory raise `ValueError`. |
| `Catalog(tools, skills, limit=3, always=(), groups=None)` | Candidate tools and skills. `tools` is an iterable or a callable returning current cached registrations; refresh the registry before selection. `always` names resident tools, without granting authority. `groups` maps a group name to one line about its tools; the system prompt lists the groups, cut to the first line and 250 characters, and no tool that is not offered. Unknown names raise `ValueError`. `find_tools` and `read_skill` are reserved names; skill names are unique. |
| `catalog.search_tool()` | The `find_tools` control alone, for an MCP or ordinary-function catalog without Skills. |
| `find_tools(query)` | `{"activated": [name], "matches": [{"name", "description"}]}`: at most `limit` candidates sharing words with the query (1–1000 characters). |
| `read_skill(name, path)` | `{"skill", "path", "text"}`. Grants no tool. |
| `catalog.hook()` | Offers resident candidates and those activated by successful `find_tools` results in this conversation, and lists Skill metadata. It only removes tools: put it after refresh and policy hooks. |

## Failure and lifetime

The loader supports plain/quoted name and description plus folded/literal descriptions, not arbitrary YAML. Tool search is lexical. No script execution, automatic skill routing, filesystem watcher or cross-conversation activation cache is included.

Discovery changes the Chat Completions `tools` array. It does not implement
Anthropic's native `defer_loading` or prove cache-prefix preservation. See
[tool discovery](tool-discovery.md) for the provider-specific distinction,
MCP integration and the 100-tool [offline example](../../examples/25_mcp_discovery.py).

Normal tool errors are model feedback. An error that stops the run carries `error.run`;
run-local audit metadata stays on `Run.audit`, outside model context. Each example uses
explicit resource ownership and cleanup. No generic external rollback is promised.

## Verification

See [the implementation](../../agent/ext/skills.py),
[offline example](../../examples/17_skills.py),
and [browser mechanism models](../../book/learn/expanded-models.mjs).
The authored [figures](../../book/learn/expanded-figures.mjs) use the same selected
conditions while preserving topology. Tests check source links, predictions,
debugging feedback and geometry as well as the Python behavioral contracts.
