"""Tools that read, search and change the files of one workspace: what a coding agent needs besides run_command.

A path the model gives is read relative to the workspace, with symbolic links resolved, and one that leads
out of it is refused. Writes also refuse the PROTECTED paths that a sandboxed command may not write, such
as .git and shell profiles, because something outside the workspace runs them, and what a PROTECTED link in
the workspace leads to, which the sandbox's read-only mount over the link covers too. Paths given as `hidden`,
such as a sandbox Policy's deny_read, are neither read, searched nor changed. An edit replaces one exact
string, so the model sends only the lines it changes; text that occurs nowhere, or more than once, is
refused with the number of matches. A write replaces the file whole or not at all. Every result is bounded:
a read or a search returns at most `MAX_READ` bytes, below the registry's own limit, and says where to go on.

A `layer`, such as an `Overlay` from agent/ext/workspace/overlay.py, stands between the tools and the workspace's bytes.
Every path is still checked against the workspace; then a file is read where `layer.source(file)` says (None
when the layer deleted it), its new bytes go to `layer.write(file, data)` in place of the file, and a search also
reads `layer.files(start)`, the files the layer holds under `start`.
"""

import fnmatch
import io
import os
import re
import stat
import threading
import uuid
from pathlib import Path, PurePosixPath
from typing import Callable, Iterable

from agent.tools.registry import Tool, cancel_requested
from agent.tools.shell.sandbox import PROTECTED

DEFAULT_LIMIT = 200  # lines a read returns unless it asks for another number
MAX_LIMIT = 2_000  # lines one read may ask for
MAX_READ = 64_000  # UTF-8 bytes one read or search returns, below the registry's 100,000, so it never cuts one
MAX_LINE = 2_000  # characters kept of one line, in a read and before a search matches it
MAX_MATCHES = 100  # lines one search returns
MAX_FILE = 1_000_000  # bytes: a larger file is not searched, edited or written
SKIPPED = {".git", "__pycache__", "node_modules", ".venv"}  # directories a search does not enter
_turns: dict[str, threading.Lock] = {}  # one per file, by its path ignoring case, so two edits of it take turns
_turns_guard = threading.Lock()


def read(workspace: Path, path: str, offset: int = 1, limit: int = DEFAULT_LIMIT, *,
         hidden: Iterable[Path] = (), layer=None) -> str:
    """Lines `offset` to `offset + limit - 1` of a UTF-8 file, each as "N<tab>text".

    A line longer than MAX_LINE is cut, and when the file goes on past what is returned, a last line says
    which offset reads the next part. Raises ValueError for bad arguments or a file that is not UTF-8 text,
    FileNotFoundError for a missing file or one that is not a regular file, and PermissionError for a path
    outside the workspace or `hidden`.
    """
    if type(offset) is not int or offset < 1:
        raise ValueError("offset must be a line number, counting from 1")
    if type(limit) is not int or not 1 <= limit <= MAX_LIMIT:
        raise ValueError(f"limit must be a number of lines from 1 to {MAX_LIMIT}")
    source = _source(_inside(workspace, path, hidden), layer)
    if source is None or not source.is_file():  # a regular file: opening a named pipe would wait for a writer
        raise FileNotFoundError(f"{path} is not a file in the workspace")
    shown, size, number, more = [], 0, 0, False
    try:
        with source.open(encoding="utf-8", newline="") as lines:
            for number, line in enumerate(lines, 1):
                if number < offset:
                    continue
                line = line.rstrip("\r\n")
                if len(line) > MAX_LINE:
                    line = line[:MAX_LINE] + f" [... {len(line) - MAX_LINE} characters cut]"
                entry = f"{number}\t{line}"
                if len(shown) == limit or size + _size(entry) > MAX_READ:
                    more = True
                    break
                shown.append(entry)
                size += _size(entry)
    except UnicodeDecodeError:
        raise ValueError(f"{path} is not UTF-8 text") from None
    if not shown:
        return f"{path} is empty." if number == 0 else f"{path} has {number} lines; offset {offset} is past the end."
    if more:
        shown.append(f"[the file goes on: read from offset={offset + len(shown)}]")
    return "\n".join(shown)


