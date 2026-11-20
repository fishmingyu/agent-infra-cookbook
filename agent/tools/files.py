"""Tools that read, search and change the files of one workspace: what a coding agent needs besides run_command.

A path the model gives is read relative to the workspace, with symbolic links resolved, and one that leads
out of it is refused. Writes also refuse the PROTECTED paths that a sandboxed command may not write, such
as .git and shell profiles, because something outside the workspace runs them. An edit replaces one exact
string, so the model sends only the lines it changes; text that occurs nowhere, or more than once, is
refused with the number of matches. Every result is bounded: a read returns at most `MAX_READ` characters
of numbered lines and says where the next ones start, and a search at most `MAX_MATCHES` lines.
"""

import fnmatch
import io
import os
import re
from pathlib import Path
from typing import Callable

from agent.tools.registry import Tool, cancel_requested
from agent.tools.shell.sandbox import PROTECTED

DEFAULT_LIMIT = 200  # lines a read returns unless it asks for another number
MAX_LIMIT = 2_000  # lines one read may ask for
MAX_READ = 64_000  # characters of numbered lines one read returns, as get_text keeps 64 KB
MAX_LINE = 2_000  # characters kept of one line, in a read and before a search matches it
MAX_MATCHES = 100  # lines one search returns
MAX_FILE = 1_000_000  # bytes: a larger file is not searched, edited or written
SKIPPED = {".git", "__pycache__", "node_modules", ".venv"}  # directories a search does not enter


def read(workspace: Path, path: str, offset: int = 1, limit: int = DEFAULT_LIMIT) -> str:
    """Lines `offset` to `offset + limit - 1` of a UTF-8 file, each as "N<tab>text".

    A line longer than MAX_LINE is cut, and when the file goes on past what is returned, a last line says
    which offset reads the next part. Raises ValueError for bad arguments or a file that is not UTF-8 text,
    FileNotFoundError for a missing file and PermissionError for a path outside the workspace.
    """
    if type(offset) is not int or offset < 1:
        raise ValueError("offset must be a line number, counting from 1")
    if type(limit) is not int or not 1 <= limit <= MAX_LIMIT:
        raise ValueError(f"limit must be a number of lines from 1 to {MAX_LIMIT}")
    file = _inside(workspace, path)
    if not file.is_file():
        raise FileNotFoundError(f"{path} is not a file in the workspace")
    shown, size, number, more = [], 0, 0, False
    try:
        with file.open(encoding="utf-8", newline="") as lines:
            for number, line in enumerate(lines, 1):
                if number < offset:
                    continue
                line = line.rstrip("\r\n")
                if len(line) > MAX_LINE:
                    line = line[:MAX_LINE] + f" [... {len(line) - MAX_LINE} characters cut]"
                entry = f"{number}\t{line}"
                if len(shown) == limit or size + len(entry) > MAX_READ:
                    more = True
                    break
                shown.append(entry)
                size += len(entry) + 1
    except UnicodeDecodeError:
        raise ValueError(f"{path} is not UTF-8 text") from None
    if not shown:
        return f"{path} is empty." if number == 0 else f"{path} has {number} lines; offset {offset} is past the end."
    if more:
        shown.append(f"[the file goes on: read from offset={offset + len(shown)}]")
    return "\n".join(shown)


def search(workspace: Path, pattern: str, path: str = ".", include: str = "*") -> str:
    """Each line matching the regular expression `pattern`, as "file:N: text", in files under `path`.

    Only file names matching the glob `include` are searched; files in SKIPPED directories, files over
    MAX_FILE bytes and files that are not UTF-8 text are skipped. At most MAX_MATCHES lines return; a last
    line says when there were more. Python's `re` has no time limit, so a pattern with nested repetition can
    run long; lines are cut to MAX_LINE characters before matching, which bounds that but does not remove it.
    """
    if not isinstance(pattern, str) or not pattern:
        raise ValueError("pattern must be a nonempty regular expression")
    if not isinstance(include, str) or not include:
        raise ValueError("include must be a file name pattern, such as *.py")
    try:
        expression = re.compile(pattern)
    except re.error as error:
        raise ValueError(f"pattern is not a regular expression: {error}") from None
    start, root = _inside(workspace, path), workspace.resolve()
    if not start.exists():
        raise FileNotFoundError(f"{path} does not exist in the workspace")
    matches, searched, more = [], 0, False
    for file in _files(start, root, include):
        if cancel_requested():
            break
        try:
            if file.stat().st_size > MAX_FILE:
                continue
            text = file.read_bytes().decode("utf-8")
        except (OSError, UnicodeDecodeError):
            continue
        searched += 1
        for number, line in enumerate(io.StringIO(text, newline=""), 1):  # numbered as read_file numbers them
            line = line.rstrip("\r\n")
            if expression.search(line[:MAX_LINE]):
                if len(matches) == MAX_MATCHES:
                    more = True
                    break
                matches.append(f"{file.relative_to(root).as_posix()}:{number}: {line.strip()[:200]}")
        if more:
            break
    if not matches:
        return f"No line matches {pattern!r} in the {searched} files searched under {path}."
    if more:
        matches.append(f"[{MAX_MATCHES} lines shown and there are more: narrow the pattern, path or include]")
    return "\n".join(matches)


