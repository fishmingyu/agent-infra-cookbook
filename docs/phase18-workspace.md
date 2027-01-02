# Coding workspace

Read and change a project's files in small, checked steps, test each change, and keep a way back.

## The question

The report assistant's export module adds up every expense but the first. A
coding agent has to find the function, read the lines around it, change one
expression and show that the tests pass. Which tools does it need besides
`run_command`, what does each one send to the model, and how does a person undo
a change that turned out wrong?

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.50_workspace
```

```text
you: The report total leaves out the first expense. Fix report_export.py and run the tests.
checkpoint 1 opened
[tool] run_command {"command": "python3 -B -m unittest -q"}
  -> exit code 1
[tool] search_files {"pattern": "def total", "include": "*.py"}
  -> report_export.py:4: def total(expenses):
[tool] read_file {"path": "report_export.py", "offset": 4, "limit": 2}
  -> 4	def total(expenses):
     5	    return sum(expense["amount"] for expense in expenses[1:])
     [the file goes on: read from offset=6]
[tool] edit_file {"path": "report_export.py", "old_text": "expenses[1:]", "new_text": "expenses"}
  -> {"error": {"type": "ValueError", "message": "old_text occurs 2 times in report_export.py; add lines around it so it occurs once"}}
[tool] edit_file {"path": "report_export.py", "old_text": "for expense in expenses[1:])", "new_text": "for expense in expenses)"}
  -> Edited report_export.py: from line 5, 1 line replaced by 1 line.
[tool] run_command {"command": "python3 -B -m unittest -q"}
  -> exit code 0
answer: total() began at the second expense. It now adds every one, and the tests pass.
checkpoint 1: report_export.py saved
restored: report_export.py
line 5 again: return sum(expense["amount"] for expense in expenses[1:])
```

Scripted replies stand in for the model, so the run shows the harness, not a
model's skill. The tests run before anything changes, and their failure names
the total, which the search then finds. The first edit names `expenses[1:]`,
which `total()` and `reminders()` both hold, so it is refused and nothing is
written; the second names more of line 5. The tests are real: `run_command`
runs them in the temporary workspace, they fail before the edit and pass after
it. By default they run in bubblewrap or Seatbelt, whichever the machine has,
without asking. Where neither is available, or with `--sandbox none`, they run
without a sandbox, and the approve callback allows only the test command.

The model ran these tests because it was asked to. With a
[done check](phase28-done-check.md) the runtime runs them itself on every
final answer, and sends it back when they fail, for a few rounds at most.

## How it works

### Paths stay in the workspace

`file_tools(workspace)` builds four tools: `read_file`, `search_files`,
`edit_file` and `write_file`. Every path the model gives is read relative to
the workspace, with symbolic links resolved, so `../secret.txt`, an absolute
path or a link that points out are all refused with a `PermissionError` the
model can read. The tools also refuse:

- a write to a path a sandboxed command may not write: `.git`, shell profiles,
  agent configuration and the output `run_command` saves, the `PROTECTED` list of
  [sandbox.py](../agent/tools/shell/sandbox.py). Something outside the workspace runs, loads or
  writes those files, so writing one would reach past it.
  Where a `PROTECTED` path is a link, such as `.git -> repo-git`, what it leads to is
  refused too, since what runs or loads the path reads that through the link. The names are
  compared ignoring case on every system, because macOS and Windows file systems ignore
  it: `.GIT/config` is `.git/config` there;
- a read or a write of what is not a regular file, such as a named pipe, which would make
  it wait forever;
- a write, before it starts, when a part of its parent is a file, or when the file is
  read-only to the process, such as mode `0444`.

These are the checks at "a tool reaching the world", in the
[table of where checks belong](design.md#where-checks-belong); they sit in
`check_writable`, which the tools and a restore share.

A sandbox `Policy` can hide paths inside the workspace from commands with
`deny_read`, such as a `.env` file. Pass the same paths as
`file_tools(workspace, hidden=policy.deny_read)` and the tools keep out of them
too: a read, an edit or a write there, or through a link that leads there, is
refused with a `PermissionError`, and a search skips them.

### Read a range, not the whole file

`read_file` returns numbered lines, 200 from `offset` unless the model passes
`limit`. A line longer than 2,000 characters is cut, and a read stops at 64,000
bytes of UTF-8, below the registry's 100,000-byte limit, so the registry never
cuts a read in the middle. When the file goes on, the last line says where:
`[the file goes on: read from offset=6]`. The model reads the two lines it
needs, and the next request carries those two lines instead of the module.

`search_files` returns `file:line: text` for each matching line, at most 100,
in name order, within the same 64,000 bytes. It skips `.git`, `__pycache__`,
`node_modules` and `.venv`, anything that is not a regular file, files over 1 MB
and files that are not UTF-8 text. A search is how the model finds
where to read; it costs one line per match, not a file per guess.

### Edit by exact replacement

`edit_file` takes `old_text` and `new_text`. `old_text` must occur exactly once:
when it occurs nowhere, or twice, nothing is written and the model is told how
many times it occurs, so it can copy the lines again or add the lines around
them. The model sends only the text that changes, not the file. A whole-file
rewrite would put every line into the model's output, and any line it got
wrong would change the file silently; a replacement that must match exactly
changes one place or none.

The file's bytes are read and written as they are, so its line endings stay.
`read_file` shows lines without their `\r`, so in a file with `\r\n` line
endings `old_text` matches as given or with each `\n` as `\r\n`. The two forms
are counted together and must occur exactly once in all: a block the file holds
once with `\r\n` and once with `\n` occurs twice. Text that spans a line ending
in `\n` and one ending in `\r\n` matches in neither form. `write_file` creates a
file or replaces all of one.

Either way the new text goes into a new file beside the old one, which is then
renamed over it, keeping its permission bits. A write that fails part way, on a
full disk, leaves the file as it was.

### Save a file before its first change

A [Checkpoints](../agent/ext/workspace/checkpoints.py) object keeps numbered checkpoints
in a store, a directory outside the workspace:

```python
from agent import Agent, Policy, command_tool, file_tools
from agent.ext.workspace.checkpoints import Checkpoints