def search(workspace: Path, pattern: str, path: str = ".", include: str = "*", *,
           hidden: Iterable[Path] = (), layer=None) -> str:
    """Each line matching the regular expression `pattern`, as "file:N: text", in files under `path`.

    Only file names matching the glob `include` are searched; files in SKIPPED directories, anything that is
    not a regular file, what is `hidden`, files over MAX_FILE bytes and files that are not UTF-8 text are
    skipped. At most MAX_MATCHES lines and MAX_READ bytes return; a last line says when there were more.
    Raises ValueError for an empty or invalid pattern or include, FileNotFoundError when `path` does not exist
    and PermissionError for a path outside the workspace or `hidden`. Python's `re` has no time limit, so a
    pattern with nested repetition can run long; lines are cut to MAX_LINE characters before matching, which
    bounds that but does not remove it.
    """
    if not isinstance(pattern, str) or not pattern:
        raise ValueError("pattern must be a nonempty regular expression")
    if not isinstance(include, str) or not include:
        raise ValueError("include must be a file name pattern, such as *.py")
    try:
        expression = re.compile(pattern)
    except re.error as error:
        raise ValueError(f"pattern is not a regular expression: {error}") from None
    hidden = tuple(hidden)  # checked against every file, so an iterator must not run out after the first
    start, root = _inside(workspace, path, hidden), workspace.resolve()
    if (where := _source(start, layer)) is None or not where.exists():
        raise FileNotFoundError(f"{path} does not exist in the workspace")
    matches, size, searched, more = [], 0, 0, False
    for file, source in _files(start, root, include, hidden, layer):
        if cancel_requested():
            break
        try:
            if source.stat().st_size > MAX_FILE:
                continue
            text = source.read_bytes().decode("utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        searched += 1
        for number, line in enumerate(io.StringIO(text, newline=""), 1):  # numbered as read_file numbers them
            line = line.rstrip("\r\n")
            if expression.search(line[:MAX_LINE]):
                entry = f"{file.relative_to(root).as_posix()}:{number}: {line.strip()[:200]}"
                if len(matches) == MAX_MATCHES or size + _size(entry) > MAX_READ:
                    more = True
                    break
                matches.append(entry)
                size += _size(entry)
        if more:
            break
    if not matches:
        return f"No line matches {pattern!r} in the {searched} files searched under {path}."
    if more:
        matches.append(f"[{len(matches)} lines shown and there are more: narrow the pattern, path or include]")
    return "\n".join(matches)


def edit(workspace: Path, path: str, old_text: str, new_text: str,
         before_write: Callable[[Path], None] | None = None, *, hidden: Iterable[Path] = (), layer=None) -> str:
    """Replace the one occurrence of `old_text` in a file with `new_text`, and say which lines changed.

    `old_text` is matched as given and, in a file with \\r\\n line endings, with each \\n as \\r\\n; the two
    forms together must occur exactly once.
    `before_write(file)` is called with the absolute path once every check has passed, just before the file
    is written; if it raises, the file is left as it was. Edits and writes of one file by threads of one process
    take turns, from reading it to writing it. Raises ValueError when `old_text` occurs nowhere or
    more than once, naming the number of matches, or for a file that is not UTF-8 text or over MAX_FILE
    bytes; FileNotFoundError when the file does not exist; PermissionError for a path outside the workspace,
    a PROTECTED or `hidden` one or a file the process may not write.
    """
    if not isinstance(old_text, str) or not old_text:
        raise ValueError("old_text must be the nonempty text to replace, copied from the file")
    if not isinstance(new_text, str):
        raise ValueError("new_text must be a string")
    if old_text == new_text:
        raise ValueError("new_text is the same as old_text, so nothing would change")
    file = _writable(workspace, path, hidden)
    with _turn(file):
        source = _source(file, layer)
        if source is None or not source.is_file():
            raise FileNotFoundError(f"{path} does not exist; create it with write_file")
        text = _text(source, path)
        old_text, new_text = _the_one(text, old_text, new_text, path)
        line = text.count("\n", 0, text.index(old_text)) + 1
        _write(file, text.replace(old_text, new_text, 1), before_write, layer)
    old, new = max(1, len(old_text.splitlines())), len(new_text.splitlines())
    return f"Edited {path}: from line {line}, {_lines(old)} replaced by {_lines(new)}."


def write(workspace: Path, path: str, content: str, before_write: Callable[[Path], None] | None = None, *,
          hidden: Iterable[Path] = (), layer=None) -> str:
    """Create a file, or replace all of one, with `content`; parent directories are created.

    `before_write` is called as in `edit`. Raises PermissionError for a path outside the workspace, a
    PROTECTED or `hidden` one or a file the process may not write, and ValueError for content over MAX_FILE bytes, a
    path where something other than a regular file is, or a parent that is a file.
    """
    if not isinstance(content, str):
        raise ValueError("content must be a string")
    if len(content.encode("utf-8")) > MAX_FILE:
        raise ValueError(f"content is over {MAX_FILE} bytes")
    file = _writable(workspace, path, hidden)
    with _turn(file):
        existed = (source := _source(file, layer)) is not None and source.exists()
        _write(file, content, before_write, layer)
    return f"{'Replaced' if existed else 'Created'} {path}: {_lines(len(content.splitlines()))}."


def file_tools(workspace: Path, *, writable: bool = True, before_write: Callable[[Path], None] | None = None,
               hidden: Iterable[Path] = (), layer=None) -> list[Tool]:
    """read_file and search_files over `workspace`, and with `writable` also edit_file and write_file.

    `before_write(file)` sees each file before a tool creates or changes it, as a `Checkpoints` saves it.
    `layer` keeps what the tools write out of the workspace, as an `Overlay` does; the module's docstring says how.
    `hidden` holds absolute paths, such as a sandbox Policy's deny_read, that no tool reads, searches or
    changes, links followed. Raises ValueError for a workspace that is not a directory or a relative hidden path.
    None of the tools needs approval; to ask before writes, replace a tool with `needs_approval=True`.
    """
    workspace = Path(workspace).resolve()
    if not workspace.is_dir():
        raise ValueError(f"workspace {workspace} is not a directory")
    hidden = tuple(Path(entry) for entry in hidden)
    if not all(entry.is_absolute() for entry in hidden):  # a relative one would be read from wherever the process is
        raise ValueError("hidden paths must be absolute, as a Policy's deny_read")

    def read_file(path: str, offset: int = 1, limit: int = DEFAULT_LIMIT) -> str:
        return read(workspace, path, offset, limit, hidden=hidden, layer=layer)

    def search_files(pattern: str, path: str = ".", include: str = "*") -> str:
        return search(workspace, pattern, path, include, hidden=hidden, layer=layer)

    def edit_file(path: str, old_text: str, new_text: str) -> str:
        return edit(workspace, path, old_text, new_text, before_write, hidden=hidden, layer=layer)

    def write_file(path: str, content: str) -> str:
        return write(workspace, path, content, before_write, hidden=hidden, layer=layer)

    path = {"type": "string", "description": "A path relative to the workspace"}
    tools = [
        Tool("read_file", f"Read lines of a text file in the workspace, numbered. Returns {DEFAULT_LIMIT} lines "
             "from offset unless you pass limit, and says where to read on when the file goes on.",
             _object(["path"], path=path,
                     offset={"type": "integer", "description": "The first line to read, from 1 (default 1)"},
                     limit={"type": "integer",
                            "description": f"How many lines (default {DEFAULT_LIMIT}, at most {MAX_LIMIT})"}),
             read_file),
        Tool("search_files", "Search the workspace's text files for lines matching a Python regular expression. "
             f"Returns file:line: text for at most {MAX_MATCHES} lines.",
             _object(["pattern"], pattern={"type": "string", "description": "A regular expression, such as def total"},
                     path={"type": "string", "description": "A directory or file to search (default: all)"},
                     include={"type": "string", "description": "Only file names matching this, such as *.py"}),
             search_files),
    ]
    if writable:
        tools += [
            Tool("edit_file", "Replace one exact piece of a file's text. old_text must occur exactly once: copy "
                 "it from read_file without the line numbers, with enough lines around it to be unique.",
                 _object(["path", "old_text", "new_text"], path=path,
                         old_text={"type": "string", "description": "The text to replace, exactly as in the file"},
                         new_text={"type": "string", "description": "The text to put in its place"}),
                 edit_file),
            Tool("write_file", "Create a file in the workspace, or replace all of its text.",
                 _object(["path", "content"], path=path,
                         content={"type": "string", "description": "The whole text of the file"}),
                 write_file),
        ]
    return tools


def protected(relative: str) -> bool:
    """Whether a path relative to the workspace, such as ".git/config", is or is under a PROTECTED one.

    Case is ignored on every system, as macOS and Windows file systems ignore it, so .GIT/config is protected.
    """
    folded = relative.casefold()
    return any(folded == name.casefold() or folded.startswith(name.casefold() + "/") for name in PROTECTED)


def protected_path(workspace: Path, file: Path) -> bool:
    """Whether `file`, a path in the resolved `workspace` with no link left in it, may not be written or deleted.

    It is protected when `protected` says so of its path relative to the workspace, or when it is or is under
    where a PROTECTED path of the workspace leads, links followed, such as repo-git/hooks with .git -> repo-git:
    a sandbox's read-only mount over the link covers what it leads to. Both compare ignoring case.
    """
    if protected(file.relative_to(workspace).as_posix()):
        return True
    folded = PurePosixPath(file.as_posix().casefold())
    return any(folded.is_relative_to(Path(os.path.realpath(workspace / name)).as_posix().casefold())
               for name in PROTECTED)


def path_kind(path: Path) -> str | None:
    """What is at `path`, without following a link: "dir", "file" for a regular file, "other" or None."""
    try:
        mode = os.lstat(path).st_mode
    except (FileNotFoundError, NotADirectoryError):
        return None
    return "dir" if stat.S_ISDIR(mode) else "file" if stat.S_ISREG(mode) else "other"


def check_writable(workspace: Path, file: Path, kind: Callable[[Path], str | None] = path_kind) -> None:
    """Refuse a write to `file`, a path in the resolved `workspace` with no link left in it, before any effect.

    Raises PermissionError for a PROTECTED path, a path a PROTECTED link in the workspace leads to or under,
    or a file the process may not write, such as one with mode 0444, and ValueError when something other than
    a regular file is at `file`, such as a directory or a
    named pipe, or when the nearest part of its parent that exists is not a directory, so that the parent
    could not be created. `kind(path)` answers as `path_kind` does; a restore passes one that also knows what
    its earlier steps will have deleted and created.
    """
    relative = file.relative_to(workspace).as_posix()
    if protected_path(workspace, file):
        raise PermissionError(f"{relative} is protected: something outside the workspace runs, loads or writes it")
    if kind(file) not in (None, "file"):
        raise ValueError(f"{relative} is not a regular file")
    if kind(file) == "file" and os.path.lexists(file) and not os.access(file, os.W_OK):
        raise PermissionError(f"{relative} is read-only")  # a rename over it would not ask its permission
    parent = file.parent
    while kind(parent) is None:
        parent = parent.parent
    if kind(parent) != "dir":
        raise ValueError(f"{relative} cannot be created: {parent.relative_to(workspace).as_posix()} is a file")


def replace_file(file: Path, data: bytes) -> None:
    """Write `data` as the whole of `file`, or leave it as it was: into a new file beside it, renamed over it.

    An existing file keeps its permission bits; a new one gets the default mode. Missing parent directories
    are created. Nothing calls fsync, so the result survives a crash of the process, not a power loss.
    """
    file.parent.mkdir(parents=True, exist_ok=True)
    temporary = file.with_name(f".tmp-{uuid.uuid4().hex}")
    try:
        with open(temporary, "xb") as stream:  # "x": a new file, created with the default mode
            stream.write(data)
        if file.exists():
            os.chmod(temporary, stat.S_IMODE(file.stat().st_mode))
        os.replace(temporary, file)
    except BaseException:
        temporary.unlink(missing_ok=True)
        raise


def _turn(file: Path) -> threading.Lock:
    with _turns_guard:
        return _turns.setdefault(file.as_posix().casefold(), threading.Lock())


def _object(required: list[str], **properties) -> dict:
    return {"type": "object", "properties": properties, "required": required, "additionalProperties": False}


def _inside(workspace: Path, path: str, hidden: Iterable[Path] = ()) -> Path:
    """The absolute file `path` names in `workspace`, links resolved.

    Raises ValueError for a path that is not a nonempty string and PermissionError when it leads out or is hidden.
    """
    if not isinstance(path, str) or not path.strip() or "\0" in path:
        raise ValueError("path must be a nonempty string")
    root = workspace.resolve()
    file = (root / path).resolve()
    if not file.is_relative_to(root):
        raise PermissionError(f"{path} is outside the workspace; give a path inside it")
    if _hidden(file, hidden):
        raise PermissionError(f"{path} is hidden from these tools")
    return file


def _hidden(file: Path, hidden: Iterable[Path]) -> bool:
    """Whether the resolved `file` is or is under a `hidden` path, links in it followed, comparing ignoring case
    as `protected_path` does."""
    folded = PurePosixPath(file.as_posix().casefold())
    return any(folded.is_relative_to(PurePosixPath(os.path.realpath(entry)).as_posix().casefold()) for entry in hidden)


def _writable(workspace: Path, path: str, hidden: Iterable[Path] = ()) -> Path:
    file = _inside(workspace, path, hidden)
    check_writable(workspace.resolve(), file)
    return file


def _the_one(text: str, old_text: str, new_text: str, path: str) -> tuple[str, str]:
    """`old_text` and `new_text` in the form `text` holds, which must occur exactly once in all.

    One form is `old_text` as given. In a file with \\r\\n line endings, the other has each \\n as \\r\\n, since
    read_file shows lines without their \\r, and `new_text` then gets \\r\\n endings too, whichever it was sent
    with. Both forms are counted together, so a block that the file holds once with \\r\\n and once with \\n
    occurs twice; a match of the first form that is the end of a match of the second is counted once. Text
    spanning a \\n line and a \\r\\n line matches neither.
    """
    forms = [(old_text, new_text)]
    crlf = "\r\n" in text and "\n" in old_text and "\r\n" not in old_text
    if crlf:
        forms.append((old_text.replace("\n", "\r\n"), new_text.replace("\r\n", "\n").replace("\n", "\r\n")))
    counts = [_count(text, old_text, forms[1][0] if crlf else None), *(text.count(old) for old, _ in forms[1:])]
    if sum(counts) == 0:
        raise ValueError(f"old_text occurs nowhere in {path}; read the file and copy the lines exactly")
    if sum(counts) > 1:
        raise ValueError(f"old_text occurs {sum(counts)} times in {path}; add lines around it so it occurs once")
    return forms[counts.index(1)]


def _count(text: str, old: str, crlf_form: str | None) -> int:
    """How often `old` occurs in `text` without overlapping, leaving out each match that is the end of a match
    of `crlf_form` one character earlier: an `old` that starts with \\n, right after the \\r of a \\r\\n."""
    count, start = 0, 0
    while (at := text.find(old, start)) != -1:
        count += not (crlf_form and at and text.startswith(crlf_form, at - 1))
        start = at + len(old)
    return count


def _text(file: Path, path: str) -> str:
    if file.stat().st_size > MAX_FILE:
        raise ValueError(f"{path} is over {MAX_FILE} bytes")
    try:
        return file.read_bytes().decode("utf-8")  # bytes, so line endings stay as they are
    except UnicodeDecodeError:
        raise ValueError(f"{path} is not UTF-8 text") from None


def _source(file: Path, layer) -> Path | None:
    """Where the tools read `file`: the file itself, or where a layer keeps it; None when the layer deleted it."""
    return file if layer is None else layer.source(file)


def _write(file: Path, text: str, before_write: Callable[[Path], None] | None, layer=None) -> None:
    data = text.encode("utf-8")  # first: text the model sent may not encode, and then nothing is saved either
    if before_write is not None:
        before_write(file)
    if layer is None:
        replace_file(file, data)
    else:
        layer.write(file, data)


def _files(start: Path, root: Path, include: str, hidden: Iterable[Path] = (), layer=None):
    """Each file a search reads, as (the path it shows, the path it reads): `_workspace_files`, read through the
    layer as read_file reads them, less those the layer deleted, then the files only the layer holds."""
    if layer is None:
        yield from ((file, file) for file in _workspace_files(start, root, include, hidden))
        return
    seen = set()
    for file in _workspace_files(start, root, include, hidden):
        seen.add(file.resolve())
        if (source := layer.source(file.resolve())) is not None:
            yield file, source
    depth = len(start.relative_to(root).parts)
    for file in sorted(layer.files(start)):
        inner = file.relative_to(root).parts[depth:-1]  # the directories between the start and the file
        if (file not in seen and fnmatch.fnmatch(file.name, include) and not _hidden(file, hidden)
                and SKIPPED.isdisjoint(inner)):
            yield file, layer.source(file)


def _workspace_files(start: Path, root: Path, include: str, hidden: Iterable[Path] = ()):
    """The regular files under `start` in name order, outside SKIPPED and `hidden` directories and inside `root`
    and not `hidden` once resolved; a named pipe or a socket is never opened, as reading one can wait forever."""
    if start.is_file():
        yield start
        return
    for directory, names, files in os.walk(start):
        names[:] = sorted(name for name in names
                          if name not in SKIPPED and not _hidden(Path(directory, name).resolve(), hidden))
        for name in sorted(files):
            file = Path(directory, name)
            if (fnmatch.fnmatch(name, include) and file.is_file() and file.resolve().is_relative_to(root)
                    and not _hidden(file.resolve(), hidden)):
                yield file


def _size(entry: str) -> int:
    """The UTF-8 bytes `entry` takes in a result, with the newline after it."""
    return len(entry.encode("utf-8")) + 1


def _lines(count: int) -> str:
    return f"{count} line" if count == 1 else f"{count} lines"