def edit(workspace: Path, path: str, old_text: str, new_text: str,
         before_write: Callable[[Path], None] | None = None) -> str:
    """Replace the one occurrence of `old_text` in a file with `new_text`, and say which lines changed.

    `before_write(file)` is called with the absolute path just before the file is written; if it raises,
    the file is left as it was. Raises ValueError when `old_text` occurs nowhere or more than once, naming
    the number of matches, and PermissionError for a path outside the workspace or a PROTECTED one.
    """
    if not isinstance(old_text, str) or not old_text:
        raise ValueError("old_text must be the nonempty text to replace, copied from the file")
    if not isinstance(new_text, str):
        raise ValueError("new_text must be a string")
    if old_text == new_text:
        raise ValueError("new_text is the same as old_text, so nothing would change")
    file = _writable(workspace, path)
    if not file.is_file():
        raise FileNotFoundError(f"{path} does not exist; create it with write_file")
    text = _text(file, path)
    if "\r\n" in text and "\r\n" not in old_text:  # read_file shows lines without their \r
        old_text, new_text = old_text.replace("\n", "\r\n"), new_text.replace("\n", "\r\n")
    count = text.count(old_text)
    if count == 0:
        raise ValueError(f"old_text occurs nowhere in {path}; read the file and copy the lines exactly")
    if count > 1:
        raise ValueError(f"old_text occurs {count} times in {path}; add lines around it so it occurs once")
    line = text.count("\n", 0, text.index(old_text)) + 1
    _write(file, text.replace(old_text, new_text, 1), before_write)
    old, new = max(1, len(old_text.splitlines())), len(new_text.splitlines())
    return f"Edited {path}: from line {line}, {_lines(old)} replaced by {_lines(new)}."


def write(workspace: Path, path: str, content: str, before_write: Callable[[Path], None] | None = None) -> str:
    """Create a file, or replace all of one, with `content`; parent directories are created.

    `before_write` is called as in `edit`. Raises PermissionError for a path outside the workspace or a
    PROTECTED one, and ValueError for content over MAX_FILE bytes or a path that is a directory.
    """
    if not isinstance(content, str):
        raise ValueError("content must be a string")
    if len(content.encode("utf-8")) > MAX_FILE:
        raise ValueError(f"content is over {MAX_FILE} bytes")
    file = _writable(workspace, path)
    if file.is_dir():
        raise ValueError(f"{path} is a directory")
    existed = file.exists()
    _write(file, content, before_write)
    return f"{'Replaced' if existed else 'Created'} {path}: {_lines(len(content.splitlines()))}."


def file_tools(workspace: Path, *, writable: bool = True,
               before_write: Callable[[Path], None] | None = None) -> list[Tool]:
    """read_file and search_files over `workspace`, and with `writable` also edit_file and write_file.

    `before_write(file)` sees each file before a tool creates or changes it, as a `Checkpoints` saves it.
    None of the tools needs approval; to ask before writes, replace a tool with `needs_approval=True`.
    """
    workspace = Path(workspace).resolve()
    if not workspace.is_dir():
        raise ValueError(f"workspace {workspace} is not a directory")

    def read_file(path: str, offset: int = 1, limit: int = DEFAULT_LIMIT) -> str:
        return read(workspace, path, offset, limit)

    def search_files(pattern: str, path: str = ".", include: str = "*") -> str:
        return search(workspace, pattern, path, include)

    def edit_file(path: str, old_text: str, new_text: str) -> str:
        return edit(workspace, path, old_text, new_text, before_write)

    def write_file(path: str, content: str) -> str:
        return write(workspace, path, content, before_write)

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


def _object(required: list[str], **properties) -> dict:
    return {"type": "object", "properties": properties, "required": required, "additionalProperties": False}


def _inside(workspace: Path, path: str) -> Path:
    """The absolute file `path` names in `workspace`; PermissionError when it leads out of it."""
    if not isinstance(path, str) or not path.strip() or "\0" in path:
        raise ValueError("path must be a nonempty string")
    root = workspace.resolve()
    file = (root / path).resolve()
    if not file.is_relative_to(root):
        raise PermissionError(f"{path} is outside the workspace; give a path inside it")
    return file


def _writable(workspace: Path, path: str) -> Path:
    file = _inside(workspace, path)
    relative = file.relative_to(workspace.resolve()).as_posix()
    if any(relative == name or relative.startswith(name + "/") for name in PROTECTED):
        raise PermissionError(f"{path} is protected: something outside the workspace runs or loads it")
    return file


def _text(file: Path, path: str) -> str:
    if file.stat().st_size > MAX_FILE:
        raise ValueError(f"{path} is over {MAX_FILE} bytes")
    try:
        return file.read_bytes().decode("utf-8")  # bytes, so line endings stay as they are
    except UnicodeDecodeError:
        raise ValueError(f"{path} is not UTF-8 text") from None


def _write(file: Path, text: str, before_write: Callable[[Path], None] | None) -> None:
    data = text.encode("utf-8")  # first: text the model sent may not encode, and then nothing is saved either
    if before_write is not None:
        before_write(file)
    file.parent.mkdir(parents=True, exist_ok=True)
    file.write_bytes(data)


def _files(start: Path, root: Path, include: str):
    """The files under `start` in name order, outside SKIPPED directories and inside `root` once resolved."""
    if start.is_file():
        yield start
        return
    for directory, names, files in os.walk(start):
        names[:] = sorted(name for name in names if name not in SKIPPED)
        for name in sorted(files):
            file = Path(directory, name)
            if fnmatch.fnmatch(name, include) and file.resolve().is_relative_to(root):
                yield file


def _lines(count: int) -> str:
    return f"{count} line" if count == 1 else f"{count} lines"
