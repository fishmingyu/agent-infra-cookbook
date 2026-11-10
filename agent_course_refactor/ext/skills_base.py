"""Provided: the parts of skills.py that lesson 13 · skills does not write.

Discover trusted skill metadata and tool schemas without loading every body into model context.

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

from dataclasses import dataclass
import json
from pathlib import Path
import re
from typing import Callable, Iterable

from agent.loop.base import Hook
from agent.tools.tool import Tool
from agent.tools.registry import ToolRegistry


NAME = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
MAX_FILE = 100_000


def skill_header(path: Path) -> dict:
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
class SkillBase:
    """A trusted skill directory: its name and description from SKILL.md, and bounded reads of its files."""

    name: str
    description: str
    directory: Path




class CatalogBase:
    """One trusted catalog; requests derive activated tools from successful discovery results.

    tools is an iterable or a callable returning the current cached registrations. For a live MCP source,
    refresh its registry before this hook. always names resident candidates; it never restores a tool that
    current policy removed. Unknown resident names, duplicate tools or reserved control names raise ValueError.
    This adapter changes the Chat Completions tools array; it does not implement native defer_loading or
    guarantee preservation of a provider's prompt cache.
    """

    def __init__(self, tools: Iterable[Tool] | Callable[[], Iterable[Tool]] = (), skills: Iterable["Skill"] = (), *,
                 limit: int = 3, always: Iterable[str] = ()):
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



class DiscoveryHookBase(Hook):
    def __init__(self, catalog: "Catalog"):
        self.catalog = catalog
