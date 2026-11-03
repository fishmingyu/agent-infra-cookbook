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
| `Catalog(tools, skills, limit=3)` | Candidate tools and skills. `find_tools` and `read_skill` are reserved names; skill names are unique. |
| `find_tools(query)` | `{"activated": [name], "matches": [{"name", "description"}]}`: at most `limit` candidates sharing words with the query (1–1000 characters). |
| `read_skill(name, path)` | `{"skill", "path", "text"}`. Grants no tool. |
| `catalog.hook()` | Offers a candidate only after a successful `find_tools` result in this conversation activated it, and lists skill metadata in the system prompt. It only removes tools: put it after policy hooks. |

## Failure and lifetime

The loader supports plain/quoted name and description plus folded/literal descriptions, not arbitrary YAML. Tool search is lexical. No script execution, automatic skill routing, filesystem watcher or cross-conversation activation cache is included.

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
