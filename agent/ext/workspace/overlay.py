"""An upper layer over a workspace: the file tools change copies, and the workspace stays as it was until a commit.

The workspace is the lower layer. `Overlay(workspace, store)` keeps the upper layer in `store`, outside the
workspace: a tree of copies under `store/upper` and a manifest, `store/layer.json`. Given to the file tools as
their `layer`, it decides where each file is read and written, as overlayfs does for a mount:

    read     the upper layer's copy when it has one, or else the workspace's own file
    write    always to the upper layer, so the first change of a file copies it up
    delete   a whiteout: the manifest notes the file, and reads find nothing there

`diff()` lists what the layer changes, `commit()` writes it down into the workspace and empties it, and
`discard()` drops it, leaving the workspace untouched.

    overlay = Overlay(workspace, store)
    tools = file_tools(workspace, layer=overlay)
    agent.run("Fix the July total", ...)
    print(overlay.diff())
    overlay.commit()  # or overlay.discard()

Only the file tools see the layer. A run_command command runs in the workspace itself: it reads the files as they
are there and writes them directly, where neither diff() nor discard() reaches. A sandbox could show commands the
merged view by mounting it with overlayfs, as bubblewrap's --overlay option does from release 0.11; this runtime
does not. The store must sit where commands cannot write, as a Checkpoints store must, since a commit writes
what it finds there into the workspace.
"""

import hashlib
import json
import os
import shutil
import threading
import uuid
from pathlib import Path, PurePosixPath

from agent.tools.files import check_writable, path_kind, protected_path, replace_file

_stores: dict[Path, dict] = {}  # per store: its lock and manifest, shared by every Overlay on it in this process
_stores_guard = threading.Lock()


