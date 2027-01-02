"""Discover trusted skill metadata and tool schemas without loading every body into model context.

Configure roots and tool candidates in Python. SKILL.md frontmatter is read as a subset of YAML: name and
description as plain, quoted or block (| or >, with - or + chomping) strings, a plain string may continue on
indented lines, and other fields are ignored. Relative indentation inside a literal block is not kept. This is
not a general YAML parser. Skill reads stay under their configured directory and are bounded UTF-8 text.
No script is executed and allowed-tools metadata never grants permission.

Catalog.tools() includes all candidates and discovery tools. hook(), or the catalog as an extension, keeps every
request's offered definitions the same: the resident candidates, find_tools, call_tool and read_skill. Every
candidate stays in the request's registry, so policy can still remove it, but a call reaches one only after a
search found it. A search returns the definitions it finds; the model calls one through call_tool, which the
registry resolves to the call to that tool with the same id, so the run's checks, hooks and audit see that tool.
Only successful find_tools receipts in this run's history make a candidate callable.
State is derived per request, not shared across agents or scopes. An earlier policy hook can narrow tools
further; discovery never adds one back. New conversations rediscover; a resumed conversation derives what was
found from its stored receipts.
"""

import contextvars
from dataclasses import dataclass, replace
import json
from pathlib import Path
import re
from typing import Callable, Iterable, Mapping

from agent.ext.memory.indexes import words
from agent.loop import Extension, Hook, Request
from agent.tools.registry import Tool, ToolRegistry, run_context

