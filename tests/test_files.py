"""The workspace file tools, called as the model calls them: through a registry, with JSON arguments."""

import json
import os
import stat
import threading
import time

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
    # macOS and Windows file systems ignore case, so .GIT/config would be .git/config there
    for path in (".git/hooks/pre-commit", ".bashrc", ".claude/agents/reviewer.md", ".agent-output/1.stdout",
                 ".GIT/config", ".Git/hooks/pre-commit", ".BashRC", ".Claude/agents/r.md", ".git/../.GIT/config"):
        refusal = call(registry, "write_file", path=path, content="echo hi\n")
        assert refusal["type"] == "PermissionError" and "protected" in refusal["message"], path
    assert sorted(entry.name for entry in workspace.iterdir()) == []


def test_a_protected_link_in_the_workspace_protects_what_it_leads_to(workspace):
    # A sandbox mounts each PROTECTED path read-only, and the mount covers what a link there leads to.
    (workspace / ".agents" / "agents").mkdir(parents=True)
    (workspace / ".claude").mkdir()
    (workspace / ".claude" / "agents").symlink_to("../.agents/agents")
    (workspace / "repo-git" / "hooks").mkdir(parents=True)
    (workspace / ".git").symlink_to("repo-git")
    registry = tools(workspace)
    for path in (".claude/agents/reviewer.md", ".agents/agents/reviewer.md", ".git/hooks/pre-commit",
                 "repo-git/hooks/pre-commit", "REPO-GIT/config"):
        refusal = call(registry, "write_file", path=path, content="#!/bin/sh\n")
        assert refusal["type"] == "PermissionError" and "protected" in refusal["message"], path
    assert [*(workspace / ".agents" / "agents").iterdir(), *(workspace / "repo-git" / "hooks").iterdir()] == []
    assert call(registry, "write_file", path=".agents/notes.md", content="ok\n") == "Created .agents/notes.md: 1 line."


def test_what_is_hidden_from_commands_is_hidden_from_the_tools_too(workspace):
    # A Policy's deny_read hides a file inside the workspace from commands; given as hidden, the tools keep out too.
    (workspace / ".env").write_text("TOKEN=secret\n")
    (workspace / "private").mkdir()
    (workspace / "private" / "notes.txt").write_text("secret plans\n")
    (workspace / "env-link").symlink_to(".env")
    (workspace / "app.py").write_text("# no secret here\n")
    registry = tools(workspace, hidden=(workspace / ".env", str(workspace / "private")))
    for name, arguments in [("read_file", {"path": ".env"}), ("read_file", {"path": "env-link"}),
                            ("read_file", {"path": ".ENV"}), ("read_file", {"path": "private/notes.txt"}),
                            ("search_files", {"pattern": "secret", "path": "private"}),
                            ("edit_file", {"path": ".env", "old_text": "secret", "new_text": "x"}),
                            ("write_file", {"path": "private/new.txt", "content": "x\n"})]:
        refusal = call(registry, name, **arguments)
        assert refusal["type"] == "PermissionError" and "hidden" in refusal["message"], (name, arguments)
    assert call(registry, "search_files", pattern="secret") == "app.py:1: # no secret here"
    assert (workspace / ".env").read_text() == "TOKEN=secret\n" and not (workspace / "private" / "new.txt").exists()
    with pytest.raises(ValueError, match="absolute"):
        file_tools(workspace, hidden=[".env"])


def test_a_search_given_hidden_paths_as_an_iterator_still_hides_them(workspace):
    # The start directory and then every file are checked against hidden, so an iterator is read once, up front.
    (workspace / ".env").write_text("TOKEN=secret\n")
    (workspace / "app.py").write_text("# no secret here\n")
    assert files.search(workspace, "secret", hidden=iter((workspace / ".env",))) == "app.py:1: # no secret here"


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


def finishes(registry, name, **arguments):
    """The call's result, from a thread that must finish within 5 seconds: opening a named pipe waits forever."""
    result = []
    worker = threading.Thread(target=lambda: result.append(call(registry, name, **arguments)), daemon=True)
    worker.start()
    worker.join(5)
    assert result, "it never finished"
    return result[0]


