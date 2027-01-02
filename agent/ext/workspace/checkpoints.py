"""Checkpoints of a workspace: save each file before the file tools first change it, and put the files back.

`mark(label)` opens a checkpoint, such as before each user message. Before edit_file or write_file changes a
file, `save(file)` copies what the file holds, or notes that it did not exist, once per checkpoint, so the
copy is the file as it was when the checkpoint opened. `restore(n)` puts back every file changed since
checkpoint n opened and deletes the ones that did not exist then. Copies live in `store`, a directory outside
the workspace, so they outlive the process and the model's tools cannot reach them.

Only changes made through the file tools are saved. A file that a run_command command writes, or that the
user edits, is not, and a restore leaves it as it is. The store must sit where commands cannot write either:
a restore trusts no name or copy a manifest gives without checking it, but a command that could write the
store could still plant a copy of its own. Seatbelt lets commands write the temporary directories, so hide a
store there with `Policy(deny_read=...)`.

    checkpoints = Checkpoints(workspace, store)
    tools = file_tools(workspace, before_write=checkpoints.save)
    checkpoints.mark("Fix the report total")
    agent.run("Fix the report total", ...)
    checkpoints.restore(1)
"""

import json
import os
import re
import shutil
import threading
import uuid
from pathlib import Path, PurePosixPath

from agent.tools.files import check_writable, path_kind, protected_path, replace_file

COPY = re.compile(r"[0-9a-f]{32}")  # the name save() gives a copy
_locks: dict[Path, threading.Lock] = {}  # one per store, so every Checkpoints on one store takes turns
_locks_guard = threading.Lock()


