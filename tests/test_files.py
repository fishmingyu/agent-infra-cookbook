"""The workspace file tools, called as the model calls them: through a registry, with JSON arguments."""

import json
import os

import pytest

from agent.tools import files
from agent.tools.files import file_tools
from agent.tools.registry import ToolRegistry


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "workspace"
    root.mkdir()
    return root


def call(registry, name, **arguments):
    """The tool message's content, decoded when it is a JSON error."""
    call = {"id": "call", "function": {"name": name, "arguments": json.dumps(arguments)}}
    content = registry.execute(call)["content"]
    return json.loads(content)["error"] if content.startswith('{"error"') else content


def tools(workspace, **options):
    return ToolRegistry(file_tools(workspace, **options))


def test_a_read_returns_numbered_lines_from_an_offset_and_says_where_the_file_goes_on(workspace):
    (workspace / "notes.txt").write_text("".join(f"line {n}\n" for n in range(1, 11)))
    assert call(tools(workspace), "read_file", path="notes.txt", offset=3, limit=2) == (
        "3\tline 3\n4\tline 4\n[the file goes on: read from offset=5]")
    assert call(tools(workspace), "read_file", path="notes.txt", offset=9) == "9\tline 9\n10\tline 10"
    assert call(tools(workspace), "read_file", path="notes.txt", offset=11) == (
        "notes.txt has 10 lines; offset 11 is past the end.")


def test_a_read_cuts_long_lines_and_stops_at_its_character_limit(workspace, monkeypatch):
    (workspace / "wide.txt").write_text("x" * (files.MAX_LINE + 5) + "\nshort\n")
    first = call(tools(workspace), "read_file", path="wide.txt", limit=1)
    assert first.startswith("1\t" + "x" * files.MAX_LINE + " [... 5 characters cut]")
    monkeypatch.setattr(files, "MAX_READ", 30)
    (workspace / "many.txt").write_text("".join(f"row {n}\n" for n in range(1, 50)))
    assert call(tools(workspace), "read_file", path="many.txt") == (
        "1\trow 1\n2\trow 2\n3\trow 3\n[the file goes on: read from offset=4]")  # 8 characters a line


def test_a_read_refuses_bad_ranges_missing_files_and_binary_data(workspace):
    (workspace / "image.bin").write_bytes(b"\xff\xfe\x00")
    registry = tools(workspace)
    assert call(registry, "read_file", path="notes.txt")["type"] == "FileNotFoundError"
    assert call(registry, "read_file", path="image.bin")["message"] == "image.bin is not UTF-8 text"
    assert call(registry, "read_file", path="image.bin", offset=0)["type"] == "ValueError"
    assert call(registry, "read_file", path="image.bin", limit=files.MAX_LIMIT + 1)["type"] == "ValueError"


def test_a_path_that_leaves_the_workspace_is_refused_for_every_tool(workspace, tmp_path):
    (tmp_path / "secret.txt").write_text("key\n")
    (workspace / "link.txt").symlink_to(tmp_path / "secret.txt")
    registry = tools(workspace)
    for path in ("../secret.txt", str(tmp_path / "secret.txt"), "link.txt"):
        assert call(registry, "read_file", path=path)["type"] == "PermissionError"
        assert call(registry, "edit_file", path=path, old_text="key", new_text="k")["type"] == "PermissionError"
        assert call(registry, "write_file", path=path, content="")["type"] == "PermissionError"
        assert call(registry, "search_files", pattern="key", path=path)["type"] == "PermissionError"
    assert (tmp_path / "secret.txt").read_text() == "key\n"


def test_a_search_follows_no_link_out_of_the_workspace(workspace, tmp_path):
    (tmp_path / "outside").mkdir()
    (tmp_path / "outside" / "secret.txt").write_text("key\n")
    (workspace / "inside.txt").write_text("key\n")
    (workspace / "out.txt").symlink_to(tmp_path / "outside" / "secret.txt")
    os.symlink(tmp_path / "outside", workspace / "outdir")
    assert call(tools(workspace), "search_files", pattern="key") == "inside.txt:1: key"