NAME = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*\Z")
MAX_FILE = 100_000
MAX_GROUP_LINE = 250  # characters of a group's line in the system prompt
CONTROLS = frozenset({"find_tools", "call_tool", "read_skill"})
SEARCH = frozenset({"find_tools", "call_tool"})  # in every request however policy narrows it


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
    The definitions a request offers stay the same from request to request, so a search does not change the start
    of what a provider may cache; a found tool's definition arrives in the search result, and it is called through
    call_tool. A found tool whose definition has changed since is not reached: the model must search again. This
    needs no native defer_loading from the provider. search(context) decides, from a run's context, whether that run
    searches; one that does not gets every candidate policy left in its tool list and no find_tools or call_tool.
    Decide it from what stays the same through a conversation, such as the user, or the tool list changes with it.
    """

    def __init__(self, tools: Iterable[Tool] | Callable[[], Iterable[Tool]] = (), skills: Iterable[Skill] = (), *,
                 limit: int = 3, always: Iterable[str] = (), groups: Mapping[str, str] | None = None,
                 search: Callable[[object], bool] | None = None):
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
        self.search = search

    def searching(self, context) -> bool:
        """Whether a run with this context searches for its tools; without `search`, every run does."""
        return self.search is None or bool(self.search(context))

    def listing(self, searching: bool = True) -> str | None:
        """The system prompt's lines for this catalog: its skills, then, for a run that searches, the groups of tools
        a search can find."""
        parts = []
        if self.skills:
            parts.append("Available skills (read_skill loads instructions; permissions remain unchanged):\n" +
                         "\n".join(f"- {s.name}: {s.description}" for s in self.skills.values()))
        if self.groups and searching:
            lines = (f"- {name}: {about}" if about else f"- {name}" for name, about in self.groups.items())
            parts.append("More tools are not offered yet. find_tools searches them; these are their groups:\n" +
                         "\n".join(lines))
        return "\n\n".join(parts) or None

    @property
    def candidates(self) -> list[Tool]:
        """The current catalog snapshot. A callable source reads cached registrations, not model context.

        Refresh external discovery before the hook. Duplicate or reserved names raise ValueError.
        """
        tools = list(self.source() if callable(self.source) else self.source)
        ToolRegistry(tools)
        if {t.name for t in tools} & CONTROLS:
            raise ValueError("candidate names conflict with catalog controls")
        return tools

    def find(self, query: str) -> dict:
        """Rank candidate tools by the query's words in their names and descriptions. Returns {activated,
        matches} for at most `limit` tools, each match with its definition; call_tool runs the activated ones.
        With no match the receipt also carries a `note` saying so.
        In a request, only candidates its registry still holds are searched: a tool policy removed is not found."""
        if not isinstance(query, str) or not query.strip() or len(query) > 1000:
            raise ValueError("query must contain 1–1000 characters")
        terms = set(words(query.replace("_", " ")))
        held = _held.get()
        ranked = []
        for tool in self.candidates:
            if held is not None and tool.name not in held:
                continue
            named = set(words(f"{tool.name} {tool.description}".replace("_", " ")))
            score = len(terms & named)
            if score:
                ranked.append((-score, tool.name, tool))
        found = [tool for _, _, tool in sorted(ranked)[:self.limit]]
        receipt = {"activated": [tool.name for tool in found],
                   "matches": [{"name": tool.name, "description": tool.description, "parameters": tool.parameters}
                               for tool in found]}
        if not found:  # two empty lists alone read like a failure
            receipt["note"] = "No tool matches this query. Search again with other words, or answer without one."
        return receipt

    def read(self, name: str, path: str = "SKILL.md") -> dict:
        """Return {skill, path, text}: a file of the named skill, at most 100,000 bytes of UTF-8. Reading grants
        no tool; an unknown skill, or a path leaving its directory, raises ValueError."""
        if name not in self.skills:
            raise ValueError(f"unknown skill: {name}")
        return {"skill": name, "path": path, "text": self.skills[name].read(path)}

    def tools(self) -> list[Tool]:
        """Every candidate tool, then find_tools and read_skill. Register them all; hook() adds call_tool, offers
        only the resident candidates and lets a call reach another once a find_tools result in this conversation
        found it."""
        return [*self.candidates, self.search_tool(),
                Tool("read_skill", "Read a trusted skill's instructions or a resource; this grants no tool permission.",
                     {"type": "object", "properties": {"name": {"type": "string"}, "path": {"type": "string"}},
                      "required": ["name"]}, self.read)]

    def search_tool(self) -> Tool:
        """The find_tools control alone, for catalogs without skills, such as an MCP tool catalog."""
        return Tool("find_tools", "Search the names and descriptions of tools that are not offered. The result "
                    "gives each match's definition; call one with call_tool. Search again if a needed tool is absent.",
                    {"type": "object", "properties": {"query": {"type": "string"}}, "required": ["query"]}, self.find)

    def extension(self):
        """Persist activation as owned state instead of searching a possibly compacted transcript."""
        catalog = self
        class Discovery(Extension):
            name = "skills"
            def prompt(self, view):
                return catalog.listing(catalog.searching(view.context))
            def tools(self, view):
                def find(query):
                    receipt = catalog.find(query)
                    run_context().request("skills.activate", receipt["matches"])
                    return receipt
                controls = catalog.tools()[-2:]
                return [*catalog.candidates, replace(controls[0], function=find), _call_control(), controls[1]]
            def registry(self, tools, view):
                if not catalog.searching(view.context):  # every tool policy leaves is offered, as without a search
                    return tools.only(t.name for t in tools if t.name not in SEARCH)
                if isinstance(tools, _Offered):  # wrapped before the hooks, and still wrapped after them
                    return tools
                definitions = view.state.get("found", {})
                found = {name: definitions.get(name) for name in view.state.get("active", ())}
                hidden = {t.name for t in catalog.candidates} - catalog.always
                return _Offered(tools, {t.name for t in tools} - hidden, found)
            def request(self, action, value, state):
                names = {t.name for t in catalog.candidates}
                if action != "skills.activate" or not isinstance(value, list) or any(
                        not isinstance(match, dict) or match.get("name") not in names for match in value):
                    raise ValueError("invalid skill activation")
                return {"active": sorted(set(state.get("active", [])) | {match["name"] for match in value}),
                        "found": {**state.get("found", {}), **{match["name"]: match for match in value}}}
        return Discovery()

    def hook(self) -> Hook:
        """The request hook: offers the definitions of the resident candidates and the controls only, and lists the
        skills and the tool groups in the system prompt. find_tools and call_tool are in every request: no policy
        removes them, and they grant nothing, since a search finds and call_tool reaches only what policy left. Put
        it after refresh and policy hooks: what they removed stays out of reach."""
        return _Discover(self)


# The tool names the executing request's registry holds, so a search finds only what policy left.
_held: contextvars.ContextVar = contextvars.ContextVar("held_tools", default=None)


def _call_control() -> Tool:
    """call_tool. The request's registry resolves a call to it into the call to the tool it names; the control
    itself runs only when that call cannot be made, and says why: arguments that are not an object, or a tool
    the request cannot reach."""
    def call_tool(name: str, arguments: dict):
        try:
            inner = json.loads(arguments) if isinstance(arguments, str) else arguments
        except (ValueError, RecursionError):  # RecursionError: nested too deep to decode
            inner = None
        if not isinstance(inner, dict):
            raise ValueError(f"the arguments for {name} must be a JSON object that follows its definition")
        raise ValueError(f"{name} cannot be called: find it with find_tools first, and search again if it was "
                         "found before, since its definition may have changed")
    return Tool("call_tool", "Call a tool that find_tools returned, by its name, with arguments that follow "
                "the definition in the search result.",
                {"type": "object", "properties": {"name": {"type": "string"}, "arguments": {"type": "object"}},
                 "required": ["name", "arguments"]}, call_tool)


# The definition of tool search's call_tool, by which a journal knows a call to it from a tool of the same name.
CALL_TOOL = _call_control().definition()


def _as_found(tool: Tool) -> dict:
    """A tool as a search result describes it, to compare with what a search returned earlier."""
    return _plain({"name": tool.name, "description": tool.description, "parameters": tool.parameters})


def _plain(value):
    """JSON-like data as plain dicts and lists, as an extension's read-only state or a stored receipt reads back."""
    if isinstance(value, Mapping):
        return {key: _plain(item) for key, item in value.items()}
    if isinstance(value, (list, tuple)):
        return [_plain(item) for item in value]
    return value


