# Skills & discovery reference

The [phase guide](../phase9-skills.md) develops the learning question.

## Interface and state

Catalog.tools() supplies discovery controls and configured candidates. Catalog.hook() keeps every request's tool list the same: resident candidates, `find_tools`, `read_skill` and `call_tool`. It reads the found names from successful `find_tools` results in the request's messages, each matched to its call by id, and `call_tool` runs only those and the tools the request offers; as an extension, the catalog keeps them in its own state instead (`Agent(extensions=[catalog])` below). A found tool whose definition has changed since must be found again. Skill.load(directory) reads metadata; read_skill(name, path) reads bounded UTF-8 text inside that skill root.

### Selection is per request

The hook works out which tools were found from the successful search results in the current conversation; the
extension keeps them in its state, saved in the Session with each batch. A resumed session keeps what was found
either way, and nothing found in one conversation carries over to another. Because the list never changes, a search
does not change the start of the requests that follow.

### Skill loading is text access

The standard-library reader supports a documented subset of frontmatter and bounded resource reads. Traversal and escaping symlinks are rejected. Loading a skill runs none of its scripts; the model runs one only through a tool, as it runs any other command.

### Discovery cannot grant permission

A request hook only narrows the registry it receives. Removing a capability in another policy hook keeps it removed after discovery: a search does not find it, and `call_tool` reaches only tools that registry still holds.

The two entry points are the exception: `find_tools` and `call_tool` are in every request, whatever a policy removes, and a policy's rules need not name them. They grant nothing. What they find and reach is decided by the rules for those tools, so a policy limits search by what it allows; it does not take the search away. A fixed list also keeps every request's start the same. Skill allowed-tools metadata grants no authority here.

## API

| Call | Contract |
| --- | --- |
| `Skill.load(directory)` | Reads only the frontmatter of `directory/SKILL.md`, at most 8192 bytes. `name` must equal the directory name: lowercase words joined by hyphens, at most 64 characters. `description` has 1–1024 characters. Otherwise `ValueError`; the body is not read. |
| `skill.read(path="SKILL.md")` | The text of a file under the skill directory, at most 100,000 bytes of UTF-8. Traversal, absolute paths and symlinks that leave the directory raise `ValueError`. |
| `Catalog(tools, skills, limit=3, always=(), groups=None, search=None)` | Candidate tools and skills. `search(context)` decides from a run's context whether it searches: a run that does not gets every candidate policy left in its tool list, no `find_tools` or `call_tool`, and no groups in the system prompt. Decide it from what a conversation keeps, such as the user, so the list stays the same. What a run may use is still policy's. `tools` is an iterable or a callable returning current cached registrations; refresh the registry before selection. `always` names resident tools, without granting authority. `groups` maps a group name to one line about its tools; the system prompt lists the groups, cut to the first line and 250 characters, and no tool that is not offered. Unknown names raise `ValueError`. `find_tools`, `call_tool` and `read_skill` are reserved names: a candidate with one of them raises `ValueError`, and so does a request whose registry already holds `call_tool`, which the catalog adds itself; skill names are unique. |
| `catalog.search_tool()` | The `find_tools` control alone, for an MCP or ordinary-function catalog without Skills. |
| `find_tools(query)` | `{"activated": [name], "matches": [{"name", "description", "parameters"}]}`: at most `limit` candidates sharing words with the query (1–1000 characters), each with its definition; a name splits at `_`, and each Chinese or Japanese character counts as a word; with none, also a `note` that says no tool matches. In a run it searches only the candidates the request's registry still holds, so a tool a policy removed is never found; `catalog.find()` outside a run searches them all. |
| `call_tool(name, arguments)` | Runs a tool found in this conversation, or one the request offers, by name; `arguments` may be an object or its JSON text. While `call_tool` is offered, the loop resolves it to a call of that tool with the same id: `before_tool` hooks, approval, `after_tool` hooks and the audit see that tool, and the audit adds `"through": "call_tool"`; the conversation keeps the call the model made. Arguments that are neither an object nor its JSON text are refused with an error saying so. A name that was not found, a found tool whose definition has changed, or a control is refused with an error telling the model to search again. A failed or refused inner call answers with that tool's error. |
| `read_skill(name, path)` | `{"skill", "path", "text"}`. Grants no tool. |
| `catalog.hook()` | Offers the resident candidates and the controls, keeps `find_tools` and `call_tool` in every request (the registry's `kept()`), and lists Skill metadata and the tool groups. It reaches only tools the registry it receives still holds: put it after refresh and policy hooks. |
| `Agent(extensions=[catalog])` | The same, as an extension: it owns the candidates and controls and keeps what was found in its own state, so compaction that removes a receipt keeps the found tool callable. A hook that returns a registry it built, as a refresh with `McpServers.update()` does, gets the same list and search: the catalog wraps that registry again before the next hook sees it. |

## Skills drafted from runs

A `Catalog` reads trusted skill metadata, so a skill a model writes reaches one only through
[experience.py](../../agent/ext/improve/experience.py):

1. `draft_skill(trial, staging, grade=..., model=..., client=...)` drafts from a trial that passed, whose
   environment was observed and that the application's grader passes. It writes the reply, checked as `Skill.load`
   checks a skill, to `staging/<name>/SKILL.md`.
2. `admit(skill, root, build, held_out, approve=...)` replays the held-out tasks with the skills in `root`, then
   with the draft added. It refuses the draft if any task does worse, or has no score from one of the two runs.
   Otherwise it asks `approve` with a call to `admit_skill` carrying the skill's text, under the registry's rule for a
   tool that needs approval.
3. Only an approved draft moves into `root`; `installed(root)` loads what a `Catalog` should read.

The approval covers the text as it was then. No digest is kept, so a file edited in `root` later is loaded without
another question. MCP's [Skills extension](https://modelcontextprotocol.io/extensions/skills/overview), which hosts are
still adding, ties an approval to the files: a server must list every file of a skill with its SHA-256 digest and size,
unless it marks the content as generated, the host must check both before it uses a file, and "A changed, added, or
removed file revokes that approval".

See [Prompts and skills from experience](../phase23-prompts-and-skills.md).

## Failure and lifetime

The loader reads a plain or quoted name and description, and a folded or literal description, not arbitrary YAML. Tool search is lexical. No script execution, automatic skill routing, filesystem watcher or cross-conversation activation cache is included.

Discovery keeps the Chat Completions `tools` array the same in every request. It
does not implement Anthropic's native `defer_loading` and measures no cache hits. See
[tool discovery](tool-discovery.md) for the provider-specific distinction,
MCP integration and the 100-tool [offline example](../../examples/25_mcp_discovery.py).

## Source

See [the implementation](../../agent/ext/scale/skills.py),
and the [offline example](../../examples/17_skills.py).
