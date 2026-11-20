"""Workspace checkpoints: what the file tools change is saved first, and a restore puts it back."""

import json

import pytest

from agent.ext.checkpoints import Checkpoints
from agent.tools.files import file_tools
from agent.tools.registry import ToolRegistry


@pytest.fixture
def workspace(tmp_path):
    root = tmp_path / "workspace"
    root.mkdir()
    (root / "export.py").write_text("v1\n")
    return root


def editor(workspace, checkpoints):
    registry = ToolRegistry(file_tools(workspace, before_write=checkpoints.save))

    def call(name, **arguments):
        return registry.execute({"id": "c", "function": {"name": name, "arguments": json.dumps(arguments)}})["content"]
    return call


def test_a_restore_puts_back_changed_files_and_removes_created_ones(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    assert checkpoints.mark("fix the total") == 1
    call("edit_file", path="export.py", old_text="v1", new_text="v2")
    call("edit_file", path="export.py", old_text="v2", new_text="v3")
    call("write_file", path="tests/test_export.py", content="assert True\n")
    assert checkpoints.history() == [
        {"number": 1, "label": "fix the total", "files": ["export.py", "tests/test_export.py"]}]
    assert checkpoints.restore(1) == ["export.py", "tests/test_export.py"]
    assert (workspace / "export.py").read_text() == "v1\n"
    assert not (workspace / "tests" / "test_export.py").exists()


def test_restoring_an_earlier_checkpoint_undoes_the_later_ones_and_keeps_it_open(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    checkpoints.mark("first")
    call("edit_file", path="export.py", old_text="v1", new_text="v2")
    checkpoints.mark("second")
    call("edit_file", path="export.py", old_text="v2", new_text="v3")
    call("write_file", path="notes.md", content="later\n")
    assert checkpoints.restore(2) == ["export.py", "notes.md"]
    assert (workspace / "export.py").read_text() == "v2\n" and not (workspace / "notes.md").exists()
    checkpoints.mark("third")
    call("edit_file", path="export.py", old_text="v2", new_text="v4")
    assert checkpoints.restore(1) == ["export.py", "notes.md"]  # checkpoint 2 still names notes.md
    assert (workspace / "export.py").read_text() == "v1\n"
    assert [entry["number"] for entry in checkpoints.history()] == [1]
    call("edit_file", path="export.py", old_text="v1", new_text="v5")  # saved again in checkpoint 1, still open
    checkpoints.restore(1)
    assert (workspace / "export.py").read_text() == "v1\n"


def test_checkpoints_outlive_the_process_that_saved_them(workspace, tmp_path):
    before = Checkpoints(workspace, tmp_path / "store")
    editor(workspace, before)("edit_file", path="export.py", old_text="v1", new_text="v2")  # opens checkpoint 1
    after = Checkpoints(workspace, tmp_path / "store")
    assert after.history() == [{"number": 1, "label": "", "files": ["export.py"]}]
    assert after.restore(1) == ["export.py"] and (workspace / "export.py").read_text() == "v1\n"


def test_a_command_s_writes_are_not_saved_and_a_restore_leaves_them(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    checkpoints.mark()
    (workspace / "build.log").write_text("written by a command\n")
    assert checkpoints.restore(1) == [] and (workspace / "build.log").exists()


def test_the_store_must_be_outside_the_workspace_and_numbers_must_exist(workspace, tmp_path):
    with pytest.raises(ValueError, match="outside the workspace"):
        Checkpoints(workspace, workspace / ".checkpoints")
    with pytest.raises(ValueError, match="no checkpoint 3"):
        Checkpoints(workspace, tmp_path / "store").restore(3)


def test_a_manifest_that_names_a_file_outside_the_workspace_is_refused(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    checkpoints.mark()
    (tmp_path / "store" / "1" / "manifest.json").write_text(json.dumps({"label": "", "files": {"../x": None}}))
    (tmp_path / "x").write_text("keep\n")
    with pytest.raises(ValueError, match="outside the workspace"):
        checkpoints.restore(1)
    assert (tmp_path / "x").read_text() == "keep\n"
