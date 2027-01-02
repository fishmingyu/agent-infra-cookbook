"""Checkpoints of a workspace: save each file before the file tools first change it, and put the files back.

`mark(label)` opens a checkpoint, such as before each user message. Before edit_file or write_file changes a
file, `save(file)` copies what the file holds, or notes that it did not exist, once per checkpoint, so the
copy is the file as it was when the checkpoint opened. `restore(n)` puts back every file changed since
checkpoint n opened and deletes the ones that did not exist then. Copies live in `store`, a directory outside
the workspace, so they outlive the process and the model's tools cannot reach them.

`close()`, after each run, notes what the saved files hold as it ends. What changes in them before the next
checkpoint opens is then a person's own work: that checkpoint saves it, a restore keeps it, and `kept(n)` names
those files.

Only files that the file tools change are saved. One that only a run_command command writes, or only the user
edits, is not, and a restore leaves it as it is. The store must sit where commands cannot write either:
a restore trusts no name or copy a manifest gives without checking it, but a command that could write the
store could still plant a copy of its own. Seatbelt lets commands write the temporary directories, so hide a
store there with `Policy(deny_read=...)`.

    checkpoints = Checkpoints(workspace, store)
    tools = file_tools(workspace, before_write=checkpoints.save)
    checkpoints.mark("Fix the report total")
    agent.run("Fix the report total", ...)
    checkpoints.close()
    checkpoints.restore(1)
"""

import json
import os
import re
import shutil
import threading
import uuid
from collections.abc import Iterable
from contextlib import suppress
from hashlib import sha256
from pathlib import Path, PurePosixPath

from agent.tools.files import check_writable, path_kind, protected_path, replace_file

COPY = re.compile(r"[0-9a-f]{32}")  # the name save() gives a copy
_locks: dict[Path, threading.Lock] = {}  # one per store, so every Checkpoints on one store takes turns
_locks_guard = threading.Lock()