class Checkpoints:
    """Numbered checkpoints of `workspace`, kept in `store`. Each is a directory there holding a manifest
    (its label and, per file, the name of its copy, or None when the file did not exist) and the copies.

    They hold the workspace's own files. What the file tools write into a layer is in none of them, and a
    restore leaves it there; the layer's discard() drops it.

    One process owns a store; any number of its threads, and of Checkpoints objects on that store, may call
    these methods, which take turns.
    """

    def __init__(self, workspace: Path, store: Path):
        self.workspace, self.store = Path(workspace).resolve(), Path(store).resolve()
        if self.store.is_relative_to(self.workspace) or self.workspace.is_relative_to(self.store):
            raise ValueError("store must be outside the workspace, where the file tools cannot reach it")
        self.store.mkdir(parents=True, exist_ok=True)
        with _locks_guard:
            self._lock = _locks.setdefault(self.store, threading.Lock())

    def mark(self, label: str = "") -> int:
        """Open the next checkpoint and return its number; files the tools change from now on are saved in it."""
        with self._lock:
            return self._open(label)

    def save(self, file: Path) -> None:
        """Copy `file`, an absolute path in the workspace, into the open checkpoint unless it is already there.

        Called by the file tools before they write. Without an open checkpoint, one is opened. A file is
        saved under its path as its directories list it, so A.py and a.py, one file on a case-insensitive
        file system, are saved once. The copy and the manifest are written before this returns, so they
        survive a crash of the process during the write that follows; nothing calls fsync, so a power loss
        can lose them. Raises ValueError for something other than a regular file, such as a named pipe.
        """
        file = Path(file)
        if path_kind(file) not in (None, "file"):
            raise ValueError(f"{file.relative_to(self.workspace).as_posix()} is not a regular file, so it is not saved")
        with self._lock:
            number = (self._numbers() or [self._open("")])[-1]
            manifest, name = self._read(number), self._name(file)
            if name in manifest["files"]:
                return  # the first copy is the file as the checkpoint found it
            copy = None
            if file.exists():
                copy = uuid.uuid4().hex
                shutil.copyfile(file, self.store / str(number) / copy)
            manifest["files"][name] = copy
            self._write(number, manifest)

    def history(self) -> list[dict]:
        """Each checkpoint, oldest first: its number, label and the files saved in it."""
        with self._lock:
            entries = []
            for number in self._numbers():
                manifest = self._read(number)
                entries.append({"number": number, "label": manifest["label"], "files": sorted(manifest["files"])})
            return entries

    def restore(self, number: int) -> list[str]:
        """Put back the workspace files as they were when checkpoint `number` opened; return their paths.

        Every entry in those checkpoints is checked before anything is restored, as the file tools check a
        write: a name that leads out of the workspace, through a link, to a PROTECTED path or to a pipe,
        socket or device, or a copy that is not one `save` made, refuses the whole restore with
        ValueError or PermissionError. Then later checkpoints are put back first, newest first, and deleted,
        newest first, so a restore stopped part way ends the same when it is run again. Checkpoint `number`
        stays open: its copies describe the files as they are again, so later changes are saved in it. A file
        no tool changed is left as it is. Raises ValueError for an unknown number.
        """
        with self._lock:
            numbers = self._numbers()
            if number not in numbers:
                raise ValueError(f"there is no checkpoint {number}")
            later = [n for n in reversed(numbers) if n >= number]
            entries = [(n, name, copy) for n in later for name, copy in self._read(n)["files"].items()]
            for target, source in self._plan(entries):
                if source is not None:
                    replace_file(target, source.read_bytes())
                elif target.is_file():  # under a file, the path cannot exist: it is already as it was
                    target.unlink()
            for n in later:
                if n > number:
                    aside = self.store / f".trash-{n}-{uuid.uuid4().hex}"  # renamed first: no longer a checkpoint
                    (self.store / str(n)).rename(aside)
                    shutil.rmtree(aside)
            for leftover in self.store.glob(".trash-*"):  # from a restore stopped during the line above
                shutil.rmtree(leftover, ignore_errors=True)
            return sorted({name for _, name, _ in entries})

    def _open(self, label: str) -> int:
        number = (self._numbers() or [0])[-1] + 1
        opening = self.store / f".open-{uuid.uuid4().hex}"  # renamed into place whole, with its manifest
        opening.mkdir()
        (opening / "manifest.json").write_text(json.dumps({"label": label, "files": {}}), encoding="utf-8")
        opening.rename(self.store / str(number))
        return number

    def _name(self, file: Path) -> str:
        """`file`'s path in the workspace, each part that exists spelled as its directory lists it."""
        directory, parts = self.workspace, []
        for part in file.relative_to(self.workspace).parts:
            try:
                names = os.listdir(directory)
            except OSError:  # the directory does not exist yet
                names = []
            if part not in names:  # spelled with another case, or not there yet
                part = next((name for name in names if name.casefold() == part.casefold()
                             and _same(directory / name, directory / part)), part)
            parts.append(part)
            directory = directory / part
        return "/".join(parts)

    def _plan(self, entries: list[tuple[int, str, str | None]]) -> list[tuple[Path, Path | None]]:
        """Each entry as a step, (file, copy to write or None to delete), in the order a restore takes them.

        Every step is checked before the first is taken: its name and copy, and its write against the
        workspace as the steps before it will have left it. A newer checkpoint may delete the file d that
        stands where an older one puts back d/x, so d/x is checked as if d were gone.
        """
        planned: dict[Path, str | None] = {}  # what the steps so far leave at a path, over what is there now

        def kind(path: Path) -> str | None:
            return planned[path] if path in planned else path_kind(path)

        steps = []
        for number, name, copy in entries:
            target = self._target(number, name)
            if copy is None:
                if protected_path(self.workspace, target):
                    raise PermissionError(f"checkpoint {number} names a protected file: {name}; nothing restored")
                if kind(target) == "other":  # a directory stays, as directories the tools made do
                    raise ValueError(f"checkpoint {number}: {name} is not a regular file; nothing restored")
                if kind(target) == "file":
                    planned[target] = None
                steps.append((target, None))
            else:
                source = self._copy(number, name, copy)
                check_writable(self.workspace, target, kind)
                planned[target] = "file"
                parent = target.parent
                while kind(parent) is None:  # the directories replace_file will create
                    planned[parent] = "dir"
                    parent = parent.parent
                steps.append((target, source))
        return steps

    def _target(self, number: int, name: str) -> Path:
        """The workspace file a manifest entry names: a plain relative path with no link in any part of it.

        The store is a file the runtime reads back, and a command may have changed the workspace since the
        save, such as replacing a directory with a link to .git.
        """
        relative = PurePosixPath(name)
        if relative.is_absolute() or not relative.parts or ".." in relative.parts:
            raise ValueError(f"checkpoint {number} names a file outside the workspace: {name}")
        for depth in range(1, len(relative.parts) + 1):
            if self.workspace.joinpath(*relative.parts[:depth]).is_symlink():
                link = PurePosixPath(*relative.parts[:depth])
                raise ValueError(f"checkpoint {number}: {name} now leads through a link, {link}; nothing restored")
        return self.workspace.joinpath(*relative.parts)

    def _copy(self, number: int, name: str, copy) -> Path:
        """The copy an entry names, only if `save` could have made it: a name in its format, for a regular
        file directly in the checkpoint's directory. Anything else could make a restore read any file."""
        source = self.store / str(number) / copy if isinstance(copy, str) and COPY.fullmatch(copy) else None
        if source is None or path_kind(source) != "file":
            raise ValueError(f"checkpoint {number}: the copy of {name} is not one this store made; nothing restored")
        return source

    def _numbers(self) -> list[int]:
        """The checkpoints: directories, not links, named by a plain number and holding a manifest."""
        return sorted(int(entry.name) for entry in self.store.iterdir()
                      if entry.name.isascii() and entry.name.isdigit() and path_kind(entry) == "dir"
                      and (entry / "manifest.json").is_file())

    def _read(self, number: int) -> dict:
        return json.loads((self.store / str(number) / "manifest.json").read_text(encoding="utf-8"))

    def _write(self, number: int, manifest: dict) -> None:
        """Replace the manifest whole, so a crash leaves the old one or the new one."""
        path = self.store / str(number) / "manifest.json"
        temporary = path.with_name(f"manifest.{uuid.uuid4().hex}.tmp")
        temporary.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
        os.replace(temporary, path)


def _same(first: Path, second: Path) -> bool:
    try:
        return os.path.samefile(first, second)
    except OSError:
        return False
