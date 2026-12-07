# You switched branches. Who owns the child's answer?

A creator establishes ancestry. An activation owns a running invocation. Each
accepted input fixes a reply destination. These identities answer different
questions; neither a displayed name nor the currently selected branch replaces
them.

Follow the solid ancestry edges and dashed per-input reply edges:

![Creation ancestry, shared capacity and input-bound reply destinations](../assets/child-tree.svg)

[Open or save the full-size SVG](../assets/child-tree.svg).
The figure was drawn from a recorded runtime checkpoint and is kept as a still picture; the tests pin the runtime, not
the picture. It shows A's first result, the checker's result to reviewer, and B's
later result as three separate destinations.

[`ChildTree`](../../agent/ext/scheduling/child_tree.py) owns a persistent local descendant catalog, sibling-unique immutable
names, a depth/member bound and one shared activation capacity. It composes
public ChildJournal and BranchJournal APIs. The root occupies no worker slot.
Children and grandchildren share the same capacity; capacity never creates a
second pool at each level. Admission may queue work, but activation fails at
capacity rather than waiting inside a parent tool. No model-facing wait tool
holds a slot while waiting for another slot.

The catalog commits a stable child/input intent before separate child-journal
admission. The same reserved child id and input id repair the cross-log gap.
Opening, listing, resolving names and reading outcomes never dispatch or repair
work. Definitions, versions, hooks, current identity, clients, approval and replay
consent remain host configuration and are reinstalled after restart.

A model-facing caller is bound to its member and activation revision.
Names resolve to ids before checking authority. A stale activation cannot keep
using cached delegation tools; replacing an agent with the same member id does
not inherit the old invocation's authority. Root callers are bound to explicit
BranchSession handles, rather than a mutable global current-branch variable.
Members may message other open members in their own tree. Cancellation requires
ancestor authority. Request hooks and tool guards still apply to every call.

Every child input freezes its requester and reply destination: the requesting
root branch or the requesting member's conversation. Switching the displayed
branch does not retarget accepted work. A later message from another branch can
have its own destination. Outcome records remain in their original child journal;
the tree copies them into a deduplicated destination outbox. The same durable
recipient Session confirms delivery through typed notice metadata. A failed save
does not acknowledge a result; a save-before-ack restart does not append it twice.
An inherited receipt in another branch cannot acknowledge the original target.
The model-facing report includes the original request id, requester,
member path and current admission-closed flag. A known answer delivered after
closure retains that closure context; its completion status grants no new authority.

Subtree cancellation atomically closes descendant admission and fences their
active slots in the tree journal. It does not prove that a running tool or
socket stopped. Slots remain held until the host stops/joins the old invocations
and explicitly reconciles their exact revisions. Known answers are recovered
without another model request; unknown unsafe effects retain ChildJournal's
uncertainty. Releasing a stopped worker slot does not settle unknown token spend
or declare an external effect absent.

The coordinating host explicitly dispatches ready members. Nested delegation
can persist grandchildren while their creator runs, then dispatch them after
capacity is available. Descendants retain their root and creation parent when a
creator becomes idle. This restores journals, not Python stacks, and installs no
automatic cross-host scheduler or learned orchestrator.

## Run the host and bind the caller

```python
from agent.context.branches import BranchJournal
from agent.ext.scheduling.child_tree import ChildTree
from agent.ext.scheduling.children import ChildDefinition

branches = BranchJournal("root-branches.sqlite", scope="project")
a = branches.fork("A")
tree = ChildTree("tree.sqlite", branches,
                 [ChildDefinition("reader", "Inspect a source", reader_agent)],
                 scope="project", capacity=2, max_depth=3)
root = tree.branch(a)
child = root.spawn("read-41", "reader", "Inspect the source", name="reviewer")
result = tree.activate(child["id"], context=current_identity)
```

`root.tools()` can join a root Agent's existing tools, with `inbox=tree.inbox(a)`
on the same root Session. A tool call only admits work; the coordinating host
explicitly dispatches it with `activate`. The tree installs bound delegation
tools in each descendant request through a hook. Definition hooks run afterward
and can narrow tools or deny calls. `ToolRegistry.with_tools` retains the source
executor, result limits and restricted visibility; composition cannot bypass a
custom host execution policy. Child inboxes compose the definition's existing
inbox with tree delivery, using the owned DurableSession.

