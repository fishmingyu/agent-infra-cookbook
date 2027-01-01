# Plans and verification

A step runs only after the steps it needs have passed the application's check.
In plan mode the model writes the plan itself, and a person reads it before the
first change.

## The question

Ada asks to compare July to September spend in two sources. A's export stops on
August 31 and raises no error, B's is whole, and the comparison needs both.
Decide whether a tool that returns normally has done enough, and what runs again
when A's step is changed. Then decide who writes the plan: the model can draft
one in plan mode, where it may read everything and change nothing but the plan.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.18_planning
```

The plan reads sources A and B for July to September and compares their totals.
Its verifier, `is_fresh`, accepts a read only when the export runs through
September 30:

```text
run_step a: failed, through 2026-08-31, total 12,100
run_step b: verified, through 2026-09-30, total 18,240
run_step compare: refused: dependencies are not verified
revise_step a: invalidated a, compare
run_step a: verified, through 2026-09-30, total 18,240
run_step compare: verified, totals 18,240 and 18,240
verification history: a failed, b verified, a verified, compare verified
revisions: 1
answer: A and B agree: July to September spend was $18,240.
```

A's handler returned normally, yet its step failed: the export stops in August.
The comparison is refused before its tool runs. Changing A's step resets it and
the comparison and leaves B verified, so B is not read again.

In the second example the model writes the plan:

```bash
uv run python -m examples.72_plan_mode
```

```text
plan   read_file report_export.py: allowed
plan   edit_file report_export.py: refused: operation exceeds the current capability
plan   write_file plan.md: allowed
plan   answer: The plan is in plan.md.
plan.md, which the person reads and approves:
  1. total() starts at expenses[1:], so it leaves out the first expense: sum every expense.
  2. Leave reminders() as it is: it skips the first expense on purpose.
build  read_file plan.md: allowed
build  edit_file report_export.py: allowed
build  answer: total() now adds every expense; reminders() is unchanged.
total() now: return sum(expense["amount"] for expense in expenses)
```

In plan mode the model reads the module and tries to fix it at once; the edit is
refused, and it writes plan.md instead. The person reads the plan and approves it.
The next turn runs in build mode on the same session, and the same edit goes
through.

## How it works

### Make dependencies explicit

The plan is fixed when it is made: each step names a tool, its arguments and the
ids of the steps it needs, and the steps form a graph without loops. Unknown
tools, unknown dependencies and loops are refused before any tool runs.

### Keep failure status authoritative

`ToolRegistry.perform()` reports whether the tool failed apart from the text the
model is shown, which may be cut to its limit. Cutting an error short cannot
turn a failed tool into verified evidence.

Anthropic's
[Effective harnesses for long-running agents](https://www.anthropic.com/research/effective-harnesses-for-long-running-agents)
keeps a list of features under the same rule: each starts as failing, and an
agent marks one passing only after testing it.

### Changing a step resets what needs it

Changing a step's arguments resets that step and every step that needs it;
verified work that does not need it stays. Changing a step undoes no external
effect, so a step that may run again should use a tool that only reads, or one
that is safe to repeat.

### Plan mode is one permission rule

Plan mode needs no planner and no change to the loop. It is
[`Capabilities`](phase15-capabilities.md) with the mode in place of a user: the
rule reads `context["mode"]`, which the application sets for each run, never the
model. `anything` returns `True`; the workspace comes from the context too.

```python
def only_the_plan(arguments, context):
    workspace = context["workspace"]
    return (workspace / arguments["path"]).resolve() == workspace / "plan.md"

rules = {"plan": {"read_file": anything, "search_files": anything,
                  "write_file": only_the_plan, "edit_file": only_the_plan},
         "build": {tool.name: anything for tool in tools}}
modes = Capabilities(rules, principal=lambda context: context["mode"])
agent.run(task, session=session, context={"mode": "plan", "workspace": workspace})
# The person reads plan.md and approves it.
agent.run("The plan is approved. Carry it out.", session=session, context={"mode": "build", "workspace": workspace})
```

The rule resolves the path before it compares, so `./plan.md` passes and a link
named plan.md that leads to another file does not. OpenCode's Plan agent is
built the same way: one rule refuses `edit` for every file, a second allows it
in OpenCode's own plan directory, and its instructions tell the model it is in
plan mode until the person switches agents
([plan.ts](https://github.com/anomalyco/opencode/blob/77895b913bb969c26b0d0165e146822f6b9103bf/packages/core/src/plugin/plan.ts)).
[A Visual Guide to Agent Harnesses](https://newsletter.maartengrootendorst.com/p/a-visual-guide-to-agent-harnesses)
draws it as one rule that build mode lifts. Telling the model its mode, as
OpenCode does, saves the call a refusal would otherwise teach it with.

A plan written this way is text the person reads. The `Plan` class above takes
steps the application writes, and decides when each is done.

## Connect it

```python
plan = Plan(steps, tools, verify=check_actual_result)
agent = Agent(tools=plan.tools())
# plan_status lists the steps, and run_step runs one whose needs are verified.
# revise_step changes one's arguments and resets it and every step that needs it.
```

`Plan(steps, tools, verify=..., max_revisions=3)` checks the steps when it is
made.

- `execute(id)` runs a pending step, once the steps it needs are verified,
  through the registry. The steps that need it may run only when the verifier
  returns exactly `True`.
- `revise(id, arguments)` changes a step's arguments and resets it and the steps
  that need it. A plan allows `max_revisions` changes.
- `snapshot()` returns a copy of the plan's state.

Read the [implementation](../agent/ext/long_running/planning.py) and
[contract reference](reference/planning.md). Plan mode is in
[examples/72_plan_mode.py](../examples/72_plan_mode.py).

## Boundaries

The plan's state lives in the process, and its steps run synchronously, one at a
time. It does not learn plans, search other plans, roll back effects or schedule
work durably. The model can draft a plan in plan mode, but as markdown for a
person to read: `Plan` does not turn it into steps, so the steps it verifies are
still the ones the application supplies.

A step's call passes the plan's own `check`, then the `before_tool` hooks of the
run executing `run_step`; pass `approve` for tools that need approval.