class _Offered(ToolRegistry):
    """A request's registry under tool search. It holds every tool, so policy can still remove any, but offers only
    the `shown` definitions. A call reaches a held tool that is shown, or that a search in this conversation found
    and whose definition is still what the search returned (`found` maps a name to that, or to None when unknown,
    which a search must then return again). While call_tool is offered, a call to it resolves to the call to the
    tool it names, with the same id. Execution goes through the source registry, so its execute() override and
    result limit hold. `extra` holds controls the source no longer has, as find_tools after a policy removed it;
    they run on their own, with the same checks."""

    def __init__(self, source: ToolRegistry, shown: Iterable[str], found: Mapping[str, dict | None],
                 extra: Iterable[Tool] = ()):
        extra = [tool for tool in extra if tool.name not in {t.name for t in source}]
        super().__init__([*source, *extra], max_result_bytes=source.max_result_bytes)
        self._source, self._shown, self._extra = source, frozenset(shown), extra
        self._found = {name: None if found[name] is None else _plain(found[name]) for name in found}

    def definitions(self) -> list[dict]:
        return [tool.definition() for tool in self if tool.name in self._shown]

    def only(self, names):
        names = list(names)
        unknown = [name for name in names if name not in self._tools]
        if unknown:  # as ToolRegistry.only(): a misspelt name would quietly offer one tool fewer
            raise ValueError(f"unknown tools: {', '.join(unknown)}")
        names, kept = set(names), self.kept()  # in the source's order, so every request lists the tools alike
        return _Offered(self._source.only([t.name for t in self._source if t.name in names or t.name in kept]),
                        self._shown, self._found, self._extra)

    def kept(self):
        return SEARCH & self._tools.keys()

    def with_tools(self, tools):
        tools = list(tools)
        return _Offered(self._source.with_tools(tools), self._shown | {t.name for t in tools}, self._found,
                        self._extra)

    def holding(self, tools):
        return self._source.holding(tools)  # not wrapped: the catalog decides again which of them it offers

    def _reaches(self, name: str) -> bool:
        if name not in self._tools:
            return False
        if name in self._shown:
            return True
        return self._found.get(name) == _as_found(self._tools[name])

    def resolve(self, call: dict) -> dict:
        try:
            if call["function"]["name"] != "call_tool" or not self._reaches("call_tool"):
                return call  # a policy that removed call_tool leaves the control's refusal, or unknown tool
            arguments = json.loads(call["function"]["arguments"])
            name, inner = arguments["name"], arguments.get("arguments", {})
            if isinstance(inner, str):  # some models send the arguments as JSON text
                inner = json.loads(inner)
        except (KeyError, TypeError, ValueError, RecursionError):  # RecursionError: nested too deep to decode
            return call
        if not isinstance(name, str) or name in CONTROLS or not isinstance(inner, dict) or not self._reaches(name):
            return call
        return {"id": call["id"], "type": "function", "function": {"name": name, "arguments": json.dumps(inner)}}

    def execute(self, call, approve=None, cancel=None, *, check=None, context=None, observe=None):
        try:
            name = call["function"]["name"]
        except (KeyError, TypeError):
            name = None
        if isinstance(name, str) and name in self._tools and not self._reaches(name):
            return ToolRegistry().execute(call, observe=observe)  # held but neither offered nor found: unknown
        runs = self._source
        if any(name == tool.name for tool in self._extra):
            runs = ToolRegistry(self._extra, max_result_bytes=self.max_result_bytes)
        token = _held.set(frozenset(self._tools))
        try:
            return runs.execute(call, approve, cancel, check=check, context=context, observe=observe)
        finally:
            _held.reset(token)


