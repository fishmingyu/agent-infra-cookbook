"""Lesson 13 · skills: you write Skill.load and read, Catalog.find, read and hook, and DiscoveryHook.before_request:
tools and skills
found on demand, never granting more than the current policy allows.

The rest is provided in skills_base.py.
"""

from dataclasses import replace
import json
from pathlib import Path
import re

from agent.loop.base import Hook, Request
from agent.ext.skills_base import CatalogBase, DiscoveryHookBase, MAX_FILE, SkillBase, skill_header


class Skill(SkillBase):
    """A trusted skill directory: its name and description from SKILL.md, and bounded reads of its files."""

    @classmethod
    def load(cls, directory: str | Path) -> "Skill":
        """Read the metadata of directory/SKILL.md; invalid or oversized (8192 bytes) frontmatter, or a name
        other than the directory's, raises ValueError. The body is not read."""
        directory = Path(directory).resolve()
        path = (directory / "SKILL.md").resolve()
        if path.parent != directory:
            raise ValueError("SKILL.md must stay inside its configured directory")
        return cls(**skill_header(path), directory=directory)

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


class Catalog(CatalogBase):
    """One trusted catalog; requests derive activated tools from successful discovery results."""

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

    def hook(self) -> Hook:
        """The request hook: hides candidates not yet activated and lists the skills in the system prompt. Put it
        after policy hooks, as it only removes tools."""
        return DiscoveryHook(self)


class DiscoveryHook(DiscoveryHookBase):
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
        metadata = "\n".join(f"- {s.name}: {s.description}" for s in self.catalog.skills.values())
        system = request.system
        if metadata:
            system += "\n\nAvailable skills (read_skill loads instructions; permissions remain unchanged):\n" + metadata
        return replace(request, tools=tools, system=system.strip())