@pytest.mark.skipif(not hasattr(os, "mkfifo"), reason="needs named pipes")
def test_a_named_pipe_is_skipped_by_search_and_refused_by_every_other_tool(workspace):
    (workspace / "a.py").write_text("key\n")
    os.mkfifo(workspace / "pipe")
    registry = tools(workspace)
    assert finishes(registry, "search_files", pattern="key") == "a.py:1: key"
    assert finishes(registry, "search_files", pattern="key", path="pipe").startswith("No line matches")
    assert finishes(registry, "read_file", path="pipe")["type"] == "FileNotFoundError"
    assert finishes(registry, "write_file", path="pipe", content="x") == {"type": "ValueError",
                                                                         "message": "pipe is not a regular file"}


def test_a_write_under_a_file_is_refused_before_before_write_sees_it(workspace):
    (workspace / "README.md").write_text("hi\n")
    seen = []
    refusal = call(tools(workspace, before_write=seen.append), "write_file", path="README.md/notes.txt", content="x")
    assert refusal == {"type": "ValueError", "message": "README.md/notes.txt cannot be created: README.md is a file"}
    assert seen == []


def test_a_write_that_fails_part_way_leaves_the_file_whole_with_its_mode(workspace, monkeypatch):
    (workspace / "run.sh").write_text("echo one\n")
    (workspace / "run.sh").chmod(0o755)

    class Full:  # a disk that fills after a few bytes
        def __init__(self, path, mode):
            self.stream = open(path, mode)
        def __enter__(self):
            return self
        def __exit__(self, *exception):
            self.stream.close()
        def write(self, data):
            self.stream.write(data[:3])
            raise OSError(27, "File too large")

    monkeypatch.setattr(files, "open", Full, raising=False)
    failed = call(tools(workspace), "edit_file", path="run.sh", old_text="one", new_text="two")
    assert failed == {"type": "OSError", "message": "[Errno 27] File too large"}
    assert (workspace / "run.sh").read_text() == "echo one\n"
    assert sorted(entry.name for entry in workspace.iterdir()) == ["run.sh"]  # no temporary file is left
    monkeypatch.undo()
    assert call(tools(workspace), "edit_file", path="run.sh", old_text="one", new_text="two").startswith("Edited")
    assert stat.S_IMODE((workspace / "run.sh").stat().st_mode) == 0o755


def test_a_read_counts_bytes_so_the_registry_never_cuts_it_and_the_offset_it_gives_is_true(workspace):
    (workspace / "zh.md").write_text("".join("行" * 300 + "\n" for _ in range(400)), encoding="utf-8")
    out = call(tools(workspace), "read_file", path="zh.md")
    assert len(out.encode("utf-8")) <= files.MAX_READ + 100 and "bytes omitted" not in out
    numbers = [int(line.split("\t")[0]) for line in out.splitlines()[:-1]]
    assert numbers == list(range(1, len(numbers) + 1))
    assert out.splitlines()[-1] == f"[the file goes on: read from offset={len(numbers) + 1}]"


def test_a_search_counts_bytes_too(workspace, monkeypatch):
    monkeypatch.setattr(files, "MAX_READ", 50)  # 23 bytes a line: two fit
    (workspace / "zh.md").write_text("行行行 key\n" * 5, encoding="utf-8")
    assert call(tools(workspace), "search_files", pattern="key").splitlines() == [
        "zh.md:1: 行行行 key", "zh.md:2: 行行行 key",
        "[2 lines shown and there are more: narrow the pattern, path or include]"]


def test_an_edit_matches_lines_that_end_in_n_in_a_file_that_also_has_crlf(workspace):
    (workspace / "m.py").write_bytes(b"a = 1\r\nb = 2\nc = 3\n")
    registry = tools(workspace)
    assert call(registry, "edit_file", path="m.py", old_text="b = 2\nc = 3", new_text="b = 20\nc = 30") == (
        "Edited m.py: from line 2, 2 lines replaced by 2 lines.")
    assert call(registry, "edit_file", path="m.py", old_text="a = 1\nb = 20", new_text="a = 10\nb = 20") == (
        "Edited m.py: from line 1, 2 lines replaced by 2 lines.")
    assert (workspace / "m.py").read_bytes() == b"a = 10\r\nb = 20\nc = 30\n"