class _Discover(Hook):
    def __init__(self, catalog: Catalog):
        self.catalog = catalog

    def before_request(self, request: Request) -> Request:
        calls, found = {}, {}
        for message in request.messages:
            for call in message.get("tool_calls") or []:  # some providers send null with a final answer
                calls[call["id"]] = call["function"]["name"]
            if message["role"] == "tool" and calls.get(message.get("tool_call_id")) == "find_tools":
                try:
                    receipt = json.loads(message["content"])
                    names, matches = receipt.get("activated", []), receipt.get("matches", [])
                    if isinstance(names, list) and all(isinstance(n, str) for n in names):
                        definitions = {m.get("name"): m for m in matches if isinstance(m, dict)}
                        found.update({name: definitions.get(name) for name in names})
                except (ValueError, TypeError, AttributeError):
                    pass
        if "call_tool" in {t.name for t in request.tools}:
            raise ValueError("call_tool is reserved for tool search")
        if not self.catalog.searching(request.context):  # every tool policy leaves is offered, as without a search
            listing = self.catalog.listing(False)
            system = request.system + ("\n\n" + listing if listing else "")
            return replace(request, tools=request.tools.only(t.name for t in request.tools if t.name not in SEARCH),
                           system=system.strip())
        hidden = {t.name for t in self.catalog.candidates} - self.catalog.always
        # Both controls are in every request, also when a policy hook before this one removed find_tools.
        tools = request.tools.with_tools([_call_control()])
        extra = [self.catalog.search_tool()]  # used only where the request no longer holds find_tools
        tools = _Offered(tools, {*(t.name for t in tools), "find_tools"} - hidden, found, extra)
        listing = self.catalog.listing()
        system = request.system + ("\n\n" + listing if listing else "")
        return replace(request, tools=tools, system=system.strip())
