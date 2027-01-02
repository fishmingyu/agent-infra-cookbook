"""Refuse a commit or pull request that credits a coding agent; a PreToolUse hook for Claude Code and Codex.

Both send the pending shell call as JSON on stdin, with the command in
`tool_input.command`. Exit code 2 refuses the call, and stderr tells the agent
why. Anything this script cannot read is let through: it guards a convention,
not a security boundary.
"""

from __future__ import annotations  # started by the machine's own python3, which can be older than uv's

import json
import re
import sys

WRITES = re.compile(r"\bgit\b[^|;&]*\bcommit\b|\bgh\s+pr\s+(create|edit)\b")
AGENTS = r"(claude|codex|chatgpt|gpt-?\d|openai|anthropic|copilot|gemini|cursor)"
ATTRIBUTION = re.compile(rf"co-authored-by:[^\n]*{AGENTS}|generated (with|by)\s*\[?\s*{AGENTS}", re.IGNORECASE)


def refusal(call: dict) -> str | None:
    """Why `call` must not run, or None when it may."""
    command = (call.get("tool_input") or {}).get("command")
    if isinstance(command, list):  # an argv, as some shells report it
        command = " ".join(map(str, command))
    if not isinstance(command, str) or not WRITES.search(command):
        return None
    found = ATTRIBUTION.search(command)
    if found is None:
        return None
    return (f"This repository records no agent attribution (found {found.group(0)!r}). "
            "Remove the Co-Authored-By trailer or the 'Generated with' line and run it again; see AGENTS.md.")


def main() -> int:
    try:
        call = json.load(sys.stdin)
    except ValueError:
        return 0
    reason = refusal(call) if isinstance(call, dict) else None
    if reason is None:
        return 0
    print(reason, file=sys.stderr)
    return 2


if __name__ == "__main__":
    sys.exit(main())
