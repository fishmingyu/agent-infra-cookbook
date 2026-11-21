"""Discover trusted skill metadata and tool schemas without loading every body into model context.

Configure roots and tool candidates in Python. SKILL.md frontmatter is read as a subset of YAML: name and
description as plain, quoted or block (| or >, with - or + chomping) strings, a plain string may continue on
indented lines, and other fields are ignored. Relative indentation inside a literal block is not kept. This is
not a general YAML parser. Skill reads stay under their configured directory and are bounded UTF-8 text.
No script is executed and allowed-tools metadata never grants permission.

Catalog.tools() includes all candidates and discovery tools; hook() narrows the current request's registry.
Only successful find_tools receipts in this run's history activate candidates. State is derived per request,
not shared across agents or scopes. An earlier policy hook can narrow tools further; discovery never adds
one back. New conversations rediscover; a resumed conversation derives selection from its stored receipts.
"""

from dataclasses import dataclass, replace
import json
from pathlib import Path
import re
from typing import Callable, Iterable, Mapping

from agent.loop import Extension, Hook, Request
from agent.tools.registry import Tool, ToolRegistry, run_context

NAME = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
MAX_FILE = 100_000
MAX_GROUP_LINE = 250  # characters of a group's line in the system prompt


def _header(path: Path) -> dict:
    """The name and description in SKILL.md's frontmatter; see the module docstring for the YAML it reads."""
    with path.open(encoding="utf-8-sig") as file:
        if file.readline().strip() != "---":
            raise ValueError("SKILL.md needs YAML frontmatter")
        lines, size = [], 0
        for line in file:
            size += len(line.encode("utf-8"))
            if size > 8192:
                raise ValueError("skill metadata exceeds 8192 bytes")
            if line.strip() == "---":
                break
            lines.append(line.rstrip("\r\n"))
        else:
            raise ValueError("unterminated skill frontmatter")
    entries = []  # each top-level line with the indented or blank lines that continue it
    for line in lines:
        if line.startswith((" ", "\t")) or not line.strip():
            if entries:
                entries[-1][1].append(line.strip())
        else:
            entries.append((line, []))
    values = {}
    for line, more in entries:
        match = re.match(r"^(name|description):\s*(.*?)\s*$", line)
        if match is None:
            continue
        key, value = match.groups()
        if key in values:
            raise ValueError(f"duplicate skill metadata: {key}")
        values[key] = _scalar(value, more)
    name, description = values.get("name", ""), values.get("description", "").strip()
    if not NAME.fullmatch(name) or len(name) > 64 or name != path.parent.name:
        raise ValueError("skill name must match its directory and use lowercase words separated by hyphens")
    if not description or len(description) > 1024:
        raise ValueError("skill description must contain 1–1024 characters")
    return {"name": name, "description": description}


def _scalar(value: str, more: list[str]) -> str:
    """One metadata value: `value` on the key's line, `more` the stripped lines that continue it."""
    while more and not more[-1]:
        more = more[:-1]
    block = re.fullmatch(r"([|>])[-+]?", value)  # chomping only changes trailing newlines, which are stripped
    if block:
        return "\n".join(more) if block.group(1) == "|" else _fold(more)
    if value.startswith('"') or value.startswith("'"):
        if more:
            raise ValueError("unsupported skill metadata: a quoted string over several lines")
        if value.startswith('"'):
            value = json.loads(value)
            if not isinstance(value, str):
                raise ValueError("skill metadata must be text")
            return value
        if len(value) < 2 or not value.endswith("'"):
            raise ValueError("unterminated skill metadata string")
        return value[1:-1].replace("''", "'")
    value = value.split(" #", 1)[0].rstrip()
    if value[:1] and value[0] in "!&*[{|>%@`":
        raise ValueError("unsupported skill metadata; use a plain, quoted or block string")
    return _fold([value, *more] if value else more)


def _fold(rows: list[str]) -> str:
    """Join lines as YAML folds them: with spaces, except that a blank line becomes a line break."""
    text = ""
    for row in rows:
        text += "\n" if not row else (" " + row if text and not text.endswith("\n") else row)
    return text