Definitions and their clients must support the concurrency the host selects.
Pass current `context`, client and model options again for each activation.
`max_turns` and exact-call approval belong to ChildJournal. `approvals(member)`
and `resolve_approval(member, approval_id, approved, actor=...)` expose its host
approval seam; afterward `retry(member, input_revision, actor=..., reason=...)`
authorizes a reconciled retry. It cannot bypass closure, attempt bounds, current
guards or original/current tool replay consent. Recovery and approval APIs are
absent from model tools. Native shared-budget observers keep their own scope.

Names are 1–32 lower-case letters, digits or hyphens, beginning with a letter;
`lead` is reserved. Omission picks the first unused `agent-N` among siblings.
Closed historical names remain reserved. Full paths such as `reviewer/checker`
resolve only within this tree. Canonical ids take precedence if a reference is
also a path. Resolution grants no cancellation authority. Peer sends preserve
the real requester and remain queued until explicit host dispatch.

The root binding persists the BranchJournal path and journal id. A
copied SQLite file retains ids but cannot acknowledge the owned destination.
A root inbox acknowledges only matching tree/target notice metadata already
saved in that recipient. An inherited marker in another branch cannot
acknowledge A's delivery. Unsaved reads are never acknowledgment evidence.

## Is the tree one database?

No. The tree is a table of members in `tree.sqlite`, and each child's
conversation is a separate file that never forks. With the file names from the
code above, after the root spawns `reviewer` and the reviewer spawns `checker`,
as example 39 does:

```text
root-branches.sqlite              BranchJournal: the root conversation and its forks
tree.sqlite                       catalog: tree_members, tree_inputs, tree_slots, tree_outbox, tree_events
tree.sqlite.children/
  <root>.sqlite                   ChildJournal of the root's direct children
  <root>.sqlite.children/
    <reviewer>.sqlite             DurableSession: the reviewer's conversation
  <reviewer>.sqlite               ChildJournal of the reviewer's children
  <reviewer>.sqlite.children/
    <checker>.sqlite              DurableSession: the checker's conversation
```

Each name in angle brackets is a 32-character hexadecimal id; the root's is the
tree's journal id.

- Ancestry is the `parent` column of `tree_members`, one row per member, with
  `path` and `depth` beside it. Example 39 stores `lead`, `reviewer` and
  `reviewer/checker` at depths 0, 1 and 2; the root's `parent` is NULL.
- A member gets a ChildJournal file of its own when its first child is
  admitted. These files sit side by side in `tree.sqlite.children/` at every
  depth: the reviewer's journal sits next to the root's, not inside it.
- A child's conversation is a DurableSession file in its creator's journal
  directory, whose `durable_messages` rows run in `seq` order. A child that
  creates children therefore has two files: its conversation and its journal.
- Each row of `tree_inputs` names that input's reply destination: `target_kind`
  `branch` with a root branch id, or `member` with a member id. The result
  reaches that destination's session as a `notice`, so a reply to the root is
  stored as messages on that root branch.

The BranchJournal holds the only tree of messages. Each row of `branch_nodes`
stores one message and the id of the message before it, so forks share their
common prefix. It stores the root's conversation alone: no child's message
becomes a node in it. Protect `tree.sqlite`, its `.children` directory and the
BranchJournal together; they hold full prompts and tool results.

## Interrupted ownership and stopped capacity

`members`, `get`, `inputs`, `slots`, `events`, `history` and `deliveries` inspect
state without dispatching. `history(member)` returns complete stored history,
or `None` before a conversation file exists. A missing execution journal is
explicitly unavailable and is never rebuilt from model text. `collect()` copies
known child outcomes into their frozen target outboxes and returns diagnostics
for unavailable execution journals. Healthy results remain collectible; inbox
diagnostics retain uncertainty rather than inventing a completion.

`repair(input_id)` explicitly finishes a prepared admission using the original
reserved child/input ids. A queued member has no worker slot. `activate(member)`
reserves one globally before invoking ChildJournal; at capacity it fails without
starting or waiting. One member has at most one unreconciled activation.

