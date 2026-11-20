"""Checkpoints of a workspace: save each file before the file tools first change it, and put the files back.

`mark(label)` opens a checkpoint, such as before each user message. Before edit_file or write_file changes a
file, `save(file)` copies what the file holds, or notes that it did not exist, once per checkpoint, so the
copy is the file as it was when the checkpoint opened. `restore(n)` puts back every file changed since
checkpoint n opened and deletes the ones that did not exist then. Copies live in `store`, a directory outside
the workspace, so they outlive the process and the model's tools cannot reach them.

Only changes made through the file tools are saved. A file that a run_command command writes, or that the
user edits, is not, and a restore leaves it as it is.

    checkpoints = Checkpoints(workspace, store)
    tools = file_tools(workspace, before_write=checkpoints.save)
    checkpoints.mark("Fix the report total")
    agent.run("Fix the report total", ...)
    checkpoints.restore(1)
"""

import json
import os
import shutil
from pathlib import Path


class Checkpoints:
    """Numbered checkpoints of `workspace`, kept in `store`. Each is a directory there holding a manifest
    (its label and, per file, a copy or None when the file did not exist) and the copies themselves."""

    def __init__(self, workspace: Path, store: Path):
        self.workspace, self.store = Path(workspace).resolve(), Path(store).resolve()
        if self.store.is_relative_to(self.workspace) or self.workspace.is_relative_to(self.store):
            raise ValueError("store must be outside the workspace, where the file tools cannot reach it")
        self.store.mkdir(parents=True, exist_ok=True)

    def mark(self, label: str = "") -> int:
        """Open the next checkpoint and return its number; files the tools change from now on are saved in it."""
        number = (self._numbers() or [0])[-1] + 1
        opening = self.store / f".{number}"  # renamed into place whole, so no checkpoint lacks its manifest
        opening.mkdir(exist_ok=True)  # one left by a crash here holds nothing yet
        (opening / "manifest.json").write_text(json.dumps({"label": label, "files": {}}), encoding="utf-8")
        opening.rename(self.store / str(number))
        return number

    def save(self, file: Path) -> None:
        """Copy `file`, an absolute path in the workspace, into the open checkpoint unless it is already there.

        Called by the file tools before they write. Without an open checkpoint, one is opened. The copy is
        on disk before this returns, so a crash during the write that follows still leaves it restorable.
        """
        name = Path(file).resolve().relative_to(self.workspace).as_posix()
        number = (self._numbers() or [self.mark()])[-1]
        manifest = self._read(number)
        if name in manifest["files"]:
            return  # the first copy is the file as the checkpoint found it
        copy = None
        if Path(file).is_file():
            copy = str(len(manifest["files"]))
            shutil.copyfile(file, self.store / str(number) / copy)
        manifest["files"][name] = copy
        self._write(number, manifest)

    def history(self) -> list[dict]:
        """Each checkpoint, oldest first: its number, label and the files saved in it."""
        entries = []
        for number in self._numbers():
            manifest = self._read(number)
            entries.append({"number": number, "label": manifest["label"], "files": sorted(manifest["files"])})
        return entries

    def restore(self, number: int) -> list[str]:
        """Put back the workspace files as they were when checkpoint `number` opened; return their paths.

        Later checkpoints are put back first, newest first, then deleted. Checkpoint `number` stays open: its
        copies describe the files as they are again, so later changes are saved in it. A file no tool
        changed is left as it is. Raises ValueError for an unknown number.
        """
        numbers = self._numbers()
        if number not in numbers:
            raise ValueError(f"there is no checkpoint {number}")
        restored = set()
        for later in reversed([n for n in numbers if n >= number]):
            for name, copy in self._read(later)["files"].items():
                target = (self.workspace / name).resolve()
                if not target.is_relative_to(self.workspace):  # the store is a file the runtime reads back
                    raise ValueError(f"checkpoint {later} names a file outside the workspace: {name}")
                if copy is None:
                    target.unlink(missing_ok=True)
                else:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    shutil.copyfile(self.store / str(later) / copy, target)
                restored.add(name)
        for later in numbers:
            if later > number:
                shutil.rmtree(self.store / str(later))
        return sorted(restored)

    def _numbers(self) -> list[int]:
        return sorted(int(entry.name) for entry in self.store.iterdir() if entry.name.isdigit())

    def _read(self, number: int) -> dict:
        return json.loads((self.store / str(number) / "manifest.json").read_text(encoding="utf-8"))

    def _write(self, number: int, manifest: dict) -> None:
        """Replace the manifest whole, so a crash leaves the old one or the new one."""
        path = self.store / str(number) / "manifest.json"
        temporary = path.with_name("manifest.json.tmp")
        temporary.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
        os.replace(temporary, path)
