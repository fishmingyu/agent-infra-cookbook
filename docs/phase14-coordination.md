# Shared state

Two agents write one report. Each write names the version it was made from, and
a write from an old version is refused.

## The question

The travel clerk and the meals clerk each have a line for July's report. Both
read the report while it is empty, and each writes it back with its own line
added. In a plain file the second write replaces the first: both clerks are told
"saved", and the travel line is gone. How do two agents write one record without
losing what the other wrote?

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.22_coordination
```

```text
1. A plain file
  travel read_report: empty
  meals  read_report: empty
  travel write_report: saved
  meals  write_report: saved
  the report: Meals: 4 receipts, 171.60 EUR
2. The Board
  travel read_artifact: revision 0, empty
  meals  read_artifact: revision 0, empty
  travel publish_task from revision 0: saved as revision 1
  meals  publish_task from revision 0: refused: artifact conflict: read the newer revision with read_artifact and merge it
  meals  read_artifact: revision 1, Travel: 3 receipts, 898.20 EUR
  meals  publish_task from revision 1: saved as revision 2
  the report: revision 2, Travel: 3 receipts, 898.20 EUR | Meals: 4 receipts, 171.60 EUR
```

The two clerks are the same in both parts, with scripted replies for their
models: each reads the report, and when it is asked to, writes back what it read
with its line under it. Only the tools that hold the report change.

The Board refuses the second write because it was made from revision 0 and the
report is at revision 1 by then. The refusal is the call's result, so the run
goes on: the meals clerk reads revision 1, puts its line under the travel
clerk's and writes both.

## How it works

### A write names the revision it was made from

The Board numbers each version of the report. That number is its **revision**: 0
while nobody has written the report, and one higher at each write.
`read_artifact` returns the text with its revision, and `publish_task` takes the
new text with the revision the writer read, `base_revision`. If that is no
longer the report's revision, the write is refused and nothing changes.

### Compared and written in one transaction

`Board.publish` takes the database's write lock before it reads the current
revision, and holds it until the new text is saved. No other write, from this
process or another, can come between the comparison and the save.

### The Board compares numbers, not text

Nothing checks that the new text still holds the old lines. If a clerk reads
revision 1 and then writes its own line alone, the write is accepted and the
travel line is lost. Keeping both is the model's work, which the refusal asks
for. Where no reader needs the two lines in one place, give each agent a record
of its own: two writes to two records never meet.

### The writer's name comes from the app

`Board.tools(worker)` binds the writer's name when the app builds the tools. No
tool takes it as an argument, so a model cannot write as another worker.

### A write also completes a task

The Board keeps a list of tasks as well, and each write belongs to one:
`publish_task` completes the task in the transaction that saves the report. A
refused write leaves the task with its owner, who can write again. So the
example's app adds a task for each clerk and claims it in the clerk's name
before they start. [Agent teams](phase21-agent-teams.md#the-task-list-is-the-board)
explains the tasks, and
[what happens to one whose owner disappears](phase21-agent-teams.md#what-if-the-owner-disappears).

## Connect it

```python
with Board("board.sqlite", "drafts", ["travel", "meals"]) as board:
    travel = Agent(tools=board.tools("travel"))
    meals = Agent(tools=board.tools("meals"))
    board.add("meals", "Add the meals line to July's report")  # a clerk claims it with claim_task
```

`Board(database, directory, workers)` takes the worker names the host trusts.
Each worker's tools:

- read a published record, which the Board calls an **artifact**, with its
  revision;
- publish a new version of it against the revision the worker read;
- write drafts in the worker's own folder, which no other worker sees;
- list, schedule, claim, release and fail tasks, and renew a claim;
- send, read and acknowledge mail.

The published artifacts live in SQLite.

Read the [implementation](../agent/ext/agents/coordination.py) and
[contract reference](reference/coordination.md).

## Another shared record

Anthropic's [Effective harnesses for long-running agents](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents)
hands work from one session to the next through a progress file and the git
history.

## Boundaries

Draft directories are not OS isolation. The Board checks each draft path and
refuses a worker folder that is a symlink, but that is no defense against a
hostile process changing the file system at the same time.