After an invocation returns, its local caller scope ends immediately, before its
outcome is stored, so storage that blocks cannot extend it. Normal
completion releases its slot; an exception holds capacity and advances the slot
revision. Even a failure to store that hold cannot renew cached tools: their
process-local invocation Event is already cleared. The original failure and its
`error.run` remain primary when available, with cleanup errors chained.
An outcome storage error after a completed Agent run carries that Run.

After stopping/joining the old owner, inspect `slots()` and call
`recover(slot_id, revision, actor=..., reason=...)`. The exact nonnegative
revision is required. A known conversation answer is reused; if its original
Run metrics were lost, usage and turns stay unknown. Releasing stopped capacity
does not release unknown model reservations. Unsafe unrecorded tool effects
retain conservative `Interrupted` feedback under the independent tool journal.

`root.cancel(member)` closes only owned descendants. `close(actor=..., reason=...)`
is the host's whole-tree shutdown admission fence. Both retain known results and
hold active slots until reconciliation. Already completed answers remain
deliverable after closure. No close operation joins or kills a worker for the host.

The persisted bounds are fixed on reopen: defaults are capacity 4, depth 3,
128 descendants, 10,000 accepted inputs, 10 requests per activation and three
attempts per input. A changed bound needs an explicit future migration; opening
cannot reset it. Retained outcomes and full transcripts have no automatic
retention policy. Use one coordinating host, without cross-host lease claims.

## Source scope and evidence

Run `uv run python -m examples.39_child_tree`. The
[example](../../examples/39_child_tree.py) runs local fixture tools and
records five scripted model requests, one sample read and a measured activation
peak of one. The reviewer becomes idle before its checker runs. A later request
from B consumes the checker's saved evidence without repeating its tool effect.

[Tests](../../tests/test_child_tree.py) cover real nested delegation, same-tree
peer input, ancestor cancellation, current guards, shared model accounting,
exact approvals, custom executors, stale caller closures, copied stores and
receipt acknowledgment. Subprocesses exit after tree intent, child admission,
slot reservation, conversation answer, outcome, outbox and recipient save;
another test exits after an unsafe external effect. Recovery retains identity,
known evidence and uncertainty at the appropriate boundary.

The scoped upstream review uses Pi P2's
[branch contract](https://github.com/earendil-works/pi/blob/707888ece685778881c40d232880c5a0b93a12f1/apps/p2/docs/tree.md)
and [reporter implementation](https://github.com/earendil-works/pi/blob/707888ece685778881c40d232880c5a0b93a12f1/apps/p2/plugins/subagents/tools.ts),
plus DSH's [subagent contract](https://github.com/deepseek-ai/deepseek-harness/blob/fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159/packages/subagent/subagent/README.md),
[manager](https://github.com/deepseek-ai/deepseek-harness/blob/fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159/packages/subagent/subagent/src/manager.ts),
[activation pool](https://github.com/deepseek-ai/deepseek-harness/blob/fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159/packages/subagent/subagent/src/activation.ts)
and [catalog](https://github.com/deepseek-ai/deepseek-harness/blob/fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159/packages/subagent/subagent/src/catalog.ts).

| Mechanism | Reference contract | This cookbook |
| --- | --- | --- |
| Reply destination | Pi freezes the sending conversation per reporter input | Frozen branch/member target per admitted input; no current-view fallback |
| Execution authority | DSH checks exact live Agent/root instances | Descendants require the bound invocation Event and durable slot revision; roots use explicit owned BranchSession bindings |
| Capacity | DSH's process-local pool reserves before materialization and releases after disposal | Persistent fixed capacity covers unreconciled host activations; admission can queue but slot acquisition never waits |
| Descendants | DSH retains creation ancestry independently of live creators | Owned local ChildJournals persist after a creator becomes idle; the host dispatches each activation |
| Discovery | DSH reads parent-owned catalogs and excludes inherited membership | One explicit tree catalog; conversation forks do not create descendant authority |

This is an original standard-library composition, with no external-provider
backend, automatic cold-target wakeup, cross-host lease protocol or DSH residency
manager. Root branch navigation UI, live topology quality and full generative
attempt streams remain separate work. The scoped source review does not approve
the entire newer upstream delta or advance its broader registry pins.
