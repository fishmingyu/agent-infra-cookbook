# Workspace reference

For the walkthrough, start with [Phase 18: Coding workspace](../phase18-workspace.md).

## File tools

`file_tools(workspace, *, writable=True, before_write=None)` in
[files.py](../../agent/tools/files.py) returns `Tool`s for one workspace
directory, which must exist. A `ValueError` names a workspace that is not a
directory.

| Tool | Arguments | Returns |
| --- | --- | --- |
| `read_file` | `path`, `offset` = 1, `limit` = 200 (at most 2,000) | `N<tab>text` per line; a last line `[the file goes on: read from offset=K]` when more follows |
| `search_files` | `pattern` (a Python regular expression), `path` = `"."`, `include` = `"*"` | `file:N: text` per matching line, at most 100, in name order; a last line when there are more |
| `edit_file` | `path`, `old_text`, `new_text` | `Edited PATH: from line N, A lines replaced by B lines.` |
| `write_file` | `path`, `content` | `Created PATH: N lines.` or `Replaced PATH: N lines.` |

`writable=False` leaves out `edit_file` and `write_file`. Results are text, so
the registry sends them unescaped. Errors reach the model as the registry's
`{"error": {"type", "message"}}`:

| Error | When |
| --- | --- |
| `PermissionError` | the path, once links are resolved, is outside the workspace; a write to a `PROTECTED` path, compared ignoring case |
| `FileNotFoundError` | the file to read or edit does not exist, or what is there to read is not a regular file; the search path does not exist |
| `ValueError` | an argument of the wrong type or range; a file that is not UTF-8 text or over 1 MB to edit, or content over 1 MB to write; something other than a regular file where a write would go, such as a directory or a named pipe; a parent that is a file; `old_text` that occurs nowhere or more than once, with the count; `new_text` equal to `old_text`; an invalid pattern |
| `OSError` | the write itself failed, as on a full disk; the file is as it was |

### Limits

| Constant | Value | Bounds |
| --- | --- | --- |
| `DEFAULT_LIMIT` | 200 | lines a read returns by default |
| `MAX_LIMIT` | 2,000 | lines a read may ask for |
| `MAX_READ` | 64,000 | UTF-8 bytes of lines one read or one search returns: below the registry's default 100,000, so the registry never cuts a result and the offset a read names is true |
| `MAX_LINE` | 2,000 | characters kept of a line, in a read and before a search matches it |
| `MAX_MATCHES` | 100 | lines one search returns |
| `MAX_FILE` | 1,000,000 | bytes of a file to search, edit or write |

A search skips the `SKIPPED` directories (`.git`, `__pycache__`, `node_modules`,
`.venv`), anything that is not a regular file, such as a named pipe that would
make it wait for a writer, files that are not UTF-8 text, and files whose
resolved path is outside the workspace. It numbers lines as `read_file` does,
and checks `cancel_requested()` between files. A registry built with a
`max_result_bytes` below 64,000 can still cut a result.

### Writes keep the file's bytes, whole or not at all

`edit_file` decodes the file's bytes as UTF-8 and writes the result back as
bytes, so line endings and a missing final newline stay as they were.
`old_text` is matched as given first. Only when it occurs nowhere, in a file
with `\r\n` line endings and an `old_text` without one, is it tried again with
each `\n` as `\r\n`, and `new_text` with it; the occurs-once rule applies to the
form that matched. In a file that mixes the two, lines ending either way match.

`replace_file(file, data)` writes for both tools and for a restore: into a new
file beside `file`, named `.tmp-` and a random hex, which is then renamed over
`file`. An existing file keeps its permission bits; a new one gets the default
mode. When the write fails, the new file is removed and `file` is untouched.
Nothing calls `fsync`, so this holds through a crash of the process, not a
power loss.

### Checks before a write

`check_writable(workspace, file)` holds the checks a write makes before any
effect; a restore makes them too. `file` is a path in the resolved workspace
with no link left in it. It raises `PermissionError` when `protected(relative)`
is true: the path is or is under a `PROTECTED` name, compared by `casefold()` on
every system, as macOS and Windows file systems ignore case. It raises
`ValueError` when something other than a regular file is at `file`, or when the
nearest part of its parent that exists is a file, so the parent could not be
created.

### before_write

`before_write(file)` receives the absolute path of each file `edit_file` or
`write_file` is about to write, after every check passed, `check_writable`
included, and before any byte is written or a parent directory is created. An
exception it raises stops the write and becomes the tool's error.
`Checkpoints.save` is one; a hook that logs or refuses writes is another.

## Checkpoints

`Checkpoints(workspace, store)` in [checkpoints.py](../../agent/ext/checkpoints.py)
keeps numbered checkpoints in `store`, which must be outside the workspace and
must not contain it. One process owns a store; its threads may call the
methods at once, and they take turns on a lock.

| Method | Does |
| --- | --- |
| `mark(label="")` | opens checkpoint N + 1 and returns N + 1 |
| `save(file)` | copies `file` into the open checkpoint the first time it sees it there; opens checkpoint 1 when none is open; `ValueError` for something other than a regular file |
| `history()` | `[{"number", "label", "files"}]`, oldest first, files sorted |
| `restore(number)` | puts back the files changed since checkpoint `number` opened and returns their paths; `ValueError` for an unknown number; `ValueError` or `PermissionError`, before anything is restored, for an entry that fails the restore checks |

### Store layout

```text
store/
  1/manifest.json   {"label": "...", "files": {"report_export.py": "3f9c...", "notes.md": null}}
  1/3f9c...         the bytes report_export.py held before its first change
  2/manifest.json
```

A file's entry is the name of its copy, a random hex, or `null` when the file
did not exist and a restore deletes it. A file is entered under its path as its
directories list it: a part spelled in another case is looked up in its
directory and, when it names the same file, spelled as listed. So `a.py` and
`A.py` are one entry on a case-insensitive file system and two on a
case-sensitive one.

`mark()` builds a checkpoint as `.open-` and a random hex and renames it into
place with its manifest. `save()` writes the copy before it replaces the
manifest whole, through a temporary file of its own, so a crash leaves either
the old manifest or the new one, and every copy a manifest names exists. A
checkpoint is a directory named by a plain number that holds a manifest;
anything else in the store is ignored.

### Restore checks

The store is a file the runtime reads back, and a command may have changed
the workspace since a save. Before restoring anything, `restore` checks every
entry of every checkpoint it will apply:

- A name must be a relative path without `..`.
- No part of it may be a link now. A directory a command replaced with a link
  to `.git`, or a file replaced with a link to another file, refuses the
  restore: nothing is written or deleted through a link.
- An entry with a copy must pass `check_writable`.
- An entry saved as `null` must not be `PROTECTED`, and what is there, if
  anything, must be a regular file. When a part of its parent is a file, the
  path cannot exist and there is nothing to delete.

### Restore order

`restore(n)` walks checkpoints from the newest down to `n`, writing each saved
copy and deleting each file saved as `null`, so the oldest copy of each file,
the one in the earliest checkpoint at or after `n`, is written last. It then
removes the checkpoints after `n`, newest first, each renamed to `.trash-N-` and
a random hex before it is deleted, and removes any `.trash-` an earlier restore
left. Checkpoint `n` stays and stays open. A restore stopped at any point can be
run again with the same result, because the checkpoints it leaves are the
older ones.

## Example and tests

[50_workspace.py](../../examples/50_workspace.py) runs the whole path offline.
[test_files.py](../../tests/test_files.py) and
[test_checkpoints.py](../../tests/test_checkpoints.py) pin the tools and the
checkpoints through their public interfaces.
