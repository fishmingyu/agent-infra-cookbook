# Phase 18: Coding workspace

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
[tool] search_files {"pattern": "def total", "include": "*.py"}
  -> report_export.py:4: def total(expenses):
[tool] read_file {"path": "report_export.py", "offset": 4, "limit": 2}
  -> 4	def total(expenses):
     5	    return sum(expense["amount"] for expense in expenses[1:])
     [the file goes on: read from offset=6]
[tool] run_command {"command": "python3 -B -m unittest -q"}
  -> exit code 1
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
model's skill. The tests are real: `run_command` runs them in the temporary
workspace, they fail before the edit and pass after it. Without a sandbox the
approve callback allows only the test command; `--sandbox auto` runs it in
bubblewrap or Seatbelt without asking.

## How it works

### Paths stay in the workspace

`file_tools(workspace)` builds four tools: `read_file`, `search_files`,
`edit_file` and `write_file`. Every path the model gives is read relative to
the workspace, with symbolic links resolved, so `../secret.txt`, an absolute
path or a link that points out are all refused with a `PermissionError` the
model can read. The writing tools also refuse the paths a sandboxed command may
not write: `.git`, shell profiles and agent configuration, the `PROTECTED` list
of [sandbox.py](../agent/tools/shell/sandbox.py). Something outside the
workspace runs those files, so writing one would reach past it. This is the
check at "a tool reaching the world", in the
[table of where checks belong](design.md#where-checks-belong).

### Read a range, not the whole file

`read_file` returns numbered lines, 200 from `offset` unless the model passes
`limit`. A line longer than 2,000 characters is cut, a read stops at 64,000
characters, and when the file goes on its last line says where: `[the file goes
on: read from offset=6]`. The model reads the two lines it needs, and the next
request carries those two lines instead of the module.

`search_files` returns `file:line: text` for each matching line, at most 100,
in name order. It skips `.git`, `__pycache__`, `node_modules` and `.venv`, files
over 1 MB and files that are not UTF-8 text. A search is how the model finds
where to read; it costs one line per match, not a file per guess.

### Edit by exact replacement

`edit_file` takes `old_text` and `new_text`. `old_text` must occur exactly once:
when it occurs nowhere, or twice, nothing is written and the model is told how
many times it occurs, so it can copy the lines again or add the lines around
them. The model sends only the text that changes, not the file. A whole-file
rewrite would put every line into the model's output, and any line it got
wrong would change the file silently; a replacement that must match exactly
changes one place or none. The file's bytes are read and written as they are,
so its line endings stay, and an `old_text` written with `\n` matches a file
that uses `\r\n`. `write_file` creates a file or replaces all of one.

### Save a file before its first change

A [Checkpoints](../agent/ext/checkpoints.py) object keeps numbered checkpoints
in a directory outside the workspace:

```python
from agent import Agent, Policy, command_tool, file_tools
from agent.ext.checkpoints import Checkpoints

checkpoints = Checkpoints(workspace, store)
agent = Agent(tools=[*file_tools(workspace, before_write=checkpoints.save),
                     command_tool(sandbox, Policy(workspace))])
checkpoints.mark("Fix the report total")   # before each user message
agent.run("Fix the report total")
checkpoints.restore(1)                       # the files as they were at mark()
```

`edit_file` and `write_file` call `before_write(file)` just before they write.
`save(file)` copies the file into the open checkpoint, or notes that it did not
exist, the first time the checkpoint sees it; later edits of that file in the
same checkpoint copy nothing. The copy and the checkpoint's manifest are on disk
before the tool writes, so a crash in the middle of a write still leaves the
file restorable. When `before_write` raises, the tool writes nothing and the
model gets the error.

`restore(n)` puts back every file changed since checkpoint `n` opened, newest
checkpoint first, deletes the files that did not exist then, and drops the later
checkpoints. Checkpoint `n` stays open: its copies describe the files as they
are again, so changes after the restore are saved in it. `history()` lists each
checkpoint with its label and files. A restore is for the person or the host
program; no tool offers it to the model.

### Why the snapshot is taken at the edit tool

The loop already has a `checkpoint` hook, a `ToolCheckpoint`. It journals a
tool batch, the assistant message, each call's attempt and its checked result,
so that a run restarted after a crash knows what was asked and what came back
([Phase 8](phase8-durable.md)). It never sees a file, and it is called around a
call without knowing which files the call will write. Only the tool knows that,
and only just before it writes. So the workspace snapshot hangs on the tool,
through `before_write`, and the two compose: a durable session keeps the
conversation's record of the edit, and `Checkpoints` keeps the file it changed.

### Run commands read-only

The example gives `run_command` a read-only `Policy(workspace)`. The tests can
run, but a command cannot change the workspace, so every change goes through a
file tool and is saved first. A command with a writable workspace can change
files that no checkpoint saw.

## Connect it

```python
file_tools(workspace, *, writable=True, before_write=None) -> list[Tool]
Checkpoints(workspace, store)
    .mark(label="") -> int            # open the next checkpoint
    .save(file)                        # pass as before_write
    .history() -> list[dict]           # number, label, files
    .restore(number) -> list[str]      # the paths put back
```

`writable=False` offers only `read_file` and `search_files`. None of the tools
needs approval; to ask before writes, replace a tool with
`dataclasses.replace(tool, needs_approval=True)`. The functions behind the
tools, `read`, `search`, `edit` and `write` in
[files.py](../agent/tools/files.py), take the workspace as their first argument.

Read the [contract reference](reference/workspace.md). The file tools belong to
`agent/tools/`; `Checkpoints` belongs to `agent/ext/` and adds nothing to the
loop or the runtime.

## Reference and adaptation

Claude's [text editor tool](https://docs.claude.com/en/docs/agents-and-tools/tool-use/text-editor-tool)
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

- A checkpoint saves only what the file tools change. A file a command writes,
  or the user edits, is not saved, and a restore leaves it as it is. Directories
  `write_file` created stay after a restore deletes their files.
- Copies keep a file's bytes, not its permissions or times; a restored file
  that had been deleted gets the default mode.
- One process owns a checkpoint store at a time. Nothing locks it.
- Python's `re` has no time limit. A pattern with nested repetition can run
  long; lines are cut to 2,000 characters before matching, which bounds that but
  does not remove it. The search checks for a cancelled run between files.
- An edit reads the whole file: files over 1 MB are neither edited nor
  searched. They can still be read by range.
- Paths are checked when a tool resolves them. A link created in the workspace
  between the check and the write, by another process, is not caught.
