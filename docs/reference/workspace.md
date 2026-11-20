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
| `search_files` | `pattern` (a Python regular expression), `path` = `"."`, `include` = `"*"` | `file:N: text` per matching line, at most 100, in name order |
| `edit_file` | `path`, `old_text`, `new_text` | `Edited PATH: from line N, A lines replaced by B lines.` |
| `write_file` | `path`, `content` | `Created PATH: N lines.` or `Replaced PATH: N lines.` |

`writable=False` leaves out `edit_file` and `write_file`. Results are text, so
the registry sends them unescaped. Errors reach the model as the registry's
`{"error": {"type", "message"}}`:

| Error | When |
| --- | --- |
| `PermissionError` | the path, once links are resolved, is outside the workspace; a write to a `PROTECTED` path |
| `FileNotFoundError` | the file to read or edit does not exist; the search path does not exist |
| `ValueError` | an argument of the wrong type or range; a file that is not UTF-8 text or over 1 MB to edit, or content over 1 MB to write; `old_text` that occurs nowhere or more than once, with the count; `new_text` equal to `old_text`; an invalid pattern |

### Limits

| Constant | Value | Bounds |
| --- | --- | --- |
| `DEFAULT_LIMIT` | 200 | lines a read returns by default |
| `MAX_LIMIT` | 2,000 | lines a read may ask for |
| `MAX_READ` | 64,000 | characters of numbered lines one read returns |
| `MAX_LINE` | 2,000 | characters kept of a line, in a read and before a search matches it |
| `MAX_MATCHES` | 100 | lines one search returns |
| `MAX_FILE` | 1,000,000 | bytes of a file to search, edit or write |

A search skips the `SKIPPED` directories (`.git`, `__pycache__`, `node_modules`,
`.venv`), files that are not UTF-8 text, and files whose resolved path is
outside the workspace. It checks `cancel_requested()` between files.

### Edits keep the file's bytes

`edit_file` decodes the file's bytes as UTF-8 and writes the result back as
bytes, so line endings and a missing final newline stay as they were. When the
file has `\r\n` and `old_text` does not, both texts are written with `\r\n`
before matching, because `read_file` shows lines without their `\r`.

### before_write

`before_write(file)` receives the absolute path of each file `edit_file` or
`write_file` is about to write, after every check passed and before any byte
is written, and before a new file's parent directories are created. An exception
it raises stops the write and becomes the tool's error. `Checkpoints.save` is
one; a hook that logs or refuses writes is another.

## Checkpoints

`Checkpoints(workspace, store)` in [checkpoints.py](../../agent/ext/checkpoints.py)
keeps numbered checkpoints in `store`, which must be outside the workspace and
must not contain it.

| Method | Does |
| --- | --- |
| `mark(label="")` | opens checkpoint N + 1 and returns N + 1 |
| `save(file)` | copies `file` into the open checkpoint the first time it sees it there; opens checkpoint 1 when none is open |
| `history()` | `[{"number", "label", "files"}]`, oldest first, files sorted |
| `restore(number)` | puts back the files changed since checkpoint `number` opened and returns their paths; `ValueError` for an unknown number |

### Store layout

```text
store/
  1/manifest.json   {"label": "...", "files": {"report_export.py": "0", "notes.md": null}}
  1/0               the bytes report_export.py held before its first change
  2/manifest.json
```

A file's entry is the name of its copy, or `null` when the file did not exist
and a restore deletes it. `mark()` builds a checkpoint as `.N` and renames it
into place, and `save()` writes the copy before it replaces the manifest whole,
so a crash leaves either the old manifest or the new one, and every copy a
manifest names exists. Paths in a manifest are read back as files: one that
leads out of the workspace is refused before anything is restored.

### Restore order

`restore(n)` walks checkpoints from the newest down to `n`, writing each saved
copy and deleting each file saved as `null`, so the oldest copy of each file,
the one in the earliest checkpoint at or after `n`, is written last. It then
removes the checkpoints after `n`. Checkpoint `n` stays and stays open. A
restore interrupted part way can be run again with the same result.

## Example and tests

[50_workspace.py](../../examples/50_workspace.py) runs the whole path offline.
[test_files.py](../../tests/test_files.py) and
[test_checkpoints.py](../../tests/test_checkpoints.py) pin the tools and the
checkpoints through their public interfaces.