def test_both_forms_of_old_text_are_counted_together_and_neither_spans_mixed_endings(workspace):
    (workspace / "twice.py").write_bytes(b"if x:\r\n    go()\r\nif x:\n    go()\n")  # read_file shows both alike
    (workspace / "span.py").write_bytes(b"a\r\nb\nc\r\n")
    registry = tools(workspace)
    assert call(registry, "edit_file", path="twice.py", old_text="if x:\n    go()", new_text="if y:\n    go()") == {
        "type": "ValueError", "message": "old_text occurs 2 times in twice.py; add lines around it so it occurs once"}
    assert call(registry, "edit_file", path="span.py", old_text="a\nb\nc", new_text="x")["message"].startswith(
        "old_text occurs nowhere in span.py")
    assert (workspace / "twice.py").read_bytes() == b"if x:\r\n    go()\r\nif x:\n    go()\n"


def test_new_text_sent_with_crlf_is_not_given_a_second_cr_and_a_match_after_a_cr_is_counted_once(workspace):
    (workspace / "f.py").write_bytes(b"def f():\r\n    return 1\r\n")
    (workspace / "g.py").write_bytes(b"a = 1\r\nb = 2\r\n")
    registry = tools(workspace)
    assert call(registry, "edit_file", path="f.py", old_text="def f():\n    return 1",
                new_text="def f():\r\n    return 2") == "Edited f.py: from line 1, 2 lines replaced by 2 lines."
    assert (workspace / "f.py").read_bytes() == b"def f():\r\n    return 2\r\n"
    # "\nb = 2" as given matches inside "\r\nb = 2", the form with \r\n: one occurrence, not two
    assert call(registry, "edit_file", path="g.py", old_text="\nb = 2", new_text="\nb = 3") == (
        "Edited g.py: from line 1, 2 lines replaced by 2 lines.")  # the end of line 1, and line 2
    assert (workspace / "g.py").read_bytes() == b"a = 1\r\nb = 3\r\n"


def test_a_match_after_a_cr_still_counts_where_the_crlf_form_does_not_match_there(workspace):
    (workspace / "twice.py").write_bytes(b"x\r\nfoo\nbar\ny\nfoo\nbar\n")
    (workspace / "once.py").write_bytes(b"x\r\nfoo\nbar\n")
    registry = tools(workspace)
    assert call(registry, "edit_file", path="twice.py", old_text="\nfoo\nbar", new_text="\nFOO\nbar")["message"] == (
        "old_text occurs 2 times in twice.py; add lines around it so it occurs once")
    assert (workspace / "twice.py").read_bytes() == b"x\r\nfoo\nbar\ny\nfoo\nbar\n"
    assert call(registry, "edit_file", path="once.py", old_text="\nfoo\nbar", new_text="\nFOO\nbar") == (
        "Edited once.py: from line 1, 3 lines replaced by 3 lines.")
    assert (workspace / "once.py").read_bytes() == b"x\r\nFOO\nbar\n"


def test_two_edits_of_one_file_at_once_take_turns_and_both_land(workspace):
    (workspace / "config.py").write_text("A = 0\nB = 0\n")
    registry = tools(workspace, before_write=lambda file: time.sleep(0.05))  # about what a checkpoint save takes
    results = []
    workers = [threading.Thread(target=lambda old, new: results.append(
        call(registry, "edit_file", path="config.py", old_text=old, new_text=new)), args=pair)
        for pair in (("A = 0", "A = 1"), ("B = 0", "B = 2"))]
    for worker in workers:
        worker.start()
    for worker in workers:
        worker.join()
    assert sorted(results) == ["Edited config.py: from line 1, 1 line replaced by 1 line.",
                               "Edited config.py: from line 2, 1 line replaced by 1 line."]
    assert (workspace / "config.py").read_text() == "A = 1\nB = 2\n"


@pytest.mark.skipif(not hasattr(os, "geteuid") or os.geteuid() == 0, reason="root may write a read-only file")
def test_a_read_only_file_is_neither_edited_nor_replaced(workspace):
    (workspace / "ro.txt").write_text("ro\n")
    (workspace / "ro.txt").chmod(0o444)
    registry = tools(workspace)
    assert call(registry, "edit_file", path="ro.txt", old_text="ro", new_text="rw") == {
        "type": "PermissionError", "message": "ro.txt is read-only"}
    assert call(registry, "write_file", path="ro.txt", content="rw\n")["type"] == "PermissionError"
    assert (workspace / "ro.txt").read_text() == "ro\n"
    assert stat.S_IMODE((workspace / "ro.txt").stat().st_mode) == 0o444