class Overlay:
    """The upper layer of `workspace`, kept in `store`, where it outlives the process.

    The manifest names each file the layer has written or deleted, with the digest the workspace's file had when
    the layer first wrote or deleted it (None when there was none), so a commit can tell when the workspace changed
    under the layer. A copy counts only while the manifest names it; a write puts the copy in place before the
    manifest names it, and the manifest is replaced whole, so a crash leaves the layer as it was before the write
    or after it. One process owns a store; its threads, and any number of Overlay objects on that store, may call
    these methods at once, and they take turns.
    """

    def __init__(self, workspace: Path, store: Path):
        self.workspace, self.store = Path(workspace).resolve(), Path(store).resolve()
        if self.store.is_relative_to(self.workspace) or self.workspace.is_relative_to(self.store):
            raise ValueError("store must be outside the workspace, where the file tools cannot reach it")
        self.upper = self.store / "upper"
        self.upper.mkdir(parents=True, exist_ok=True)
        with _stores_guard:
            if self.store not in _stores:
                saved = self.store / "layer.json"
                _stores[self.store] = {"lock": threading.Lock(), "manifest": json.loads(
                    saved.read_text(encoding="utf-8")) if saved.exists() else {"base": {}, "deleted": []}}
            self._shared = _stores[self.store]
        self._lock = self._shared["lock"]

    def source(self, file: Path) -> Path | None:
        """Where the file tools read `file`, an absolute path in the workspace: its copy in the upper layer,
        None when the layer deleted it, or else `file` itself. A directory only the layer has is its own."""
        manifest = self._shared["manifest"]
        name = self._name(file, manifest)
        if name in manifest["deleted"]:
            return None
        copy = self.upper / name
        held = name in manifest["base"] or any(other.startswith(name + "/") for other in manifest["base"])
        return copy if held and copy.exists() else file

    def write(self, file: Path, data: bytes) -> None:
        """Write `data` as `file`'s copy in the upper layer; the file tools call it in place of writing `file`.

        The first write of a file records the digest of the workspace's file at that moment. The copy is put in
        place first and the manifest named it after, so a write that fails, or a crash, leaves the layer as it was.
        Raises ValueError when the upper layer holds a directory there.
        """
        with self._lock:
            manifest = self._shared["manifest"]
            name = self._name(file, manifest)
            copy = self.upper / name
            if path_kind(copy) not in (None, "file"):
                raise ValueError(f"{name} is a directory in the upper layer")
            base = dict(manifest["base"])
            base.setdefault(name, _digest(self.workspace / name))
            replace_file(copy, data)
            self._save({"base": base, "deleted": [other for other in manifest["deleted"] if other != name]})

    def files(self, start: Path) -> list[Path]:
        """The workspace paths of every file the upper layer holds at or under `start`, for a search."""
        manifest = self._shared["manifest"]
        prefix = self._name(start, manifest)
        return [self.workspace / name for name in manifest["base"] if name not in manifest["deleted"]
                and (not prefix or name == prefix or name.startswith(prefix + "/")) and (self.upper / name).is_file()]

    def delete(self, path: str) -> None:
        """Delete a file, `path` relative to the workspace and resolved as the tools resolve it, from the merged
        view: a whiteout hides the workspace's file and the layer's own copy goes. Raises ValueError for a path
        outside the workspace and FileNotFoundError when neither layer has the file."""
        file = (self.workspace / path).resolve()
        with self._lock:
            manifest = self._shared["manifest"]
            name = self._name(file, manifest)
            base, deleted = dict(manifest["base"]), list(manifest["deleted"])
            copy, lower = self.upper / name, path_kind(self.workspace / name) == "file"
            if name in deleted or not lower and not (name in base and copy.is_file()):
                raise FileNotFoundError(f"{path} is not a file in the workspace")
            if lower:
                base.setdefault(name, _digest(self.workspace / name))
                deleted.append(name)  # the whiteout
            else:
                del base[name]  # a file only the layer held leaves nothing behind
            self._save({"base": base, "deleted": deleted})
            copy.unlink(missing_ok=True)

    def diff(self) -> list[dict]:
        """What the layer changes, in path order: each {"path", "change"}, the change "added", "modified" or
        "deleted". A copy that holds the workspace file's own bytes is no change."""
        with self._lock:
            return self._changes()

    def commit(self) -> list[str]:
        """Write the layer down into the workspace, empty it, and return the paths this call wrote or removed.

        Every change is checked before the first is made: a path that now leads through a link, to a PROTECTED
        path or to something other than a regular file, or a workspace file that changed after the layer first
        wrote or deleted it, refuses the whole commit with ValueError or PermissionError. Then each copy replaces
        its file whole and each deleted file is removed. A commit stopped part way can be run again: a file that
        already holds its copy, or is already gone, is no longer a change.
        """
        with self._lock:
            changes, plan = self._changes(), []
            for name, change in ((entry["path"], entry["change"]) for entry in changes):
                target, copy = self._target(name), self.upper / name
                if _digest(target) not in (self._shared["manifest"]["base"][name],
                                           None if change == "deleted" else _digest(copy)):
                    raise ValueError(f"{name} changed in the workspace after the layer first touched it; "
                                     "nothing committed")
                if change == "deleted":
                    if path_kind(target) not in (None, "file"):
                        raise ValueError(f"{name} is not a regular file in the workspace now; nothing committed")
                    if protected_path(self.workspace, target):
                        raise PermissionError(f"{name} is protected; nothing committed")
                else:
                    check_writable(self.workspace, target)
                plan.append((target, None if change == "deleted" else copy))
            for target, copy in plan:
                if copy is None:
                    target.unlink(missing_ok=True)
                else:
                    replace_file(target, copy.read_bytes())
            self._clear()
            return [entry["path"] for entry in changes]

    def discard(self) -> list[str]:
        """Drop the layer, leaving the workspace as it is, and return the paths it had changed."""
        with self._lock:
            dropped = [entry["path"] for entry in self._changes()]
            self._clear()
            return dropped

    def _changes(self) -> list[dict]:
        manifest, changes = self._shared["manifest"], []
        for name in sorted(manifest["base"]):
            file, copy = self.workspace / name, self.upper / name
            if name in manifest["deleted"]:
                changes.append({"path": name, "change": "deleted"})
            elif copy.is_file() and _digest(copy) != _digest(file):
                changes.append({"path": name, "change": "modified" if path_kind(file) == "file" else "added"})
        return changes

    def _clear(self) -> None:
        """Empty the layer: the manifest first, so the copies stop counting at once, then the copies."""
        self._save({"base": {}, "deleted": []})
        self.upper.rename(self.store / f".trash-{uuid.uuid4().hex}")
        self.upper.mkdir()
        for leftover in self.store.glob(".trash-*"):  # with any an earlier clear left behind
            shutil.rmtree(leftover, ignore_errors=True)

    def _name(self, file: Path, manifest: dict) -> str:
        """`file`'s path in the workspace, as the manifest names it; ValueError for a path outside it.

        On a file system that ignores case, Report.csv and report.csv are one file: a spelling the manifest
        has in another case is taken when the two name the same file, in the workspace or in the upper layer.
        """
        relative = Path(file).relative_to(self.workspace)
        if ".." in relative.parts:
            raise ValueError(f"{file} is outside the workspace")
        name = relative.as_posix() if relative.parts else ""
        if name in manifest["base"]:
            return name
        known = next((other for other in manifest["base"] if other.casefold() == name.casefold()), None)
        if known is not None and any(_same(root / known, root / name) for root in (self.workspace, self.upper)):
            return known
        return name

    def _target(self, name: str) -> Path:
        """The workspace file a manifest entry names, with no link in any part of it: the manifest is a file the
        runtime reads back, and a command may have put a link in the workspace since."""
        relative = PurePosixPath(name)
        if relative.is_absolute() or not relative.parts or ".." in relative.parts:
            raise ValueError(f"the layer names a file outside the workspace: {name}; nothing committed")
        for depth in range(1, len(relative.parts) + 1):
            if self.workspace.joinpath(*relative.parts[:depth]).is_symlink():
                raise ValueError(f"{name} now leads through a link; nothing committed")
        return self.workspace.joinpath(*relative.parts)

    def _save(self, manifest: dict) -> None:
        """Replace the manifest whole, on disk and then here, so a crash leaves the old one or the new one."""
        path = self.store / "layer.json"
        temporary = path.with_name(f"layer.{uuid.uuid4().hex}.tmp")
        temporary.write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
        os.replace(temporary, path)
        self._shared["manifest"] = manifest


def _digest(path: Path) -> str | None:
    """The SHA-256 of a regular file's bytes, or None when no regular file is there."""
    if path_kind(path) != "file":
        return None
    return hashlib.sha256(path.read_bytes()).hexdigest()


def _same(first: Path, second: Path) -> bool:
    try:
        return os.path.samefile(first, second)
    except OSError:
        return False