def test_writes_refuse_the_paths_a_sandboxed_command_may_not_write(workspace):
    registry = tools(workspace)
    for path in (".git/hooks/pre-commit", ".bashrc", ".claude/agents/reviewer.md"):
        refusal = call(registry, "write_file", path=path, content="echo hi\n")
        assert refusal["type"] == "PermissionError" and "protected" in refusal["message"]
    assert not (workspace / ".git").exists()


def test_a_search_returns_matching_lines_in_name_order_and_bounds_them(workspace, monkeypatch):
    (workspace / "b.py").write_text("def total():\n    pass\n")
    (workspace / "a.py").write_text("x = 1\ndef total_of(rows):\n")
    (workspace / "notes.md").write_text("def total in prose\n")
    (workspace / "__pycache__").mkdir()
    (workspace / "__pycache__" / "c.py").write_text("def total():\n")
    registry = tools(workspace)
    assert call(registry, "search_files", pattern=r"def total", include="*.py") == (
        "a.py:2: def total_of(rows):\nb.py:1: def total():")
    assert call(registry, "search_files", pattern="nowhere") == (
        "No line matches 'nowhere' in the 3 files searched under ..")
    monkeypatch.setattr(files, "MAX_MATCHES", 2)
    assert call(registry, "search_files", pattern="total").splitlines() == [
        "a.py:2: def total_of(rows):", "b.py:1: def total():",
        "[2 lines shown and there are more: narrow the pattern, path or include]"]
    assert call(registry, "search_files", pattern="(")["type"] == "ValueError"


def test_an_edit_replaces_the_one_occurrence_and_keeps_the_rest_of_the_file(workspace):
    (workspace / "export.py").write_bytes(b"def total(rows):\r\n    return sum(rows[1:])\r\n")
    assert call(tools(workspace), "edit_file", path="export.py", old_text="def total(rows):\n    return sum(rows[1:])",
                new_text="def total(rows):\n    return sum(rows)") == (
        "Edited export.py: from line 1, 2 lines replaced by 2 lines.")
    assert (workspace / "export.py").read_bytes() == b"def total(rows):\r\n    return sum(rows)\r\n"


def test_an_edit_that_matches_nowhere_or_more_than_once_changes_nothing(workspace):
    (workspace / "export.py").write_text("rows = rows[1:]\nlast = rows[1:]\n")
    registry = tools(workspace)
    twice = call(registry, "edit_file", path="export.py", old_text="rows[1:]", new_text="rows")
    assert twice == {"type": "ValueError",
                     "message": "old_text occurs 2 times in export.py; add lines around it so it occurs once"}
    nowhere = call(registry, "edit_file", path="export.py", old_text="rows[2:]", new_text="rows")
    assert nowhere["message"].startswith("old_text occurs nowhere in export.py")
    assert call(registry, "edit_file", path="export.py", old_text="", new_text="x")["type"] == "ValueError"
    assert (workspace / "export.py").read_text() == "rows = rows[1:]\nlast = rows[1:]\n"


def test_before_write_sees_each_file_first_and_a_failure_there_leaves_it_unwritten(workspace):
    (workspace / "export.py").write_text("old\n")
    seen = []
    registry = tools(workspace, before_write=lambda file: seen.append((file, file.exists() and file.read_text())))
    assert call(registry, "edit_file", path="export.py", old_text="old", new_text="new") == (
        "Edited export.py: from line 1, 1 line replaced by 1 line.")
    assert call(registry, "write_file", path="docs/notes.md", content="a\nb\n") == "Created docs/notes.md: 2 lines."
    assert seen == [(workspace.resolve() / "export.py", "old\n"), (workspace.resolve() / "docs" / "notes.md", False)]

    def refuse(file):
        raise OSError("the checkpoint store is full")

    failed = call(tools(workspace, before_write=refuse), "write_file", path="export.py", content="other\n")
    assert failed == {"type": "OSError", "message": "the checkpoint store is full"}
    assert (workspace / "export.py").read_text() == "new\n"


def test_a_read_only_workspace_offers_no_write_tools(workspace):
    assert [tool.name for tool in file_tools(workspace, writable=False)] == ["read_file", "search_files"]
    assert [tool.name for tool in file_tools(workspace)] == ["read_file", "search_files", "edit_file", "write_file"]