checkpoints = Checkpoints(workspace, store)
policy = Policy(workspace, deny_read=(store,))   # a sandbox's commands cannot reach the store
agent = Agent(tools=[*file_tools(workspace, before_write=checkpoints.save), command_tool(sandbox, policy)])
checkpoints.mark("Fix the report total")   # before each user message
agent.run("Fix the report total")
checkpoints.close()                          # after each run, failed or not: later changes are the person's
checkpoints.restore(1)                       # the files as they were at mark()
```

`edit_file` and `write_file` call `before_write(file)` once every check has
passed, just before they write. `save(file)` copies the file into the open
checkpoint, or notes that it did not exist, the first time the checkpoint sees
it; later edits of that file in the same checkpoint copy nothing. A file is
saved under its path as its directories list it, so `A.py` and `a.py`, one file
on a case-insensitive file system, are saved once.

The copy and the manifest are written before the tool writes, so a crash of the
process during the write still leaves the file restorable; nothing calls
`fsync`, so a power loss can lose them. When `before_write` raises, the tool
writes nothing and the model gets the error.

The store must sit where commands cannot write. A restore puts back what the
store holds, so a command that could write it could plant a manifest whose
"copy" is a file the policy hides, such as `~/.ssh/id_rsa`, and let `read_file`
show it. Bubblewrap and Docker give commands a `/tmp` of their own, but Seatbelt
lets them write the temporary directories even under a read-only `Policy`. The
example keeps its store beside the workspace in a temporary directory and hides
it with `Policy(workspace, deny_read=(store,))` whenever a sandbox runs the
commands; without one, the person approving each command stands guard.

`restore(n)` puts back every file changed since checkpoint `n` opened, from the
oldest copy made of it since then, and deletes the files that did not exist then.
It drops the later checkpoints and keeps checkpoint `n`. A restore stopped part way
ends the same when it is run again. `history()` lists each checkpoint with its label
and files. A restore is for the person or the host program; no tool offers it to the
model.

A restore must not undo the person's own work. Say the agent edits
`report_export.py`, and Ada then adds a line to it: the copy knows nothing of
her line. So `close()`, after each run, notes a digest of what every saved file
holds, and whatever changes before the next checkpoint opens is hers. A restore
leaves a file she changed after the last run as it is, and puts it back only once
she has taken her change out again. A file she changed between two runs is saved as
the next checkpoint opens, so a restore takes it back to her change and no further.
`kept(n)` names all these files, so the app can tell her.

A command may have changed the workspace since the save, for example by
replacing a saved directory with a link to `.git`. So a restore plans every step
before it takes the first. It checks each name as the tools check a write,
refuses when any part of a path is now a link, so it never writes or deletes
through one, and accepts only copies in the form `save` makes, inside their
checkpoint. Files are deleted before any is written, and each write is checked
against the workspace as the steps before it will have left it: when a tool made a
file `d` where the directory `d` was, deleting it makes room for `d/x` again.

### Why the snapshot is taken at the edit tool

The loop already has a `checkpoint` hook, a `ToolCheckpoint`. It journals a
tool batch, the assistant message, each call's attempt and its checked result,
so that a run restarted after a crash knows what was asked and what came back
([Durable execution](phase8-durable.md)). It never sees a file, and it is called around a
call without knowing which files the call will write. Only the tool knows that,
and only just before it writes. So the workspace snapshot hangs on the tool,
through `before_write`, and the two compose: a durable session keeps the
conversation's record of the edit, and `Checkpoints` keeps the file it changed.

### Run commands read-only

The example gives `run_command` a read-only `Policy(workspace)`. In a sandbox the
tests can run, but a command cannot change the workspace, so every change goes
through a file tool and is saved first. A command with a writable workspace can
change files that no checkpoint saw. Without a sandbox nothing enforces the
policy: `none` runs the command as it is, so the approval is the only check, and
an approved command can write anything the process can, the checkpoint store
included.

### What a command gets, and what comes back

`run_command` bounds each command, as [the safety reference](reference/safety.md#shell-commands)
describes. [68_commands.py](../examples/68_commands.py) runs six real commands
in a temporary workspace, with `save_output=True`:

```bash
uv run python -m examples.68_commands
```

```text
you: Run the report's tests and its export, and tell me what fails.
[tool] run_command {"command": "python3 -B -m unittest -q test_report_export"}
  -> exit code 1, timed out: no
     stdout: nothing
     stderr: 677 bytes, all of it; it ends: Ran 1 test in 0.001s · FAILED (failures=1)
