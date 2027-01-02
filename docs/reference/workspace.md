# Workspace reference

For the walkthrough, start with [Coding workspace](../phase18-workspace.md).

## File tools

`file_tools(workspace, *, writable=True, before_write=None, hidden=(), layer=None)` in
[files.py](../../agent/tools/files.py) returns `Tool`s for one workspace
directory, which must exist. `hidden` holds absolute paths that no tool reads,
searches or changes, such as a sandbox `Policy`'s `deny_read`. A `ValueError`
names a workspace that is not a directory or a hidden path that is not
absolute. `layer` keeps the tools' writes out of the workspace; see
[Layers](#layers).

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
| `PermissionError` | the path, once links are resolved, is outside the workspace, or is or is under a `hidden` path, compared ignoring case; a write to a `PROTECTED` path, compared ignoring case, or to where a `PROTECTED` link leads; an edit or overwrite of a file the process may not write, such as one with mode `0444` |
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
make it wait for a writer, files that are not UTF-8 text, files whose
resolved path is outside the workspace, and `hidden` files and directories. It numbers lines as `read_file` does,
and checks `cancel_requested()` between files. A registry built with a
`max_result_bytes` below 64,000 can still cut a result.

### Writes keep the file's bytes, whole or not at all

`edit_file` decodes the file's bytes as UTF-8 and writes the result back as
bytes, so line endings and a missing final newline stay as they were.
In a file with `\r\n` line endings and an `old_text` with `\n` but no `\r\n`,
`old_text` has two forms: as given, and with each `\n` as `\r\n` (`new_text`
changes with it, and a `\r\n` already in `new_text` stays one). The occurrences
of both forms are counted together, and the total must be exactly one; the error
names the total.

A match as given that starts with `\n` right after a `\r` is counted once when
the other form matches from that `\r`: in `a = 1\r\nb = 2\r\n`, `\nb = 2` occurs
once. So in `if x:\r\n    go()\r\nif x:\n    go()\n`, which `read_file` shows as
the same two lines twice, `if x:\n    go()` occurs 2 times. Text that spans a
line ending in `\n` and a line ending in `\r\n` matches in neither form: in
`a\r\nb\nc\r\n`, `a\nb\nc` occurs nowhere, while `b\nc` and `a\nb` each occur
once.

`replace_file(file, data)` writes for both tools and for a restore: into a new
file beside `file`, named `.tmp-` and a random hex, which is then renamed over
`file`. An existing file keeps its permission bits; a new one gets the default
mode. When the write fails, the new file is removed and `file` is untouched.
Nothing calls `fsync`, so this holds through a crash of the process, not a
power loss.

### Checks before a write

`check_writable(workspace, file, kind=path_kind)` holds the checks a write
makes before any effect; a restore makes them too. `file` is a path in the
resolved workspace with no link left in it. It raises:

- `PermissionError` when `protected(relative)` is true: the path is or is under a
  `PROTECTED` name, compared by `casefold()` on every system, as macOS and Windows
  file systems ignore case;
- `PermissionError` when the path is or is under where a `PROTECTED` path of the
  workspace leads once its links are resolved, so with `.git -> repo-git`,
  `repo-git/hooks/pre-commit` is refused as `.git/hooks/pre-commit` is. This and the
  check above are `protected_path(workspace, file)`, which a restore also asks before
  it deletes a file;
- `PermissionError` for a file the process may not write (`os.access(file, os.W_OK)`):
  a rename over the file would not ask its own permission, so this keeps a read-only
  file read-only;
- `ValueError` when something other than a regular file is at `file`, or when the
  nearest part of its parent that exists is a file, so the parent could not be created.

`path_kind(path)` says what is at a path without following a link: `"dir"`,
`"file"` for a regular file, `"other"` for a link, pipe or device, or `None`.
A restore passes its own `kind`, which answers for the paths its earlier steps
will have deleted or created.

### before_write

`before_write(file)` receives the absolute path of each file `edit_file` or
`write_file` is about to write, after every check passed, `check_writable`
included, and before any byte is written or a parent directory is created. An
exception it raises stops the write and becomes the tool's error.
`Checkpoints.save` is one; a hook that logs or refuses writes is another.

## Checkpoints

`Checkpoints(workspace, store)` in [checkpoints.py](../../agent/ext/workspace/checkpoints.py)
keeps numbered checkpoints in `store`, which must be outside the workspace and
must not contain it. One process owns a store. Its threads, and any number of
`Checkpoints` objects on the same store, may call the methods at once: they take
turns on one lock per resolved store path.

The store must also sit where commands cannot write. A restore puts back what
the store holds, and a command that could write it could plant a manifest and a
copy of its own. Bubblewrap and Docker give commands a fresh `/tmp`, but Seatbelt
lets them write the temporary directories even under a read-only `Policy`, so a
store there needs `Policy(..., deny_read=(store,))`, as
[50_workspace.py](../../examples/50_workspace.py) passes whenever a sandbox runs
its commands.

| Method | Does |
| --- | --- |
| `mark(label="")` | opens checkpoint N + 1 and returns N + 1 |
| `save(file)` | copies `file` into the open checkpoint the first time it sees it there; opens the next checkpoint when none is open; `ValueError` for something other than a regular file |
| `close()` | closes the open checkpoint with a digest of what each saved file holds; does nothing when none is open |
| `history()` | `[{"number", "label", "files"}]`, oldest first, files sorted |
| `kept(number)` | the files saved since checkpoint `number` opened that a restore to it leaves with [a person's change](#what-a-person-changed) in them, sorted; `ValueError` for an unknown number |
| `restore(number)` | puts back the files changed since checkpoint `number` opened, but for those, and returns the paths it wrote or deleted; `ValueError` for an unknown number; `ValueError` or `PermissionError`, before anything is restored, for an entry that fails the restore checks |

### Store layout

```text
store/
  1/manifest.json   {"label": "...", "files": {"report_export.py": "3f9c...", "notes.md": null},
                     "changed": [], "after": {"report_export.py": ["a41b..."], "notes.md": ["77e0..."]}}
  1/3f9c...         the bytes report_export.py held before its first change
  2/manifest.json
```

A file's entry is the name of its copy, 32 lowercase hex digits, or `null` when
the file did not exist and a restore deletes it. A file is entered under its path as its
directories list it: a part spelled in another case is looked up in its
directory and, when it names the same file, spelled as listed. So `a.py` and
`A.py` are one entry on a case-insensitive file system and two on a
case-sensitive one.

`changed` names the files a person changed before the checkpoint opened; their copies
are made as it opens, and one that cannot be read has none. `after`, which only a
closed checkpoint has, says what was left in each file saved in any checkpoint: the
SHA-256 of its bytes, `null` for no file, or a word for anything else, such as `"dir"`.
A manifest without either, as older stores hold, noted nothing. [A restore](#what-a-person-changed)
adds `kept`, and `borrowed` while it is under way.

`mark()` builds a checkpoint as `.open-` and a random hex and renames it into
place with its manifest. `save()` writes the copy before it replaces the
manifest whole, through a temporary file of its own, so a crash leaves either
the old manifest or the new one, and every copy a manifest names exists. A
checkpoint is a directory, not a link, named by a plain number and holding a
manifest; anything else in the store is ignored.

### Restore checks

The store is a file the runtime reads back, and a command may have changed
the workspace since a save. Before restoring anything, `restore` plans every
step, in the order it will take them, and checks each:

- A name must be a relative path without `..`.
- No part of it may be a link now. A directory a command replaced with a link
  to `.git`, or a file replaced with a link to another file, refuses the
  restore: nothing is written or deleted through a link.
- A copy must be one `save` could have made: 32 lowercase hex digits naming a
  regular file, not a link, directly in its checkpoint's directory. An absolute
  path, a path with `..` or a missing copy refuses the restore, so it never reads
  a file outside the store.
- An entry with a copy must pass `check_writable`, against the workspace as the
  steps before it will have left it: a step that deletes the file `d` makes `d/x`
  writable. A file that already holds the copy's bytes takes no step, so a read-only
  one is no obstacle.
- An entry saved as `null` must not be protected (`protected_path`, so neither
  a `PROTECTED` name nor where a `PROTECTED` link leads), and what is there must not
  be a pipe, socket or device. A regular file there is deleted; a directory
  stays, as directories the tools created do. When a part of its parent is a
  file, the path cannot exist and there is nothing to delete.

### Restore order

`restore(n)` takes one copy for each file saved at or after `n`: the oldest, since the
file held that as `n` opened. It deletes the files saved as `null`, writes the others,
then removes the checkpoints after `n`, oldest first, each renamed to `.trash-N-` and a
random hex before it is deleted, and removes any `.trash-` an earlier restore left.

Before its first step it copies what it takes from later checkpoints into `n`, naming
those files there as `borrowed`, and only its last write drops them again. So every
checkpoint still listed has the copies it needs at any moment, and a restore stopped at
any point can be run again with the same result.

Checkpoint `n` stays. It is open if the last one was, as in an app that never calls
`close()`: changes after the restore are then saved in `n`. Otherwise it is closed, with
the files as they are again, and the next change opens a new one.

### What a person changed

A checkpoint is open from `mark()`, or from the first `save()` when none is open, to
`close()`, which the app calls as the run ends. What changes in between counts as the
run's, a command's writes and a person's alike. What a saved file holds after that is
compared with the digest noted as the checkpoint closed, and a difference is a
person's change:

- Found as the next checkpoint opens, it is listed there as `changed`, and the file is
  copied, since a command of the next run may undo it and no tool would have saved it. A
  restore to an earlier checkpoint puts that copy back and takes no older one.
- Found by a restore, the file is left as it is, or left away when the person deleted
  it. Checkpoint `n` takes over its copy and its digest, so once the file holds again
  what the run left, the same restore puts it back.

`kept` in checkpoint `n` lists the files whose copy there is a person's later change, so
that no restore to an earlier checkpoint undoes them either.

The steps of a restore change what the files hold, and must not be taken for a person's
change when it is stopped and run again. So before the first step, `after` in `n` and in
the last checkpoint lists for each file both what was left there and what the restore
puts there. The last checkpoint is the last to be deleted, and what a person changes
before the restore is run again still differs from both, so it is kept.

While the last checkpoint is open there is no digest to compare with, and a restore puts
back every file it has a copy of. An app that never calls `close()` has that throughout.
After a crash, `close()` as the app starts takes the files as they are then for the run's.

## Layers

`file_tools(..., layer=...)` puts a layer between the tools and the workspace's
bytes. Every path is checked against the workspace exactly as without one; the
layer decides only where the bytes are:

| Called | With | Returns |
| --- | --- | --- |
| `layer.source(file)` | the absolute workspace path a read, an edit or a search's start resolved to | the path to read it from, or `None` when the layer deleted it |
| `layer.write(file, data)` | the path an edit or a write is about to write, after `before_write`, and its new bytes | nothing: it keeps them in place of the file |
| `layer.files(start)` | a search's start | the workspace paths of the files the layer holds under it |

A search reads the workspace's files through `source`, leaves out those it
returns `None` for, then reads the files only the layer holds, in name order.

`Overlay(workspace, store)` in [overlay.py](../../agent/ext/workspace/overlay.py) is the
layer this runtime has. `store` must be outside the workspace and must not
contain it. One process owns a store; its threads, and any number of `Overlay`
objects on that store, may call the methods at once: they take turns on one lock
per resolved store path and share one manifest.

| Method | Does |
| --- | --- |
| `source(file)` | the copy in the upper layer when the manifest names one, `None` for a deleted file, else `file` |
| `write(file, data)` | writes the copy, then names the file in the manifest, with the SHA-256 of the workspace's file the first time (`null` when there is none); `ValueError` when the upper layer holds a directory there |
| `files(start)` | the files the upper layer holds at or under `start` |
| `delete(path)` | resolves `path` as the tools do, then leaves a whiteout for a workspace file, or drops a file only the layer held from the manifest; `FileNotFoundError` when neither has it |
| `diff()` | `[{"path", "change"}]` in path order, `change` being `"added"`, `"modified"` or `"deleted"`; a copy with the workspace file's bytes is no change |
| `commit()` | writes each copy down and removes each deleted file, empties the layer and returns the paths this call wrote or removed; `ValueError` or `PermissionError`, before anything is written, for a change that fails the commit checks |
| `discard()` | empties the layer and returns the paths it changed; the workspace is not touched |

### Store layout

```text
store/
  layer.json      {"base": {"july_report.csv": "9f2c...", "drafts/summary.md": null}, "deleted": ["notes.md"]}
  upper/july_report.csv
  upper/drafts/summary.md
```

`base` names every file the layer has written or deleted, with the digest its
workspace file had the first time. A copy under `upper/` counts only while
`base` names it. `write` puts the copy in place first and then replaces the
manifest whole, through a temporary file, so a write that fails, or a crash,
leaves the layer as it was before it: a deleted file stays deleted. `commit()`
and `discard()` empty the manifest first, then rename `upper/` to `.trash-` and
a random hex and delete it.

Writes, commits and discards hold the store's lock throughout, so an edit never
lands between a commit's check and its clearing. The first `Overlay` on a store
in a process reads the manifest, and every write keeps it in memory too; an
`Overlay` in a new process sees the layer an earlier one left.

A name is the file's path in the workspace, links resolved. On a file system
that ignores case, a spelling in another case of a name the manifest has, which
names the same file, is taken as that name, so `Report.csv` reads the copy
`report.csv` has.

### Commit checks

The manifest is a file the runtime reads back, and the workspace may have
changed since the layer copied a file: a command, the person or another program
can write it. Before writing anything, `commit()` checks every change:

- A name must be a relative path without `..`, and no part of it may be a link
  now.
- The workspace's file must hold what it held when the layer first wrote or
  deleted it, or already hold the copy, or, for a deletion, be gone. Anything
  else refuses the commit with `ValueError`, so a change made under the layer
  after its first write is never overwritten unseen. A change made between an
  edit's read and its first write is the race the tools have without a layer.
- A copy must pass `check_writable`. A deletion must find a regular file or
  nothing there, and must not be `protected_path`.

Then each copy replaces its file through `replace_file` and each deleted file is
removed. A commit stopped part way can be run again: what it already wrote
holds its copy, is no longer a change, and is not in the paths the second call
returns.

### What a layer does not cover

`run_command` runs in the workspace itself. A command reads the workspace's
files, not the layer's copies, and its writes land at once, in no `diff()`, and
no `discard()` undoes them. Commands would see the merged view only if the
sandbox mounted it with overlayfs, as bubblewrap's `--overlay-src` and
`--overlay` options do from release 0.11, with whiteouts in the kernel's form,
a character device, rather than this manifest's list. This runtime does not.

The command of a [done check](verification.md) reads the workspace as well, so
the check of an agent that writes to a layer has to
[call `commit()` first](../phase28-done-check.md#an-answer-that-claims-nothing).

[Checkpoints](#checkpoints) do not cover a layer. `before_write` runs before a
write into one too, so `save` copies the workspace's file, which that write does
not change. `restore` then puts the same file back and returns its path, and the
tools still read the layer's copy. `discard()` drops what they wrote there.

## Example and tests

[50_workspace.py](../../examples/50_workspace.py) runs the whole path offline,
and [59_workspace_layers.py](../../examples/59_workspace_layers.py) the same
tools over a layer. [test_files.py](../../tests/test_files.py),
[test_checkpoints.py](../../tests/test_checkpoints.py) and
[test_overlay.py](../../tests/test_overlay.py) pin the tools, the checkpoints
and the layer through their public interfaces.