@dataclass(frozen=True)
class Skill:
    """A trusted skill directory: its name and description from SKILL.md, and bounded reads of its files."""

    name: str
    description: str
    directory: Path

    @classmethod
    def load(cls, directory: str | Path) -> "Skill":
        """Read the metadata of directory/SKILL.md; invalid or oversized (8192 bytes) frontmatter, or a name
        other than the directory's, raises ValueError. The body is not read."""
        directory = Path(directory).resolve()
        path = (directory / "SKILL.md").resolve()
        if path.parent != directory:
            raise ValueError("SKILL.md must stay inside its configured directory")
        return cls(**_header(path), directory=directory)

    def read(self, path: str = "SKILL.md") -> str:
        """Read bounded text under this skill root; traversal and escaping symlinks raise ValueError."""
        if not isinstance(path, str) or not path:
            raise ValueError("path must be nonempty text")
        target = (self.directory / path).resolve()
        if not target.is_relative_to(self.directory):
            raise ValueError("skill resource must stay under its configured directory")
        with target.open("rb") as file:
            content = file.read(MAX_FILE + 1)
        if len(content) > MAX_FILE:
            raise ValueError("skill resource exceeds the text limit")
        return content.decode("utf-8-sig")


class Catalog:
    """One trusted catalog; requests derive activated tools from successful discovery results.

    tools is an iterable or a callable returning the current cached registrations. For a live MCP source,
    refresh its registry before this hook. always names resident candidates; it never restores a tool that
    current policy removed. groups maps a group name to one line about the tools in it; the system prompt lists
    them so the model knows what it can search for, and lists no tool. A line is cut to its first line and 250
    characters. Unknown resident names, duplicate tools or reserved control names raise ValueError.
    This adapter changes the Chat Completions tools array; it does not implement native defer_loading or
    guarantee preservation of a provider's prompt cache.
    """

    def __init__(self, tools: Iterable[Tool] | Callable[[], Iterable[Tool]] = (), skills: Iterable[Skill] = (), *,
                 limit: int = 3, always: Iterable[str] = (), groups: Mapping[str, str] | None = None):
        if limit < 1:
            raise ValueError("discovery limit must be positive")
        self.source = tools if callable(tools) else list(tools)
        candidates = self.candidates
        self.always = frozenset(always)
        unknown = self.always - {t.name for t in candidates}
        if unknown:
            raise ValueError(f"unknown always-loaded tools: {', '.join(sorted(unknown))}")
        entries = list(skills)
        self.skills = {s.name: s for s in entries}
        if len(self.skills) != len(entries):
            raise ValueError("skill names must be unique")
        self.limit = limit
        self.groups = {name: (about.strip().splitlines() or [""])[0][:MAX_GROUP_LINE]
                       for name, about in (groups or {}).items()}

    def listing(self) -> str | None:
        """The system prompt's lines for this catalog: its skills, then the groups of tools a search can find."""
        parts = []
        if self.skills:
            parts.append("Available skills (read_skill loads instructions; permissions remain unchanged):\n" +
                         "\n".join(f"- {s.name}: {s.description}" for s in self.skills.values()))
        if self.groups:
            parts.append("More tools are not offered yet. find_tools searches them; these are their groups:\n" +
                         "\n".join(f"- {name}: {about}" if about else f"- {name}" for name, about in self.groups.items()))
        return "\n\n".join(parts) or None

    @property
    def candidates(self) -> list[Tool]:
        """The current catalog snapshot. A callable source reads cached registrations, not model context.

        Refresh external discovery before the hook. Duplicate or reserved names raise ValueError.
        """
        tools = list(self.source() if callable(self.source) else self.source)
        ToolRegistry(tools)
        if {t.name for t in tools} & {"find_tools", "read_skill"}:
            raise ValueError("candidate names conflict with catalog controls")
        return tools

    def find(self, query: str) -> dict:
        """Rank candidate tools by the query's words in their names and descriptions. Returns {activated,
        matches} for at most `limit` tools; the hook offers the activated ones from the next request on."""
        if not isinstance(query, str) or not query.strip() or len(query) > 1000:
            raise ValueError("query must contain 1–1000 characters")
        terms = set(re.findall(r"[\w]+", query.casefold().replace("_", " ")))
        ranked = []
        for tool in self.candidates:
            words = set(re.findall(r"[\w]+", (tool.name + " " + tool.description).casefold().replace("_", " ")))
            score = len(terms & words)
            if score:
                ranked.append((-score, tool.name, tool))
        found = [tool for _, _, tool in sorted(ranked)[:self.limit]]
        return {"activated": [tool.name for tool in found],
                "matches": [{"name": tool.name, "description": tool.description} for tool in found]}

    def read(self, name: str, path: str = "SKILL.md") -> dict:
        """Return {skill, path, text}: a file of the named skill, at most 100,000 bytes of UTF-8. Reading grants
        no tool; an unknown skill, or a path leaving its directory, raises ValueError."""
        if name not in self.skills:
            raise ValueError(f"unknown skill: {name}")
        return {"skill": name, "path": path, "text": self.skills[name].read(path)}

    def tools(self) -> list[Tool]:
        """Every candidate tool, then find_tools and read_skill. Register them all; hook() offers a candidate only
        once a successful find_tools result in this conversation activated it."""
        return [*self.candidates, self.search_tool(),
                Tool("read_skill", "Read a trusted skill's instructions or a resource; this grants no tool permission.",
                     {"type": "object", "properties": {"name": {"type": "string"}, "path": {"type": "string"}},
                      "required": ["name"]}, self.read)]

    def search_tool(self) -> Tool:
        """The find_tools control alone, for catalogs without skills, such as an MCP tool catalog."""
        return Tool("find_tools", "Search deferred tool names and descriptions before using them; "
                    "matches become available on the next request. Search again if a needed tool is absent.",
                    {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}, self.find)

    def extension(self):
        """Persist activation as owned state instead of searching a possibly compacted transcript."""
        catalog = self
        class Discovery(Extension):
            name = "skills"
            def prompt(self, view):
                return catalog.listing()
            def tools(self, view):
                active = set(view.state.get("active", ())) | catalog.always
                def find(query):
                    receipt = catalog.find(query)
                    run_context().request("skills.activate", receipt["activated"])
                    return receipt
                controls = catalog.tools()[-2:]
                return [*(t for t in catalog.candidates if t.name in active),
                        replace(controls[0], function=find), controls[1]]
            def request(self, action, value, state):
                if action != "skills.activate" or not isinstance(value, list) or any(
                        not isinstance(name, str) or name not in {t.name for t in catalog.candidates}
                        for name in value):
                    raise ValueError("invalid skill activation")
                return {"active": sorted(set(state.get("active", [])) | set(value))}
        return Discovery()

    def hook(self) -> Hook:
        """The request hook: hides candidates not yet activated and lists the skills and the tool groups in the
        system prompt. Put it after policy hooks, as it only removes tools."""
        return _Discover(self)


class _Discover(Hook):
    def __init__(self, catalog: Catalog):
        self.catalog = catalog

    def before_request(self, request: Request) -> Request:
        calls, active = {}, set()
        for message in request.messages:
            for call in message.get("tool_calls") or []:  # some providers send null with a final answer
                calls[call["id"]] = call["function"]["name"]
            if message["role"] == "tool" and calls.get(message.get("tool_call_id")) == "find_tools":
                try:
                    receipt = json.loads(message["content"])
                    names = receipt.get("activated", [])
                    if isinstance(names, list) and all(isinstance(n, str) for n in names):
                        active.update(names)
                except (ValueError, TypeError, AttributeError):
                    pass
        hidden = {t.name for t in self.catalog.candidates} - active - self.catalog.always
        tools = request.tools.only(t.name for t in request.tools if t.name not in hidden)
        listing = self.catalog.listing()
        system = request.system + ("\n\n" + listing if listing else "")
        return replace(request, tools=tools, system=system.strip())