[tool] run_command {"command": "python3 -B export_log.py"}
  -> exit code 1, timed out: no
     stdout: 2,000,000 bytes printed, 16,000 came back, cut in the middle: [... 1984000 bytes omitted; all of it is in .agent-output/<id>.stdout ...]
     it ends: total 275, not 585.
     stderr: nothing
[tool] run_command {"command": "grep -n -w 50000 .agent-output/<id>.stdout"}
  -> exit code 0, timed out: no
     stdout: 26 bytes, all of it; it ends: 50001:exported row  50000
     stderr: nothing
[tool] run_command {"command": "python3 -B -m unittest -q test_slow_export", "timeout": 1}
  -> exit code none, timed out: yes
     stdout: nothing
     stderr: nothing
[tool] run_command {"command": "python3 -B -m unittest -q test_slow_export", "timeout": 5}
  -> exit code 0, timed out: no
     stdout: nothing
     stderr: 96 bytes, all of it; it ends: Ran 1 test in 2.000s · OK
[tool] run_command {"command": "echo year=$REPORT_YEAR token=${REPORT_API_TOKEN:-unset}"}
  -> exit code 0, timed out: no
     stdout: 22 bytes, all of it; it ends: year=2026 token=unset
     stderr: nothing
answer: The total test fails: 275, not 585. The export's whole log was saved, and row 50,000 is on its line 50,001. The slow test passes with 5 seconds, and the token is not visible to commands.
```

A failure's output comes back whole. The export's 2,000,000 bytes of log come
back as their first and last 8,000, with the count of what was left out between
them, so the wrong total it prints last is still there. The cut also names the
file in `.agent-output` that holds all of the log, and the model searches it for
a row from the middle; the example prints the file's name, new on every run, as
`<id>`. The slow test needs 2
seconds: under a limit of 1 its process group is killed, and the model gets
`{"exit_code": null, "stdout": "", "stderr": "", "timed_out": true}`; asking
for 5 lets it pass. The host set `REPORT_YEAR` and `REPORT_API_TOKEN`; the
command sees the year and not the token. The sizes of the test output and the
times vary from machine to machine.

### Keep changes in a layer

A checkpoint lets the tools change the workspace and keeps what they replaced.
An [Overlay](../agent/ext/workspace/overlay.py) keeps the workspace as it is: the file
tools write copies into an upper layer, a directory outside the workspace, and
read through it, so the agent sees its own changes and the workspace does not
until a commit.

```bash
uv run python -m examples.59_workspace_layers
```

```text
run 1
you: The July total looks wrong. Make the report add up.
...
[tool] edit_file {"path": "july_report.csv", "old_text": "Lena,travel,310\n", "new_text": ""}
  -> Edited july_report.csv: from line 2, 1 line replaced by 0 lines.
