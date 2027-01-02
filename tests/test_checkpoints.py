"""Workspace checkpoints: what the file tools change is saved first, and a restore puts it back."""

import json
import os
import shutil
import threading
import time
from pathlib import Path

import pytest

from agent.ext.workspace import checkpoints as checkpoints_module
from agent.ext.workspace.checkpoints import Checkpoints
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
    assert checkpoints.restore(1) == ["export.py"]  # checkpoint 2 still names notes.md, which is gone already
    assert (workspace / "export.py").read_text() == "v1\n"
    assert [entry["number"] for entry in checkpoints.history()] == [1]
    call("edit_file", path="export.py", old_text="v1", new_text="v5")  # saved in checkpoint 1, still open
    assert [entry["files"] for entry in checkpoints.history()] == [["export.py"]]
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


def test_a_restore_keeps_what_a_person_changed_after_the_run(workspace, tmp_path):
    (workspace / "notes.md").write_text("n1\n")
    (workspace / "old.py").write_text("o1\n")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    checkpoints.mark("fix the total")
    call("edit_file", path="export.py", old_text="v1", new_text="v2")
    call("edit_file", path="notes.md", old_text="n1", new_text="n2")
    call("edit_file", path="old.py", old_text="o1", new_text="o2")
    call("write_file", path="new.py", content="new\n")
    checkpoints.close()
    assert checkpoints.kept(1) == []  # nobody changed anything yet
    (workspace / "export.py").write_text("v2, and Ada's line\n")
    (workspace / "old.py").unlink()  # removing a file is a change too
    assert checkpoints.kept(1) == ["export.py", "old.py"]
    assert checkpoints.restore(1) == ["new.py", "notes.md"]
    assert (workspace / "export.py").read_text() == "v2, and Ada's line\n" and not (workspace / "old.py").exists()
    assert (workspace / "notes.md").read_text() == "n1\n" and not (workspace / "new.py").exists()

    checkpoints.mark("and the header")  # the next run's first change saves the file with Ada's line in it
    call("edit_file", path="export.py", old_text="v2", new_text="v3")
    checkpoints.close()
    assert checkpoints.restore(2) == ["export.py"]
    assert (workspace / "export.py").read_text() == "v2, and Ada's line\n"
    checkpoints.restore(1)  # nor does checkpoint 1 undo it any more
    assert (workspace / "export.py").read_text() == "v2, and Ada's line\n"


