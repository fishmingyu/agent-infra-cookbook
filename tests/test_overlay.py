"""Workspace layers: the file tools change copies in an upper layer, and the workspace changes only on a commit."""

import json
import os
import threading

import pytest

from agent.ext.workspace import overlay as overlay_module
from agent.ext.workspace.overlay import Overlay
from agent.tools.files import file_tools
from agent.tools.registry import ToolRegistry
from agent.tools.shell.command import AVAILABLE, run
from agent.tools.shell.sandbox import Policy, Sandbox

REPORT = "member,category,amount\nAda,travel,310\nBo,meals,275\nKim,software,420\ntotal,,695\n"


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "workspace"
    root.mkdir()
    (root / "july_report.csv").write_text(REPORT)
    (root / "notes.md").write_text("Ask Kim about the license.\n")
    return root


def tools(workspace, layer, **options):
    registry = ToolRegistry(file_tools(workspace, layer=layer, **options))

    def call(name, **arguments):
        return registry.execute({"id": "c", "function": {"name": name, "arguments": json.dumps(arguments)}})["content"]
    return call


def test_an_edit_lands_in_the_upper_layer_and_the_tools_read_it_back(workspace, tmp_path):
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer)
    call("edit_file", path="july_report.csv", old_text="total,,695", new_text="total,,1005")
    call("write_file", path="drafts/summary.md", content="July: 1005\n")
    # The tools see the merged view; the workspace is as it was.
    assert "5\ttotal,,1005" in call("read_file", path="july_report.csv")
    # A search reads the workspace's files through the layer, then the files only the layer holds.
    assert call("search_files", pattern="1005") == "july_report.csv:5: total,,1005\ndrafts/summary.md:1: July: 1005"
    assert call("search_files", pattern="July", path="drafts") == "drafts/summary.md:1: July: 1005"
    assert (workspace / "july_report.csv").read_text() == REPORT
    assert not (workspace / "drafts").exists()
    assert (tmp_path / "layer" / "upper" / "july_report.csv").read_text() == REPORT.replace("695", "1005")
    assert layer.diff() == [{"path": "drafts/summary.md", "change": "added"},
                            {"path": "july_report.csv", "change": "modified"}]


def test_a_commit_writes_the_layer_down_and_empties_it(workspace, tmp_path):
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer)
    call("edit_file", path="july_report.csv", old_text="total,,695", new_text="total,,1005")
    call("write_file", path="drafts/summary.md", content="July: 1005\n")
    assert layer.commit() == ["drafts/summary.md", "july_report.csv"]
    assert (workspace / "july_report.csv").read_text().endswith("total,,1005\n")
    assert (workspace / "drafts" / "summary.md").read_text() == "July: 1005\n"
    assert layer.diff() == [] and list(layer.upper.iterdir()) == []


def test_a_discard_drops_the_layer_and_leaves_the_workspace_as_it_was(workspace, tmp_path):
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer)
    call("edit_file", path="july_report.csv", old_text="Ada,travel,310\n", new_text="")
    assert layer.discard() == ["july_report.csv"]
    assert (workspace / "july_report.csv").read_text() == REPORT
    assert "Ada,travel,310" in call("read_file", path="july_report.csv")
    assert layer.diff() == []


def test_a_delete_is_a_whiteout_until_the_commit_removes_the_file(workspace, tmp_path):
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer)
    layer.delete("notes.md")
    assert "is not a file in the workspace" in call("read_file", path="notes.md")
    assert "notes.md" not in call("search_files", pattern=".")
    assert "does not exist" in call("edit_file", path="notes.md", old_text="Ask", new_text="Tell")
    assert (workspace / "notes.md").exists()
    assert layer.diff() == [{"path": "notes.md", "change": "deleted"}]
    with pytest.raises(FileNotFoundError):
        layer.delete("notes.md")
    assert layer.commit() == ["notes.md"]
    assert not (workspace / "notes.md").exists()


def test_a_write_after_a_delete_brings_the_file_back_and_a_new_file_deleted_leaves_nothing(workspace, tmp_path):
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer)
    layer.delete("notes.md")
    call("write_file", path="notes.md", content="Kim agreed.\n")
    assert layer.diff() == [{"path": "notes.md", "change": "modified"}]
    call("write_file", path="scratch.txt", content="tmp\n")
    layer.delete("scratch.txt")
    assert layer.diff() == [{"path": "notes.md", "change": "modified"}]
    with pytest.raises(FileNotFoundError):
        layer.delete("missing.txt")


def test_a_copy_that_holds_the_workspace_s_own_bytes_is_no_change(workspace, tmp_path):
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer)
    call("edit_file", path="notes.md", old_text="Ask", new_text="Tell")
    call("edit_file", path="notes.md", old_text="Tell", new_text="Ask")
    assert layer.diff() == []


