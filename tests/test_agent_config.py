"""The configuration for coding agents stays in step: skills, subagents, hooks and MCP servers."""

import importlib.util
import json
from pathlib import Path
import subprocess
import sys

import pytest

from agent.mcp import McpServers

ROOT = Path(__file__).resolve().parent.parent
HOOK = ROOT / ".agents" / "hooks" / "no_attribution.py"
VERIFY = ROOT / ".agents" / "skills" / "verify" / "scripts" / "verify.py"


def frontmatter(path: Path) -> dict:
    text = path.read_text(encoding="utf-8")
    assert text.startswith("---\n"), path
    head = text[4:text.index("\n---\n", 4)]
    return dict(line.split(": ", 1) for line in head.splitlines() if ": " in line)


def toml(path: Path) -> dict:
    tomllib = pytest.importorskip("tomllib")  # Python 3.11+
    return tomllib.loads(path.read_text(encoding="utf-8"))


def hook(command) -> subprocess.CompletedProcess:
    call = {"hook_event_name": "PreToolUse", "tool_name": "Bash", "tool_input": {"command": command}}
    return subprocess.run([sys.executable, "-I", str(HOOK)], input=json.dumps(call), capture_output=True, text=True)


@pytest.mark.parametrize("command", [
    'git commit -m "[docs] fix a link\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"',
    "git commit -F - <<'EOF'\n[cli] change\n\nCo-authored-by: Codex <noreply@openai.com>\nEOF",
    'gh pr create --title "[docs] Links" --body "Fixes.\n\n🤖 Generated with [Claude Code](https://claude.com/claude-code)"',
    ["bash", "-lc", 'git commit -m "x\n\nCo-Authored-By: GPT-5 <a@b>"'],
])
def test_the_hook_refuses_agent_attribution(command):
    result = hook(command)
    assert result.returncode == 2 and "no agent attribution" in result.stderr


@pytest.mark.parametrize("command", [
    'git commit -m "[docs] fix a link"',
    'git commit -m "[cli] pair work\n\nCo-Authored-By: Ada Lovelace <ada@example.com>"',
    'grep -rn "Co-Authored-By: Claude" .git/COMMIT_EDITMSG',
    "uv run python -m pytest",
])
def test_the_hook_lets_everything_else_through(command):
    assert hook(command).returncode == 0


def test_the_hook_lets_through_what_it_cannot_read():
    assert subprocess.run([sys.executable, "-I", str(HOOK)], input="not json", text=True).returncode == 0


def test_both_tools_run_the_hook():
    codex = json.loads((ROOT / ".codex" / "hooks.json").read_text())
    claude = json.loads((ROOT / ".claude" / "settings.json").read_text())
    for config in (codex, claude):
        commands = [handler["command"] for group in config["hooks"]["PreToolUse"] for handler in group["hooks"]]
        assert any(".agents/hooks/no_attribution.py" in command for command in commands)
    assert claude["attribution"] == {"commit": "", "pr": ""}


def test_every_skill_is_linked_for_claude_code():
    skills = sorted(path.name for path in (ROOT / ".agents" / "skills").iterdir() if path.is_dir())
    assert skills
    for name in skills:
        link = ROOT / ".claude" / "skills" / name
        assert link.is_symlink() and link.resolve() == (ROOT / ".agents" / "skills" / name).resolve()
        meta = frontmatter(link / "SKILL.md")
        assert meta["name"] == name and meta["description"]
    assert sorted(path.name for path in (ROOT / ".claude" / "skills").iterdir()) == skills


def test_verify_prints_each_check_as_it_finishes_and_the_failures_at_the_end(monkeypatch, capsys):
    spec = importlib.util.spec_from_file_location("verify", VERIFY)
    verify = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(verify)
    printed = []  # what was printed since the check before, as each check starts

    def run(argv, timeout):
        printed.append(capsys.readouterr().out)
        return "pytest" not in argv, "1 failed"

    monkeypatch.setattr(verify, "run", run)
    monkeypatch.setattr(verify, "examples", lambda: [("01_chat", None), ("04_agent_loop", ["the example"])])
    monkeypatch.setattr(verify, "broken_links", list)
    assert verify.main([]) == 1
    assert printed == ["run   tests (takes a few minutes)\n",
                       "FAIL  tests\nskip  example 01_chat (needs an API key)\n", "ok    example 04_agent_loop\n"]
    assert capsys.readouterr().out == "ok    cli --help\nok    doc links\n\n---- tests ----\n1 failed\n"


def test_both_tools_define_the_same_subagents():
    claude = {frontmatter(path)["name"] for path in (ROOT / ".claude" / "agents").glob("*.md")}
    codex = {toml(path)["name"] for path in (ROOT / ".codex" / "agents").glob("*.toml")}
    assert claude and claude == codex
    for path in (ROOT / ".codex" / "agents").glob("*.toml"):
        assert {"name", "description", "developer_instructions"} <= set(toml(path))


def test_both_tools_list_the_same_mcp_servers():
    listed = json.loads((ROOT / ".mcp.json").read_text())["mcpServers"]
    codex = toml(ROOT / ".codex" / "config.toml")["mcp_servers"]
    assert {name: (spec["command"], spec.get("args", [])) for name, spec in listed.items()} == {
        name: (spec["command"], spec.get("args", [])) for name, spec in codex.items()}


def test_the_cli_can_start_the_project_mcp_servers(monkeypatch):
    monkeypatch.chdir(ROOT)  # the servers' paths are relative to the repository root
    with McpServers.from_file(ROOT / ".mcp.json") as servers:
        assert servers.tools()