answer: The rows now add up to the total, 695.
in the workspace: total,,695
diff: july_report.csv modified
  -Lena,travel,310
discarded: july_report.csv
in the workspace: total,,695
run 2
...
diff: july_report.csv modified
  -total,,695
  +total,,1005
committed: july_report.csv
in the workspace: total,,1005
```

```python
from agent.ext.workspace.overlay import Overlay

overlay = Overlay(workspace, store)          # store: outside the workspace, out of commands' reach
agent = Agent(tools=file_tools(workspace, layer=overlay))
agent.run("Correct the July total")
overlay.diff()                                # [{"path": "july_report.csv", "change": "modified"}]
overlay.commit()                              # or overlay.discard()
```

The tools check every path against the workspace as before. Then they read a
file where `layer.source(file)` says, hand its new bytes to
`layer.write(file, data)` in place of writing it, and a search also reads
`layer.files(start)`. The overlay answers as overlayfs
does: the upper layer's copy when it has one, else the workspace's file; every
write goes to the upper layer, so the first one copies the file up; and
`delete(path)` leaves a whiteout, after which reads find nothing there.

The first write of a file records the digest the workspace's file had, and
`commit()` refuses the whole commit when that file has changed since, so a
change made under the layer, by a command or by the person, is not overwritten
unseen.

A layer covers the file tools only. `run_command` runs in the workspace itself:
the tests it runs see the workspace's files, not the fix in the layer, and what
it writes lands at once, in no diff, where no discard undoes it. To cover
commands, the sandbox would have to mount the merged view, as overlayfs can
inside bubblewrap from release 0.11 (`--overlay-src WORKSPACE --overlay UPPER
WORK WORKSPACE`), with whiteouts in the kernel's form. This runtime does not.

A done check's command reads the workspace too, so it rules on files without
the fix. Give the run a function that calls `overlay.commit()` and then
[the check](phase28-done-check.md#an-answer-that-claims-nothing).

Other agents keep changes apart in other ways, each covering more or less
than the file tools:

- [Cline](https://docs.cline.bot/features/checkpoints) commits the files after each
  tool use to a shadow git repository.
- [jig](https://blog.crypticsaiyan.me/2026/12/29/Build-your-own-Claude-Code.html) commits
  them to one before and after each turn, so its undo can tell which files the person
  changed since, skip them and say so, as `kept()` does here.
- [Aider](https://aider.chat/docs/git.html) commits each edit to the project's own history.
- [Claude Code](https://code.claude.com/docs/en/worktrees),
  [Codex](https://learn.chatgpt.com/docs/environments/git-worktrees) and
  [Cursor](https://cursor.com/docs/configuration/worktrees) give a session a git
  worktree, a whole checkout of its own, which commands use too.
- Below the agent, [overlayfs](https://docs.kernel.org/filesystems/overlayfs.html) and
  [container image layers](https://docs.docker.com/engine/storage/drivers/) keep the same
  upper and lower layers, and [AgentFS](https://turso.tech/blog/agentfs-overlay) keeps the
  upper layer and its whiteouts in SQLite.
- A [btrfs snapshot](https://btrfs.readthedocs.io/en/latest/Subvolumes.html) or
  [`cp --reflink`](https://man7.org/linux/man-pages/man1/cp.1.html) copies a whole tree at
  once by sharing unchanged blocks.
- [LangChain Deep Agents' default backend](https://docs.langchain.com/oss/python/deepagents/backends)
  keeps files in the agent's state, off the disk.
- A whole machine can be saved and resumed:
  [Firecracker snapshots](https://github.com/firecracker-microvm/firecracker/blob/main/docs/snapshotting/snapshot-support.md),
  [E2B](https://docs.e2b.dev/sandbox/persistence) and
  [Modal](https://modal.com/docs/guide/sandbox-snapshots) keep its memory and disk.
- [Codex cloud](https://learn.chatgpt.com/docs/cloud) runs a task in a workspace of its
  own and hands back changed files to commit or open a pull request with.

## Connect it

```python
file_tools(workspace, *, writable=True, before_write=None, hidden=(), layer=None) -> list[Tool]
Checkpoints(workspace, store)
    .mark(label="") -> int            # open the next checkpoint
    .save(file)                        # pass as before_write
    .close()                           # after a run: note what the saved files hold
    .history() -> list[dict]           # number, label, files
    .kept(number) -> list[str]         # the paths a restore leaves with a person's change
    .restore(number) -> list[str]      # the paths it changed