def test_the_layer_outlives_the_process_that_wrote_it(workspace, tmp_path):
    call = tools(workspace, Overlay(workspace, tmp_path / "layer"))
    call("edit_file", path="july_report.csv", old_text="total,,695", new_text="total,,1005")
    overlay_module._stores.clear()  # as a new process finds it: only what is on disk
    again = Overlay(workspace, tmp_path / "layer")
    assert again.diff() == [{"path": "july_report.csv", "change": "modified"}]
    assert "total,,1005" in tools(workspace, again)("read_file", path="july_report.csv")


def test_two_overlays_on_one_store_share_the_layer(workspace, tmp_path):
    first, second = Overlay(workspace, tmp_path / "layer"), Overlay(workspace, tmp_path / "layer")
    tools(workspace, first)("write_file", path="x.txt", content="x\n")
    tools(workspace, second)("write_file", path="y.txt", content="y\n")
    assert [entry["path"] for entry in first.diff()] == ["x.txt", "y.txt"]


def test_a_write_that_fails_leaves_the_layer_as_it_was_and_a_deleted_file_deleted(workspace, tmp_path, monkeypatch):
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer)
    layer.delete("notes.md")

    def full_disk(file, data):
        raise OSError("No space left on device")
    monkeypatch.setattr(overlay_module, "replace_file", full_disk)
    assert "No space left" in call("write_file", path="notes.md", content="Kim agreed.\n")
    assert layer.diff() == [{"path": "notes.md", "change": "deleted"}]
    assert "is not a file in the workspace" in call("read_file", path="notes.md")


def test_a_search_reads_a_linked_file_through_the_layer_as_a_read_does(workspace, tmp_path):
    (workspace / "alias.csv").symlink_to("july_report.csv")
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer)
    call("edit_file", path="july_report.csv", old_text="total,,695", new_text="total,,1005")
    assert call("search_files", pattern="total") == "alias.csv:5: total,,1005\njuly_report.csv:5: total,,1005"
    layer.delete("july_report.csv")
    assert "No line matches" in call("search_files", pattern="total")


def test_a_search_started_inside_a_skipped_directory_finds_the_layer_s_files_there(workspace, tmp_path):
    (workspace / "node_modules" / "pkg").mkdir(parents=True)
    (workspace / "node_modules" / "pkg" / "index.js").write_text("total\n")
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer)
    call("write_file", path="node_modules/pkg/new.js", content="total\n")
    assert call("search_files", pattern="total", path="node_modules/pkg") == (
        "node_modules/pkg/index.js:1: total\nnode_modules/pkg/new.js:1: total")
    assert call("search_files", pattern="total", path="node_modules/pkg/new.js") == "node_modules/pkg/new.js:1: total"
    assert "node_modules" not in call("search_files", pattern="total")


def test_a_delete_resolves_links_as_the_tools_do(workspace, tmp_path):
    (workspace / "sub").mkdir()
    (workspace / "sub" / "f.txt").write_text("f\n")
    (workspace / "linkdir").symlink_to("sub")
    layer = Overlay(workspace, tmp_path / "layer")
    layer.delete("linkdir/f.txt")
    assert "is not a file in the workspace" in tools(workspace, layer)("read_file", path="sub/f.txt")
    assert layer.commit() == ["sub/f.txt"]
    assert not (workspace / "sub" / "f.txt").exists()


@pytest.mark.skipif(not AVAILABLE, reason="run_command needs /bin/sh")
def test_a_command_writes_the_workspace_itself_where_the_layer_does_not_reach(workspace, tmp_path):
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer)
    call("edit_file", path="july_report.csv", old_text="total,,695", new_text="total,,1005")
    policy = Policy(workspace.resolve(), writable=True)
    # The command reads the workspace, not the layer, and its write is in no diff and no discard.
    assert run("tail -n 1 july_report.csv", Sandbox(), policy)["stdout"] == "total,,695\n"
    run("echo 'Kim agreed.' > notes.md", Sandbox(), policy)
    assert layer.diff() == [{"path": "july_report.csv", "change": "modified"}]
    layer.discard()
    assert (workspace / "notes.md").read_text() == "Kim agreed.\n"


def test_a_commit_refuses_a_file_the_workspace_changed_under_the_layer_and_writes_nothing(workspace, tmp_path):
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer)
    call("edit_file", path="july_report.csv", old_text="total,,695", new_text="total,,1005")
    call("edit_file", path="notes.md", old_text="Ask", new_text="Tell")
    (workspace / "notes.md").write_text("Kim edited this herself.\n")
    with pytest.raises(ValueError, match="notes.md changed in the workspace"):
        layer.commit()
    assert (workspace / "july_report.csv").read_text() == REPORT
    assert len(layer.diff()) == 2


