"""Lesson 18 · sessions: you write JSONFiles.save and JSONFiles.load: a conversation that survives a restart.

JSONSession mixes this in; the file holds the whole history, and a failed write leaves the old file intact.
"""

import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

from agent.session.base import checked_report, invalid_number, validate_history


class JSONFiles:
    """Save a JSONSession's history to a file, and load one back."""

    def save(self, path: str | Path) -> None:
        """Explicitly save full history; failed writes leave the old file intact."""
        path = Path(path)
        report = self.get_context_report()
        report = {"context_report": report} if report is not None else {}
        text = json.dumps({"version": 1, "messages": self._messages, **report},
                          ensure_ascii=False, allow_nan=False, indent=2) + "\n"
        temporary = None
        try:
            with NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent,
                                    prefix=f".{path.name}.", suffix=".tmp", delete=False) as file:
                temporary = Path(file.name)
                file.write(text)
            os.replace(temporary, path)
        finally:
            if temporary is not None:
                temporary.unlink(missing_ok=True)

    @classmethod
    def load(cls, path: str | Path):
        """Restore a validated conversation; configuration stays with the caller."""
        data = json.loads(Path(path).read_text(encoding="utf-8"), parse_constant=invalid_number)
        if not isinstance(data, dict) or type(data.get("version")) is not int or data["version"] != 1:
            raise ValueError("unsupported session format version")
        messages = data.get("messages")
        validate_history(messages)
        session = cls()
        session._messages = messages
        session._context_report = checked_report(data.get("context_report"))
        return session