Overlay(workspace, store)              # pass as layer
    .source(file) -> Path | None       # where a tool reads file; None once deleted
    .write(file, data)                 # what a tool writes, as file's copy
    .files(start) -> list[Path]        # the files the layer holds, for a search
    .delete(path)                      # a whiteout
    .diff() -> list[dict]              # path, change: added, modified or deleted
    .commit() -> list[str]             # the paths written down
    .discard() -> list[str]            # the paths dropped
```

`writable=False` offers only `read_file` and `search_files`. None of the tools
needs approval; to ask before writes, replace a tool with
`dataclasses.replace(tool, needs_approval=True)`. The functions behind the
tools, `read`, `search`, `edit` and `write` in
[files.py](../agent/tools/files.py), take the workspace as their first argument.

Read the [contract reference](reference/workspace.md). The file tools belong to
`agent/tools/`; `Checkpoints` and `Overlay` belong to `agent/ext/` and add
nothing to the loop or the runtime.

## Reference and adaptation

Claude's [text editor tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/text-editor-tool)
edits with `str_replace`, which also refuses text that matches nowhere or more
than once. [Claude Code checkpointing](https://code.claude.com/docs/en/checkpointing)
opens a checkpoint for each prompt and tracks the files its editing tools
change; a file that only Bash commands changed is not tracked.
[SWE-agent](https://arxiv.org/abs/2405.15793) reports that a bounded file
viewer, a search that summarizes matches and an edit command shaped for the
model help a model fix real repository issues. This cookbook's tools, checkpoint
format and example are its own teaching implementation; no result from those
systems is claimed for it.

## Boundaries

- A checkpoint saves only what the file tools change. A file that only a
  command or the user changed is not saved, and a restore leaves it as it is.
  Directories `write_file` created stay after a restore deletes their files.
- Only `close()` tells a person's change from a run's. In an app that never calls
  it, a file the tools saved is put back, whatever changed it since. A process that
  died in a run leaves its checkpoint open, so call `close()` as the app starts, too.
- What changes while a run is going counts as the run's, and what changes after
  `close()` as the person's. So call it once everything the run started has ended: a
  late write, or a layer committed afterwards, would be taken for theirs and kept.
- Checkpoints do not undo what the tools write into a layer. With both, a
  checkpoint copies the workspace's file, which the write leaves as it is, and a
  restore puts that same file back while the tools go on reading the layer's
  copy. Drop the layer's changes with `overlay.discard()`.
- A restore keeps the permission bits of the file it replaces; a file it
  creates again gets the default mode. Times are not kept. A write replaces the
  file, so another hard link to it keeps the old text.
- One process owns a checkpoint store, and any number of its threads and of
  `Checkpoints` objects on that store may use it: its methods take turns on one
  lock per store. Nothing keeps a second process out.
  Edits and writes of one file take turns in the same way, from the read to the
  rename; another process, or a command, can still change the file in between.
- The file tools do not read a sandbox `Policy` themselves. A path hidden from
  commands with `deny_read` stays readable to `read_file` and `search_files`
  unless it is also passed as `hidden`.
- Python's `re` has no time limit. A pattern with nested repetition can run
  long; lines are cut to 2,000 characters before matching, which bounds that but
  does not remove it. The search checks for a cancelled run between files.
- An edit reads the whole file: files over 1 MB are neither edited nor
  searched. They can still be read by range.
- Paths are checked when a tool resolves them, and when a restore starts. A
  link created in the workspace between the check and the write is not caught,
  whether another process creates it or a command of the same run does: a
  `run_command` started in the background through `AsyncTools`, with a writable
  workspace, can race an edit's check and its write.
- A layer covers the file tools only: a command, a done check's included, reads
  the workspace, not the layer, and writes it directly. One process owns a
  layer's store, and the store, like a checkpoint store, must sit where commands
  cannot write, since a commit writes what it finds there into the workspace.
