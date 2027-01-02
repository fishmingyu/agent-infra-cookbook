"""The configuration for coding agents stays in step: skills, subagents, hooks and MCP servers."""

import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import threading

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


@pytest.fixture
def verify(monkeypatch, tmp_path):
    """The verify script as a module, its lock in a folder of the test's own."""
    spec = importlib.util.spec_from_file_location("verify", VERIFY)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    monkeypatch.setattr(module.tempfile, "gettempdir", lambda: str(tmp_path))
    return module


def test_verify_prints_each_check_as_it_finishes_and_the_failures_at_the_end(verify, monkeypatch, capsys):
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


def test_verify_names_each_link_to_a_file_or_a_heading_that_is_not_there(verify, monkeypatch, tmp_path):
    monkeypatch.setattr(verify, "ROOT", tmp_path)
    assert verify.broken_links() == ["git lists no Markdown files here"]
    (tmp_path / "README.md").write_text("""# The `Agent` class, [twice](loop.md)
[a file](loop.md) [a heading](loop.md#runtime-hooks-1) [one here](#the-agent-class-twice) [a site](https://a.org/b#c)
<img src="home.webp"> [an id](loop.md#end)
`[code](gone.md)`
```
[code](gone.md)
```
""")
    (tmp_path / "loop.md").write_text('## Runtime hooks\n## Runtime hooks\n<a id="end"></a>\n')
    (tmp_path / "home.webp").touch()
    for command in (["init", "-q"], ["add", "."]):
        subprocess.run(["git", *command], cwd=tmp_path, check=True)
    assert verify.broken_links() == []
    (tmp_path / "loop.md").write_text("## Hooks\n")
    (tmp_path / "home.webp").unlink()
    assert verify.broken_links() == [
        "README.md: loop.md#runtime-hooks-1", "README.md: home.webp", "README.md: loop.md#end"]


def test_verify_changed_runs_only_the_tests_and_examples_the_change_concerns(verify, monkeypatch, tmp_path):
    for name, text in {
        "agent/runtime.py": "class Agent: ...", "agent/ext/handoffs.py": "class Handoffs: ...\ndef main(): ...",
        "tests/test_runtime.py": "", "tests/test_handoffs.py": "", "tests/test_teams.py": "team = Handoffs()",
        "tests/test_web.py": "main()", "tests/book_cases.test.mjs": 'read("docs/cases.md"); new Handoffs()',
        "tests/book_layers.test.mjs": "python -m examples.59_layers", "examples/59_layers.py": "", "docs/cases.md": "",
        **{f"tests/test_common_{n}.py": "Agent()" for n in range(verify.COMMON + 1)},
    }.items():
        (tmp_path / name).parent.mkdir(parents=True, exist_ok=True)
        (tmp_path / name).write_text(text, encoding="utf-8")
    monkeypatch.setattr(verify, "ROOT", tmp_path)
    # A module's own test file and those that use what it defines; of a name most tests use, only the module's own.
    assert verify.tests_of(["agent/ext/handoffs.py"]) == ["tests/test_handoffs.py", "tests/test_teams.py"]
    assert verify.tests_of(["agent/runtime.py"]) == ["tests/test_runtime.py"]
    # A document or an example: the tests that name it. A test file: itself. A file no test names: none.
    assert verify.tests_of(["docs/cases.md", "examples/59_layers.py"]) == [
        "tests/book_cases.test.mjs", "tests/book_layers.test.mjs"]
    assert verify.tests_of(["tests/test_web.py", "LICENSE"]) == ["tests/test_web.py"]
    # Tests name files of their own AGENTS.md too, so the real one has its tests by name.
    assert verify.tests_of(["AGENTS.md", ".agents/skills/verify/SKILL.md"]) == ["tests/test_agent_config.py"]
    ran = []
    monkeypatch.setattr(verify, "run", lambda argv, timeout: (ran.append(argv), (True, ""))[1])
    monkeypatch.setattr(verify, "examples", lambda: [("04_loop", ["four"]), ("59_layers", ["fifty-nine"])])
    monkeypatch.setattr(verify, "broken_links", list)
    monkeypatch.setattr(verify, "changed_files", lambda ref=None: ["agent/runtime.py", "examples/59_layers.py"])
    assert verify.main(["--changed"]) == 0
    assert ran[0][-4:] == ["-q", "tests/test_runtime.py", "--deselect", verify.BOOK_SUITE]
    assert ["fifty-nine"] in ran and ["four"] not in ran
    # The test that runs all of the book's own is left out by its name, so the name has to be right.
    file, name = verify.BOOK_SUITE.split("::")
    assert f"def {name}():" in (ROOT / file).read_text(encoding="utf-8")


def test_verify_takes_what_is_not_committed_or_else_the_last_commit_for_the_change(verify, monkeypatch, tmp_path):
    def git(*args):
        subprocess.run(["git", "-c", "user.name=Ada", "-c", "user.email=ada@example.com", *args],
                       cwd=tmp_path, check=True, capture_output=True)

    monkeypatch.setattr(verify, "ROOT", tmp_path)
    git("init", "-b", "main")
    for name in ("a.py", "b.py"):
        (tmp_path / name).write_text("", encoding="utf-8")
        git("add", name)
        git("commit", "-m", name)
    assert verify.changed_files() == ["b.py"]
    git("switch", "-c", "work")
    (tmp_path / "a.py").write_text("changed = True\n", encoding="utf-8")
    (tmp_path / "new.py").write_text("", encoding="utf-8")
    assert verify.changed_files() == ["a.py", "new.py"]
    git("add", ".")
    git("commit", "-m", "a and new")
    (tmp_path / "b.py").write_text("changed = True\n", encoding="utf-8")
    assert verify.changed_files() == ["b.py"] and verify.changed_files("main") == ["a.py", "b.py", "new.py"]


def test_a_whole_verify_run_waits_for_the_one_before_it(verify, capsys):
    pytest.importorskip("fcntl")
    order = []

    def second():
        with verify.turn():
            order.append("second")

    with verify.turn():
        waiting = threading.Thread(target=second)
        waiting.start()
        waiting.join(0.3)
        assert waiting.is_alive() and order == []
        order.append("first")
    waiting.join(10)
    assert order == ["first", "second"]
    assert capsys.readouterr().out.startswith(f"wait  for the whole run in {ROOT}, which started at ")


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
