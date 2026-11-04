# Durable task admission for a swarm

The [Board](../../agent/ext/coordination.py) combines immutable dependency
readiness, worker-bound claims, optional leases and canonical artifact
publication. These are host scheduling primitives. The host still chooses
workers, starts their agent loops and handles their process lifetime.

## Begin with the lost worker

Ada claims a read task at time 100, revision 1, deadline 110. She pauses.
At time 110 the host can recover that claim, but it cannot infer whether Ada
exited or whether an external effect already happened.

For a replay-safe task, recovery advances the task to pending revision 2.
Bo claims that version and receives claim 3. Ada's claim 1 cannot publish,
even if her process resumes later and she reads the newest artifact revision.
Task ownership and artifact compare-and-swap are separate conditions.

For an unsafe task, recovery advances to uncertain revision 2. No replacement
can claim it. The trusted host must reconcile the external system and record
a resolution before retry. A model's `release_task` cannot bypass this rule
for a leased unsafe attempt.

## State and transition contract

| Transition | Admitted by | Atomic durable change | Dependency release |
| --- | --- | --- | --- |
| Add | Host | Task, existing prerequisite IDs, replay and verification policy | None |
| Claim | Bound worker / host | Pending → running, ownership revision +1, attempt/deadline | None |
| Renew | Current unexpired owner | Same ownership revision, new deadline | None |
| Publish | Current unexpired owner, accepted host verifier | Artifact revision, task completed, attempt completed | Completed prerequisites release their dependents |
| Release | Current owner; leased attempts must be replay-safe | Running → pending, revision +1, old attempt released | None |
| Fail | Current unexpired owner | Running → failed, revision +1, bounded failure detail | None |
| Recover | Host, current expired revision | Running → pending if replay-safe, else uncertain; revision +1; attempt expired | None |
| Resolve | Trusted host after reconciliation | Uncertain → pending or failed, revision +1, actor and decision | None |
| Cancel | Host | Pending/running → cancelled, revision +1; active attempt records cancel_requested | None |

The SQLite write transaction serializes claim, recovery, cancellation and
publication across independent connections. A claim and its attempt commit
before dispatch. An artifact, completed task and settled attempt commit together.
A failed save rolls back all parts; it cannot create a completed dependency
without its canonical artifact.

## Compose the existing interfaces

```python
from agent.ext.coordination import Board

def verify(task, candidate):
    # Independent domain check; it may inspect source/backend state.
    # A model's statement that it finished is not this check.
    return candidate['content'] == expected_by_task[task['id']]

with Board('board.sqlite', 'drafts', ['ada', 'bo'],
           lease_seconds=30, verify=verify) as board:
    board.add('source-a', 'Read source A', replay_safe=True)
    board.add('source-b', 'Read source B', replay_safe=True)
    board.add('compare', 'Compare verified evidence', needs=['source-a', 'source-b'])
    ready = [task for task in board.schedule() if task['ready']]
    # The host dispatches bounded workers. They receive board.tools(worker).
    # claim_task rechecks revision and dependency readiness before any work.
```

`expected_by_task` is an application-owned fixture or domain oracle; this sketch
does not implement it. Run [the complete example](../../examples/27_swarm_scheduling.py)
for two independent worker loops, a verified join and a real worker-process exit:

```bash
uv run python -m examples.27_swarm_scheduling
```

The [browser source](../../book/learn/swarm-recovery.html) provides a separate
experiment linked from the Agent Lab home page. Advance the journal one step
at a time, keep Ada alive, toggle replay safety and reject the replacement's
candidate. The authored timeline separates physical lifetime, durable ownership
and dependency release. It can export a standalone SVG. Its states are compared
with public Python Board transitions in [the conformance test](../../tests/test_swarm_learning.py).

## Verification is a host policy

When a task is added through a Board with `verify` configured, its verification
requirement is persisted. Another connection that omits the callback cannot
publish it. The callback must return exactly `True`; exceptions, rejection or
cancellation publish nothing. After it returns, publication reacquires the
write transaction and rechecks owner, revision, deadline and artifact base.
A lease that expired during verification cannot commit afterwards.

The host must install the correct verifier on every publishing connection.
The database records that a verifier is required, not the verifier's code or a
proof that a trusted host chose a sound oracle. Without a configured verifier,
legacy worker-publication semantics remain; completed does not imply an
independent semantic check.

## Recovery policy covers the whole task

`replay_safe=True` is supplied by the host at admission and stored. It concerns
every effect the worker can perform, including nested tools. A read followed by
an email is not replay-safe merely because the first operation is a read.
Use backend idempotency/fencing or retain uncertainty and reconcile it.

`recover`, `resolve` and `cancel` are host operations, absent from worker tools.
Actor names on resolutions are host assertions. Do not expose unrestricted
Python or raw database writes to a worker and expect these API checks to confine it.

## Clocks and process lifetime

`clock()` returns finite values in the same units on every connection; stored
deadlines compare against them. The default uses `time.time`. Tests use an
injected clock rather than sleeping. A clock that moves backward or machines
with incompatible clocks change the effective lease duration; coordinate clocks
before using this mechanism across hosts.

Lease duration is opt-in. Reopening with a different constructor setting does
not erase a stored deadline. Conversely, an old unleased claim is not silently
given a deadline on upgrade. Explicit recovery checks the persisted attempt.

Cancellation fences task publication and future claims. It is not proof that
the process, socket or external action has stopped. The host separately requests
worker cancellation and waits for cleanup when needed. A cancelled attempt
retains `cancel_requested` in the journal rather than asserting quiescence.

## Remaining boundaries

This board does not persist Python stacks, live `Subagents`, model attempts or
child conversation admission. It has no timer daemon, automatic task dispatch,
global worker-slot reservation, dynamic DAG revision or shared token budget.
The example's host uses a bounded executor explicitly. Attempts and canonical
artifacts persist; conversation history still belongs to a Session.

Only Board publication enforces its ownership fence. Private draft paths are
not OS sandboxes, and external tools must enforce their own authority and
effect semantics. A lease by itself cannot prevent a delayed old process from
calling an external service.

The pinned [DSH Team contract](https://github.com/deepseek-ai/deepseek-harness/blob/8bd073392eef6f54e921a093b95076248eb08cbb/docs/subsystems/agent-team.md)
is a reference for a revisioned task DAG whose readiness is separate from inbox
delivery. This cookbook adds an explicit lease/reconciliation lesson; it does
not attribute that policy to DSH or claim to reproduce its runtime.