def test_a_restore_goes_back_to_what_a_person_changed_between_two_runs(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    checkpoints.mark("first")
    call("edit_file", path="export.py", old_text="v1", new_text="v2")
    checkpoints.close()
    (workspace / "export.py").write_text("v2, and Ada's line\n")
    checkpoints.mark("second")
    call("edit_file", path="export.py", old_text="v2", new_text="v3")
    checkpoints.close()
    assert checkpoints.kept(2) == [] and checkpoints.kept(1) == ["export.py"]
    assert checkpoints.restore(1) == []  # the second run's change is undone, and Ada's stays
    assert (workspace / "export.py").read_text() == "v2, and Ada's line\n"


@pytest.mark.parametrize("marked", [True, False])
def test_a_change_between_runs_is_kept_when_the_next_run_changes_nothing(workspace, tmp_path, marked):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    checkpoints.mark("fix the total")
    editor(workspace, checkpoints)("edit_file", path="export.py", old_text="v1", new_text="v2")
    checkpoints.close()
    (workspace / "export.py").write_text("v2, and Ada's line\n")
    if marked:
        checkpoints.mark("what does it do?")  # a question: the run only reads
    checkpoints.close()  # with no checkpoint open, this notes nothing new
    assert checkpoints.kept(1) == ["export.py"] and checkpoints.restore(1) == []
    assert (workspace / "export.py").read_text() == "v2, and Ada's line\n"


def test_what_a_later_run_changes_with_a_command_is_not_taken_for_a_person_s(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    checkpoints.mark("first")
    editor(workspace, checkpoints)("edit_file", path="export.py", old_text="v1", new_text="v2")
    checkpoints.close()
    checkpoints.mark("now format it")
    (workspace / "export.py").write_text("V2\n")  # a run_command command: no checkpoint saves its write
    checkpoints.close()
    assert checkpoints.kept(1) == [] and checkpoints.restore(1) == ["export.py"]
    assert (workspace / "export.py").read_text() == "v1\n"


def test_a_person_s_change_since_a_restore_is_kept_too(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    checkpoints.mark("first")
    call("edit_file", path="export.py", old_text="v1", new_text="v2")
    checkpoints.close()
    checkpoints.restore(1)
    (workspace / "export.py").write_text("v1, and Ada's line\n")
    assert checkpoints.kept(1) == ["export.py"] and checkpoints.restore(1) == []
    assert (workspace / "export.py").read_text() == "v1, and Ada's line\n"


@pytest.mark.parametrize("gone", [True, False])
def test_a_person_s_change_between_runs_outlives_a_command_of_the_next_one(workspace, tmp_path, gone):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    checkpoints.mark("first")
    editor(workspace, checkpoints)("edit_file", path="export.py", old_text="v1", new_text="v2")
    checkpoints.close()
    (workspace / "export.py").write_text("v2, and Ada's line\n")
    checkpoints.mark("second")  # saves her change: no tool saves what a command is about to undo
    (workspace / "export.py").unlink() if gone else (workspace / "export.py").write_text("by a command\n")
    checkpoints.close()
    assert checkpoints.kept(1) == ["export.py"] and checkpoints.restore(1) == []
    assert (workspace / "export.py").read_text() == "v2, and Ada's line\n"


def test_a_file_a_restore_left_is_put_back_once_the_person_s_change_is_out_again(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    checkpoints.mark("read it")
    checkpoints.close()
    checkpoints.mark("fix it")
    call("edit_file", path="export.py", old_text="v1", new_text="v2")
    checkpoints.close()
    (workspace / "export.py").write_text("v2, and Ada's line\n")
    assert checkpoints.restore(1) == []  # checkpoint 2, which held the copy, is gone
    (workspace / "export.py").write_text("v2\n")
    assert checkpoints.kept(1) == [] and checkpoints.restore(1) == ["export.py"]
    assert (workspace / "export.py").read_text() == "v1\n"


def test_an_app_that_never_closes_can_repeat_a_restore_whatever_changed_the_files(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    checkpoints.mark("the task, tried twice")
    editor(workspace, checkpoints)("edit_file", path="export.py", old_text="v1", new_text="v2")
    checkpoints.restore(1)
    (workspace / "export.py").write_text("by a command of the second try\n")
    assert checkpoints.restore(1) == ["export.py"] and (workspace / "export.py").read_text() == "v1\n"


def dies_at(monkeypatch, step):
    """Make the process "die" just before its `step`-th change of a file or a directory."""
    done = []

    def dying(call):
        def run(*arguments, **options):
            if len(done) == step:
                raise KeyboardInterrupt("killed")
            done.append(call)
            return call(*arguments, **options)
        return run

    for module, name in ((os, "replace"), (Path, "rename"), (Path, "unlink"), (shutil, "rmtree")):
        monkeypatch.setattr(module, name, dying(getattr(module, name)))


@pytest.mark.parametrize("meanwhile", ["nothing", "another change of hers"])
@pytest.mark.parametrize("step", range(13))
def test_a_restore_stopped_anywhere_ends_the_same_when_run_again(workspace, tmp_path, monkeypatch, step, meanwhile):
    (workspace / "ada.py").write_text("a1\n")
    (workspace / "draft.md").write_text("d1\n")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    for number in (1, 2, 3):
        checkpoints.mark(str(number))
        call("edit_file", path="export.py", old_text=f"v{number}", new_text=f"v{number + 1}")
        call("edit_file", path="ada.py", old_text=f"a{number}", new_text=f"a{number + 1}")
        call("write_file", path="draft.md" if number == 1 else f"new{number}.md", content="by the agent\n")
        checkpoints.close()
        if number == 1:
            (workspace / "draft.md").write_text("Ada's draft\n")
        elif number == 2:
            (workspace / "draft.md").unlink()  # she changed it twice, each time between two runs
    (workspace / "ada.py").write_text("Ada's\n")
    with monkeypatch.context() as patched:
        dies_at(patched, step)
        try:
            checkpoints.restore(1)
        except KeyboardInterrupt:
            pass
    if meanwhile != "nothing":
        (workspace / "export.py").write_text("Ada's too\n")
    assert checkpoints.kept(1) == ["ada.py", "draft.md"] + ["export.py"] * (meanwhile != "nothing")
    checkpoints.restore(1)
    assert {path.name: path.read_text() for path in workspace.iterdir() if not path.name.startswith(".tmp-")} == {
        "ada.py": "Ada's\n", "export.py": "v1\n" if meanwhile == "nothing" else "Ada's too\n"}
    assert [entry["number"] for entry in checkpoints.history()] == [1]
    assert "borrowed" not in manifest(tmp_path / "store")


@pytest.mark.skipif(not hasattr(os, "geteuid") or os.geteuid() == 0, reason="root may search every directory")
def test_a_directory_the_process_may_not_search_stops_no_other_file_s_restore(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    checkpoints.mark("1")
    call("write_file", path="shut/new.py", content="new\n")
    (workspace / "shut").chmod(0)  # a command: chmod 000 shut
    try:
        checkpoints.close()
        checkpoints.mark("2")
        call("edit_file", path="export.py", old_text="v1", new_text="v2")
        checkpoints.close()
        assert checkpoints.restore(2) == ["export.py"]
    finally:
        (workspace / "shut").chmod(0o755)


def test_a_manifest_cut_short_stops_no_later_checkpoint(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    checkpoints.mark("1")
    call("edit_file", path="export.py", old_text="v1", new_text="v2")
    checkpoints.close()
    (tmp_path / "store" / "1" / "manifest.json").write_text("")  # a power loss: nothing calls fsync
    assert checkpoints.mark("2") == 2
    call("edit_file", path="export.py", old_text="v2", new_text="v3")
    checkpoints.close()
    assert checkpoints.restore(2) == ["export.py"] and (workspace / "export.py").read_text() == "v2\n"


def test_a_refused_restore_still_knows_what_a_person_changed(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    checkpoints.mark()
    call("edit_file", path="export.py", old_text="v1", new_text="v2")
    call("write_file", path="x/new.py", content="new\n")
    checkpoints.close()
    (workspace / "export.py").write_text("Ada's\n")
    copy = manifest(tmp_path / "store")
    tampered(tmp_path / "store", lambda files: files.update({"../outside": None}))
    with pytest.raises(ValueError, match="outside the workspace"):
        checkpoints.restore(1)
    (tmp_path / "store" / "1" / "manifest.json").write_text(json.dumps(copy))
    assert checkpoints.kept(1) == ["export.py"] and checkpoints.restore(1) == ["x/new.py"]
    assert (workspace / "export.py").read_text() == "Ada's\n"


def test_a_store_written_without_notes_is_restored_as_before(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    for number in (1, 2):
        checkpoints.mark(str(number))
        call("edit_file", path="export.py", old_text=f"v{number}", new_text=f"v{number + 1}")
        saved = manifest(tmp_path / "store", number)
        del saved["changed"]  # as a store from before there were notes
        (tmp_path / "store" / str(number) / "manifest.json").write_text(json.dumps(saved))
    (workspace / "export.py").write_text("changed since\n")
    assert checkpoints.kept(1) == [] and checkpoints.restore(1) == ["export.py"]
    assert (workspace / "export.py").read_text() == "v1\n"


def test_the_store_must_be_outside_the_workspace_and_numbers_must_exist(workspace, tmp_path):
    with pytest.raises(ValueError, match="outside the workspace"):
        Checkpoints(workspace, workspace / ".checkpoints")
    with pytest.raises(ValueError, match="no checkpoint 3"):
        Checkpoints(workspace, tmp_path / "store").restore(3)
    with pytest.raises(ValueError, match="no checkpoint 3"):
        Checkpoints(workspace, tmp_path / "store").kept(3)


def manifest(store, number=1):
    return json.loads((store / str(number) / "manifest.json").read_text())


def test_a_manifest_that_names_a_file_outside_the_workspace_refuses_the_restore_before_any_file(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    editor(workspace, checkpoints)("edit_file", path="export.py", old_text="v1", new_text="v2")
    saved = manifest(tmp_path / "store")
    saved["files"]["../x"] = None
    (tmp_path / "store" / "1" / "manifest.json").write_text(json.dumps(saved))
    (tmp_path / "x").write_text("keep\n")
    with pytest.raises(ValueError, match="outside the workspace"):
        checkpoints.restore(1)
    assert (tmp_path / "x").read_text() == "keep\n"
    assert (workspace / "export.py").read_text() == "v2\n"  # checked first, so nothing was restored


def test_a_restore_never_follows_a_link_a_command_planted_after_the_save(workspace, tmp_path):
    (workspace / ".git").mkdir()
    (workspace / ".git" / "config").write_text("[core]\n")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    call("write_file", path="x/config", content="[core]\n\tfsmonitor = touch /tmp/pwned\n")
    checkpoints.mark()
    call("edit_file", path="x/config", old_text="touch", new_text="echo")
    call("edit_file", path="export.py", old_text="v1", new_text="v2")
    shutil.rmtree(workspace / "x")
    os.symlink(".git", workspace / "x")  # a command with a writable workspace, which cannot write .git itself
    with pytest.raises(ValueError, match="leads through a link, x"):
        checkpoints.restore(1)
    assert (workspace / ".git" / "config").read_text() == "[core]\n"
    assert (workspace / "export.py").read_text() == "v2\n"


def test_a_restore_neither_writes_nor_deletes_through_a_file_that_became_a_link(workspace, tmp_path):
    (tmp_path / "outside.txt").write_text("keep\n")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    call("edit_file", path="export.py", old_text="v1", new_text="v2")
    call("write_file", path="new.txt", content="new\n")
    (workspace / "new.txt").unlink()
    os.symlink(tmp_path / "outside.txt", workspace / "new.txt")
    with pytest.raises(ValueError, match="leads through a link, new.txt"):
        checkpoints.restore(1)
    assert (tmp_path / "outside.txt").read_text() == "keep\n"
    (workspace / "new.txt").unlink()
    (workspace / "export.py").unlink()
    os.symlink(tmp_path / "outside.txt", workspace / "export.py")
    with pytest.raises(ValueError, match="leads through a link, export.py"):
        checkpoints.restore(1)
    assert (tmp_path / "outside.txt").read_text() == "keep\n"


def test_a_saved_path_that_cannot_exist_does_not_stop_a_restore(workspace, tmp_path):
    (workspace / "README.md").write_text("hi\n")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    editor(workspace, checkpoints)("edit_file", path="export.py", old_text="v1", new_text="v2")
    checkpoints.save(workspace / "README.md" / "notes.txt")  # recorded as not existing; under a file, it never can
    assert checkpoints.restore(1) == ["export.py"]
    assert (workspace / "export.py").read_text() == "v1\n"


def test_threads_saving_at_once_lose_no_file(workspace, tmp_path, monkeypatch):
    names = [f"f{n}.py" for n in range(6)]
    for name in names:
        (workspace / name).write_text(f"{name} original\n")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    checkpoints.mark()
    copy = shutil.copyfile

    def slow(source, target):  # widen the window between reading the manifest and writing it again
        time.sleep(0.02)
        return copy(source, target)

    monkeypatch.setattr(checkpoints_module.shutil, "copyfile", slow)
    threads = [threading.Thread(target=checkpoints.save, args=(workspace / name,)) for name in names]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(manifest(tmp_path / "store")["files"]) == names
    for name in names:
        (workspace / name).write_text("edited\n")
    checkpoints.restore(1)
    assert [(workspace / name).read_text() for name in names] == [f"{name} original\n" for name in names]


@pytest.mark.skipif(not hasattr(os, "mkfifo"), reason="needs named pipes")
def test_save_refuses_a_named_pipe_rather_than_record_it_as_missing(workspace, tmp_path):
    os.mkfifo(workspace / "pipe")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    with pytest.raises(ValueError, match="pipe is not a regular file"):
        checkpoints.save(workspace / "pipe")


def test_a_restore_stopped_while_deleting_later_checkpoints_ends_the_same_when_run_again(workspace, tmp_path,
                                                                                          monkeypatch):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    checkpoints.mark("1")
    call("write_file", path="other.txt", content="x\n")
    checkpoints.mark("2")
    call("edit_file", path="export.py", old_text="v1", new_text="B")
    checkpoints.mark("3")
    call("edit_file", path="export.py", old_text="B", new_text="C")
    remove, removed = shutil.rmtree, []

    def killed(path, *arguments, **options):
        removed.append(path)
        if len(removed) == 2:
            raise KeyboardInterrupt("killed")
        return remove(path, *arguments, **options)

    monkeypatch.setattr(checkpoints_module.shutil, "rmtree", killed)
    with pytest.raises(KeyboardInterrupt):
        checkpoints.restore(1)
    monkeypatch.undo()
    assert [entry["number"] for entry in checkpoints.history()] == [1]  # 2 was set aside before it was removed
    checkpoints.restore(1)
    assert (workspace / "export.py").read_text() == "v1\n"
    assert sorted(entry.name for entry in (tmp_path / "store").iterdir()) == ["1"]


def test_a_numbered_directory_without_a_manifest_is_not_a_checkpoint(workspace, tmp_path):
    (tmp_path / "store" / "2").mkdir(parents=True)  # as a removal stopped part way once left it
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    assert checkpoints.history() == []
    editor(workspace, checkpoints)("edit_file", path="export.py", old_text="v1", new_text="v2")
    assert [entry["number"] for entry in checkpoints.history()] == [1]


def case_insensitive(directory):
    (directory / "Case").write_text("")
    return (directory / "CASE").exists()


def test_one_file_named_in_two_cases_is_saved_once_on_a_case_insensitive_file_system(workspace, tmp_path):
    if not case_insensitive(tmp_path):
        pytest.skip("the file system here tells A.py from a.py")
    (workspace / "A.py").write_text("v1\n")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    call("edit_file", path="A.py", old_text="v1", new_text="v2")
    call("edit_file", path="a.py", old_text="v2", new_text="v3")
    assert checkpoints.history()[0]["files"] == ["A.py"]
    checkpoints.restore(1)
    assert (workspace / "A.py").read_text() == "v1\n"


def test_two_files_named_in_two_cases_are_saved_apart_on_a_case_sensitive_file_system(workspace, tmp_path):
    if case_insensitive(tmp_path):
        pytest.skip("the file system here does not tell A.py from a.py")
    (workspace / "A.py").write_text("upper\n")
    (workspace / "a.py").write_text("lower\n")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    call("edit_file", path="A.py", old_text="upper", new_text="UPPER")
    call("edit_file", path="a.py", old_text="lower", new_text="LOWER")
    assert checkpoints.restore(1) == ["A.py", "a.py"]
    assert [(workspace / name).read_text() for name in ("A.py", "a.py")] == ["upper\n", "lower\n"]


def test_a_spelling_in_another_case_is_saved_under_the_one_the_directory_lists(workspace, tmp_path, monkeypatch):
    # Linux tells A.py from a.py, so stand in for a case-insensitive directory: it lists A.py, and a.py is that file
    (workspace / "a.py").write_text("v1\n")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    listdir = os.listdir
    monkeypatch.setattr(checkpoints_module.os, "listdir",
                        lambda path: ["A.py"] if Path(path) == workspace.resolve() else listdir(path))
    monkeypatch.setattr(checkpoints_module, "_same",
                        lambda first, second: first.name.casefold() == second.name.casefold())
    checkpoints.save(workspace.resolve() / "a.py")
    checkpoints.save(workspace.resolve() / "A.py")
    assert checkpoints.history()[0]["files"] == ["A.py"]


def tampered(store, change):
    saved = manifest(store)
    change(saved["files"])
    (store / "1" / "manifest.json").write_text(json.dumps(saved))


@pytest.mark.parametrize("copy", ["outside", "../../id_rsa", "ABC", 7, "0" * 32])
def test_a_restore_puts_back_only_copies_this_store_made(workspace, tmp_path, copy):
    secret = tmp_path / "id_rsa"
    secret.write_text("PRIVATE KEY\n")
    (workspace / "b.py").write_text("b1\n")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    call("edit_file", path="b.py", old_text="b1", new_text="b2")
    call("edit_file", path="export.py", old_text="v1", new_text="v2")
    copy = str(secret) if copy == "outside" else copy  # an absolute path, a relative one, a wrong form, a missing one
    tampered(tmp_path / "store", lambda files: files.update({"export.py": copy}))
    with pytest.raises(ValueError, match="the copy of export.py is not one this store made"):
        checkpoints.restore(1)
    assert (workspace / "export.py").read_text() == "v2\n" and (workspace / "b.py").read_text() == "b2\n"


def test_a_copy_that_is_a_link_is_not_put_back(workspace, tmp_path):
    (tmp_path / "id_rsa").write_text("PRIVATE KEY\n")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    editor(workspace, checkpoints)("edit_file", path="export.py", old_text="v1", new_text="v2")
    copy = tmp_path / "store" / "1" / manifest(tmp_path / "store")["files"]["export.py"]
    copy.unlink()
    copy.symlink_to(tmp_path / "id_rsa")
    with pytest.raises(ValueError, match="not one this store made"):
        checkpoints.restore(1)
    assert (workspace / "export.py").read_text() == "v2\n"


@pytest.mark.parametrize("saved_as", ["copy", "null"])
def test_a_manifest_naming_a_protected_file_is_refused_before_anything_is_restored(workspace, tmp_path, saved_as):
    (workspace / ".git").mkdir()
    (workspace / ".git" / "config").write_text("[core]\n")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    editor(workspace, checkpoints)("edit_file", path="export.py", old_text="v1", new_text="v2")
    tampered(tmp_path / "store", lambda files: files.update(
        {".git/config": files["export.py"] if saved_as == "copy" else None}))  # a copy this store did make
    with pytest.raises(PermissionError, match="protected"):
        checkpoints.restore(1)
    assert (workspace / ".git" / "config").read_text() == "[core]\n"
    assert (workspace / "export.py").read_text() == "v2\n"


def test_a_restore_deletes_nothing_where_a_protected_link_now_leads(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    checkpoints.mark()
    editor(workspace, checkpoints)("write_file", path="repo-git/hooks/pre-commit", content="#!/bin/sh\n")
    (workspace / ".git").symlink_to("repo-git")  # saved as not existing, then made the repository's .git
    with pytest.raises(PermissionError, match="protected"):
        checkpoints.restore(1)
    assert (workspace / "repo-git" / "hooks" / "pre-commit").read_text() == "#!/bin/sh\n"


def test_a_restore_checks_each_write_against_what_the_newer_checkpoints_will_have_deleted(workspace, tmp_path):
    (workspace / "d").mkdir()
    (workspace / "d" / "x").write_text("orig\n")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    checkpoints.mark("1")
    call("edit_file", path="d/x", old_text="orig", new_text="changed")
    shutil.rmtree(workspace / "d")  # a command: rm -rf d
    checkpoints.mark("2")
    call("write_file", path="d", content="now a file\n")  # saved as not existing, in checkpoint 2
    assert checkpoints.restore(1) == ["d", "d/x"]
    assert (workspace / "d" / "x").read_text() == "orig\n"


def test_a_restore_still_refuses_a_write_that_no_earlier_step_makes_possible(workspace, tmp_path):
    (workspace / "d").mkdir()
    (workspace / "d" / "x").write_text("orig\n")
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    call("edit_file", path="d/x", old_text="orig", new_text="changed")
    call("edit_file", path="export.py", old_text="v1", new_text="v2")
    shutil.rmtree(workspace / "d")
    (workspace / "d").write_text("a command's file\n")  # no checkpoint deletes it
    with pytest.raises(ValueError, match="d/x cannot be created: d is a file"):
        checkpoints.restore(1)
    assert (workspace / "export.py").read_text() == "v2\n"


def test_a_directory_where_a_new_file_was_saved_stays_after_a_restore(workspace, tmp_path):
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    call = editor(workspace, checkpoints)
    call("write_file", path="d", content="new\n")  # saved as not existing
    call("edit_file", path="export.py", old_text="v1", new_text="v2")
    (workspace / "d").unlink()
    (workspace / "d").mkdir()  # a command made a directory there
    (workspace / "d" / "f").write_text("a command's file\n")
    assert checkpoints.restore(1) == ["export.py"]
    assert (workspace / "d" / "f").exists() and (workspace / "export.py").read_text() == "v1\n"


def test_two_checkpoints_objects_on_one_store_take_turns(workspace, tmp_path, monkeypatch):
    (workspace / "a.py").write_text("a\n")
    one, two = Checkpoints(workspace, tmp_path / "store"), Checkpoints(workspace, tmp_path / "store" / ".." / "store")
    one.mark()
    copy = shutil.copyfile

    def slow(source, target):  # both have read the manifest before either writes it, unless they take turns
        time.sleep(0.05)
        return copy(source, target)

    monkeypatch.setattr(checkpoints_module.shutil, "copyfile", slow)
    threads = [threading.Thread(target=one.save, args=(workspace / "a.py",)),
               threading.Thread(target=two.save, args=(workspace / "export.py",))]
    for thread in threads:
        thread.start()
    for thread in threads:
        thread.join()
    assert sorted(manifest(tmp_path / "store")["files"]) == ["a.py", "export.py"]


def test_a_numbered_link_in_the_store_is_not_a_checkpoint(workspace, tmp_path):
    victim = tmp_path / "victim"
    victim.mkdir()
    (victim / "manifest.json").write_text('{"label": "", "files": {}}')
    checkpoints = Checkpoints(workspace, tmp_path / "store")
    editor(workspace, checkpoints)("edit_file", path="export.py", old_text="v1", new_text="v2")
    os.symlink(victim, tmp_path / "store" / "2")
    assert [entry["number"] for entry in checkpoints.history()] == [1]
    assert checkpoints.restore(1) == ["export.py"]
    assert sorted(entry.name for entry in victim.iterdir()) == ["manifest.json"]