def test_a_commit_never_writes_through_a_link_planted_after_the_edit(workspace, tmp_path):
    outside = tmp_path / "outside"
    outside.mkdir()
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer)
    call("write_file", path="drafts/summary.md", content="July\n")
    (workspace / "drafts").symlink_to(outside)
    with pytest.raises(ValueError, match="leads through a link"):
        layer.commit()
    assert list(outside.iterdir()) == []


def test_a_commit_refuses_to_delete_what_is_no_longer_a_file_and_writes_nothing(workspace, tmp_path):
    layer = Overlay(workspace, tmp_path / "layer")
    tools(workspace, layer)("edit_file", path="july_report.csv", old_text="total,,695", new_text="total,,1005")
    layer.delete("notes.md")
    (workspace / "notes.md").unlink()
    (workspace / "notes.md").mkdir()  # a command put a directory where the deleted file was
    with pytest.raises(ValueError, match="not a regular file"):
        layer.commit()
    assert (workspace / "july_report.csv").read_text() == REPORT and (workspace / "notes.md").is_dir()


def test_a_commit_refuses_to_delete_a_protected_file_whose_digest_matches(workspace, tmp_path):
    (workspace / ".bashrc").write_text("export X=1\n")
    store = tmp_path / "layer"
    (store / "upper").mkdir(parents=True)
    digest = overlay_module._digest(workspace / ".bashrc")
    (store / "layer.json").write_text(json.dumps({"base": {".bashrc": digest}, "deleted": [".bashrc"]}))
    with pytest.raises(PermissionError, match="protected"):
        Overlay(workspace, store).commit()
    assert (workspace / ".bashrc").exists()


@pytest.mark.skipif(not hasattr(os, "geteuid") or os.geteuid() == 0, reason="root may write a read-only file")
def test_a_commit_refuses_a_file_made_read_only_since_and_writes_nothing(workspace, tmp_path):
    layer = Overlay(workspace, tmp_path / "layer")
    tools(workspace, layer)("edit_file", path="notes.md", old_text="Ask", new_text="Tell")
    (workspace / "notes.md").chmod(0o444)
    with pytest.raises(PermissionError, match="read-only"):
        layer.commit()
    assert (workspace / "notes.md").read_text() == "Ask Kim about the license.\n"


def test_a_manifest_naming_a_protected_or_outside_path_refuses_the_commit(workspace, tmp_path):
    (workspace / ".git").mkdir()
    (workspace / ".git" / "config").write_text("[core]\n")
    store = tmp_path / "layer"
    for name in (".git/config", "../outside.txt"):
        (store / "upper").mkdir(parents=True, exist_ok=True)
        (store / "layer.json").write_text(json.dumps({"base": {name: None}, "deleted": [name]}))
        with pytest.raises((PermissionError, ValueError)):
            Overlay(workspace, store).commit()
    assert (workspace / ".git" / "config").exists()


def test_a_commit_stopped_part_way_ends_the_same_when_run_again(workspace, tmp_path, monkeypatch):
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer)
    call("edit_file", path="july_report.csv", old_text="total,,695", new_text="total,,1005")
    call("edit_file", path="notes.md", old_text="Ask", new_text="Tell")
    real, written = overlay_module.replace_file, []

    def crash_on_the_second(file, data):
        if written:
            raise OSError("disk full")
        written.append(file)
        real(file, data)
    monkeypatch.setattr(overlay_module, "replace_file", crash_on_the_second)
    with pytest.raises(OSError):
        layer.commit()
    monkeypatch.setattr(overlay_module, "replace_file", real)
    # The report already holds its copy, so it is no longer a change and passes the check.
    assert layer.commit() == ["notes.md"]
    assert (workspace / "july_report.csv").read_text().endswith("total,,1005\n")
    assert (workspace / "notes.md").read_text() == "Tell Kim about the license.\n"


def test_the_store_must_be_outside_the_workspace(workspace):
    with pytest.raises(ValueError, match="outside the workspace"):
        Overlay(workspace, workspace / ".layer")


def test_hidden_paths_stay_hidden_through_the_layer(workspace, tmp_path):
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer, hidden=[(workspace / "private").resolve()])
    assert "hidden" in call("write_file", path="private/keys.txt", content="k\n")
    assert layer.diff() == []


def test_threads_writing_at_once_lose_no_file(workspace, tmp_path):
    layer = Overlay(workspace, tmp_path / "layer")
    call = tools(workspace, layer)
    threads = [threading.Thread(target=call, args=("write_file",), kwargs={"path": f"f{i}.txt", "content": f"{i}\n"})
               for i in range(8)]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert [entry["path"] for entry in Overlay(workspace, tmp_path / "layer").diff()] == [f"f{i}.txt" for i in range(8)]