class Checkpoints:
    """Numbered checkpoints of `workspace`, kept in `store`. Each is a directory there holding the copies and a
    manifest: its label; per file, the name of its copy, or None when the file did not exist; the files a person
    changed before it opened, saved in it too; and, once closed, a digest of what each saved file held then.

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

    def close(self) -> None:
        """Close the open checkpoint as a run ends: note what each saved file holds, so that what a person changes
        from now on can be told from what the run did. Does nothing when no checkpoint is open.

        What changes between `mark` and `close` counts as the run's, a command's writes too, so call it when all
        that the run started has ended, and when the run fails as well. A process that died in a run leaves its
        checkpoint open; until it is closed, such as when the app starts again, no change is known to be a
        person's, and a restore puts back every file saved in it.
        """
        with self._lock:
            for number in self._numbers()[-1:]:
                if "after" not in self._read(number):
                    self._note(number, {name: [self._holds(name)] for name in self._saved(self._numbers())})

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
            number = self._current()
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

    def kept(self, number: int) -> list[str]:
        """The saved files that `restore(number)` leaves with a person's change in them, such as to name them first.

        Raises ValueError for an unknown number.
        """
        with self._lock:
            copies, theirs = self._back_to(number)
            return sorted(copies.keys() & (theirs | self._changed()))

    def restore(self, number: int) -> list[str]:
        """Put back the workspace files as they were when checkpoint `number` opened; return the paths it changed.

        A file that a person changed after the last run stays as it is, and once they take that change out again,
        the same restore puts it back. One changed between two runs goes back to that change and no further. See
        `close`, without which no change is known to be a person's.

        Every copy and every name is checked before anything is restored, as the file tools check a write: a name
        that leads out of the workspace, through a link, to a PROTECTED path or to a pipe, socket or device, or a
        copy that is not one `save` made, refuses the whole restore with ValueError or PermissionError. Then each
        file is put back, and the later checkpoints are deleted; a restore stopped part way ends the same when it
        is run again. Checkpoint `number` stays, open if the last one was. A file no tool changed is left as it is.
        Raises ValueError for an unknown number.
        """
        with self._lock:
            copies, theirs = self._back_to(number)
            changed = self._changed()
            put = {name: copy for name, copy in copies.items() if name not in changed}
            steps = self._plan(put)
            settled = self._settle(number, copies, theirs, changed)
            for target, source in steps:
                if source is not None:
                    replace_file(target, source.read_bytes())
                else:  # no copy: the file is a new one
                    target.unlink(missing_ok=True)
            for n in self._numbers():
                if n > number:
                    aside = self.store / f".trash-{n}-{uuid.uuid4().hex}"  # renamed first: no longer a checkpoint
                    (self.store / str(n)).rename(aside)
                    shutil.rmtree(aside)
            for leftover in self.store.glob(".trash-*"):  # from a restore stopped during the line above
                shutil.rmtree(leftover, ignore_errors=True)
            if "after" in settled:
                names = self._saved(n for n in self._numbers() if n < number) | settled["files"].keys()
                settled["after"] = {name: [self._holds(name)] if name in put else settled["after"].get(name, [])
                                    for name in names}
            self._write(number, settled)
            return sorted({target.relative_to(self.workspace).as_posix() for target, _ in steps} - theirs)

    def _open(self, label: str) -> int:
        number = (self._numbers() or [0])[-1] + 1
        opening = self.store / f".open-{uuid.uuid4().hex}"  # renamed into place whole, with its manifest
        opening.mkdir()
        files, changed = {}, sorted(self._changed())
        for name in changed:  # a command of this run may undo what the person did, and commands save nothing
            kind = self._kind(name)
            if kind == "file":
                files[name] = uuid.uuid4().hex
                shutil.copyfile(self.workspace / name, opening / files[name])
            elif kind is None:
                files[name] = None
        manifest = {"label": label, "files": files, "changed": changed}
        (opening / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
        opening.rename(self.store / str(number))
        return number

    def _current(self) -> int:
        """The open checkpoint, the last one until it is closed; with none open, a new one."""
        numbers = self._numbers()
        return numbers[-1] if numbers and "after" not in self._read(numbers[-1]) else self._open("")

    def _saved(self, numbers: Iterable[int]) -> set[str]:
        """The files saved in these checkpoints."""
        names = set()
        for number in numbers:
            with suppress(ValueError):  # a manifest that a power loss cut short names no file
                names.update(self._read(number)["files"])
        return names

    def _notes(self) -> dict[str, list]:
        """Per saved file, the digests of what the last run, or a restore, left there; {} while a checkpoint is open."""
        for number in self._numbers()[-1:]:
            with suppress(ValueError):
                return self._read(number).get("after", {})
        return {}

    def _note(self, number: int, after: dict[str, list]) -> None:
        self._write(number, {**self._read(number), "after": after})

    def _changed(self) -> set[str]:
        """The saved files that hold something else than what was left there: a person changed them."""
        return {name for name, left in self._notes().items() if self._holds(name) not in left}

    def _back_to(self, number: int) -> tuple[dict[str, tuple[int, str | None]], set[str]]:
        """What a restore to `number` takes for each file saved since, {file: (checkpoint, copy)}, and the files for
        which that is a person's change, made after `number` opened.

        It is the oldest copy since then, but none from before such a change, which that copy would undo.
        """
        numbers = self._numbers()
        if number not in numbers:
            raise ValueError(f"there is no checkpoint {number}")
        copies, theirs = {}, set()
        for n in reversed(numbers[numbers.index(number):]):
            manifest = self._read(n)
            copies.update({name: (n, copy) for name, copy in manifest["files"].items() if name not in theirs})
            theirs.update(manifest.get("kept", ()), manifest.get("changed", ()) if n > number else ())
        return copies, theirs

    def _settle(self, number: int, copies: dict[str, tuple[int, str | None]], theirs: set[str],
                changed: set[str]) -> dict:
        """Write a restore down before its first step; return the manifest to leave in checkpoint `number` once it is
        done, with the notes as they were.

        Until then `number` holds every copy the restore takes, those borrowed from later checkpoints too, and the
        notes say of each file both what was left there and what the restore puts there. The later checkpoints go
        oldest first, so the last one and its notes stay to the end: a restore stopped anywhere and run again finds
        the same copies, and the same changes of a person.
        """
        first, last = self._read(number), self._numbers()[-1]
        after = self._read(last).get("after")
        files, planned = {}, dict(after or {})
        for name, (n, copy) in copies.items():
            source = None if copy is None else self._copy(n, name, copy)
            if source is not None and n != number:
                shutil.copyfile(source, self.store / str(number) / copy)
            files[name] = copy
            if name not in changed:
                planned[name] = [*planned.get(name, ()), source and _digest(source)]
        borrowed = files.keys() - (first["files"].keys() - first.get("borrowed", ())) - theirs - changed
        first = {"label": first["label"], "files": files, "changed": first.get("changed", []), "kept": sorted(theirs)}
        during = {**first, "borrowed": sorted(borrowed)}
        self._write(number, during if after is None else {**during, "after": planned})
        if after is not None and last != number:
            self._note(last, planned)
        first["files"] = {name: copy for name, copy in files.items() if name not in borrowed}
        return first if after is None else {**first, "after": after}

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

    def _plan(self, put: dict[str, tuple[int, str | None]]) -> list[tuple[Path, Path | None]]:
        """The steps that put back each file, (file, copy to write or None to delete); none for one already as it was.

        Every step is checked before the first is taken: its name and copy, and its write against the workspace as
        the steps before it will have left it. Files are deleted first, as one may stand where d/x needs a directory
        d, so d/x is checked as if d were gone.
        """
        planned: dict[Path, str | None] = {}  # what the steps so far leave at a path, over what is there now

        def kind(path: Path) -> str | None:
            return planned[path] if path in planned else path_kind(path)

        steps = []
        for name, (number, copy) in sorted(put.items(), key=lambda entry: entry[1][1] is not None):
            target = self._target(number, name)
            source = None if copy is None else self._copy(number, name, copy)
            if protected_path(self.workspace, target):
                raise PermissionError(f"checkpoint {number} names a protected file: {name}; nothing restored")
            if source is None:
                if kind(target) == "other":  # a directory stays, as directories the tools made do
                    raise ValueError(f"checkpoint {number}: {name} is not a regular file; nothing restored")
                if kind(target) == "file":
                    planned[target] = None
                    steps.append((target, None))
            elif kind(target) != "file" or _digest(target) != _digest(source):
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

    def _kind(self, name: str) -> str | None:
        """What is at `name`, as path_kind says it, or "out of reach": behind a link, or not the process's to read."""
        try:
            target = self._target(0, name)
            kind = path_kind(target)
            return "out of reach" if kind == "file" and not os.access(target, os.R_OK) else kind
        except (OSError, ValueError):
            return "out of reach"

    def _holds(self, name: str) -> str | None:
        """What is at `name`, to compare: the digest of a file's bytes, None for no file, else a word for it."""
        kind = self._kind(name)
        return _digest(self.workspace / name) if kind == "file" else kind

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


def _digest(file: Path) -> str:
    """The SHA-256 of a file's bytes, read in pieces: a command may have left a large one."""
    digest = sha256()
    with file.open("rb") as stream:
        while piece := stream.read(1 << 20):
            digest.update(piece)
    return digest.hexdigest()


def _same(first: Path, second: Path) -> bool:
    try:
        return os.path.samefile(first, second)
    except OSError:
        return False
