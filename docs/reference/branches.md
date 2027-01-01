# Can we leave one exploration without losing what it learned?

`BranchJournal` keeps immutable message nodes and named branch cursors in SQLite.
Forking shares a complete committed prefix; later appends belong to the selected
branch. Rewind, pop and clear move a cursor rather than deleting source history.
A branch session implements the existing `Session` interface and pins a revision;
a stale writer must explicitly refresh instead of silently overwriting another
writer's progress.

Branch summarization is separate from linear compaction. It finds the common
ancestor of two immutable points, selects the source branch's newest complete
batches within an estimated input budget, and freezes that prompt before a model
call. A validated summary is appended to the target as `branch_summary`, with
source, ancestor and publication provenance. It never cuts away target history,
starts a user turn, changes current tool authority or replays source tool calls.

![Independent branch histories and an explicitly adopted handoff](../assets/branch-context.svg)

[Save the full-size principle diagram](../assets/branch-context.svg).

## Contracts to preserve

- Append a whole batch atomically. Fork, rewind and summarize only complete batch
  boundaries. `pop_item` retains the Session contract's temporary partial batch;
  complete that undo before appending or forking. Historical nodes remain readable.
- A session handle reads its pinned immutable head. Each write compares its
  revision/head with the current cursor under the write lock; explicit `refresh`
  adopts another writer's committed cursor. Branches share ancestry, not mutable
  message lists.
- Check bounded JSON and node hashes when records cross storage boundaries.
  Detect cycles, broken ancestry and partial batches; do not infer boundaries from
  message text. A content hash is integrity evidence, not an authentication scheme.
- Freeze one summary intent per caller request id, including original source,
  target revision, common ancestor, selected nodes, omissions, model and prompt.
  Repeating an id reuses its original intent; changed work is rejected.
- A summary job starts once before I/O. Save a complete returned response before
  parsing it. Invalid, refused, unfinished or tool-calling responses cannot be
  published. Unknown usage remains unknown; configured request/budget observers
  still own physical-attempt admission and accounting independently.
- After a process stops, explicit summary recovery validates a saved response
  without another request. A missing response stays uncertain; no timer or reopen
  authorizes another paid call. An observer failure before the client returns a
  raw response can leave this job without a captured body even when request
  evidence exists; its accounting needs separate reconciliation.
- Summary publication and the target cursor update share one transaction. A
  changed target rejects default publication while preserving the paid artifact.
  A trusted actor can explicitly adopt it onto a later descendant of the same
  target; the original preparation point and the publication point remain recorded.
- Cancellation fences unpublished summary output, without interrupting a blocked
  socket or erasing late evidence. A published history entry cannot be revoked
  by cancelling its completed job. Fork or rewind the cursor to choose a different
  model context while retaining the record.
- Opening, listing and inspecting never call a model, execute tools or recover
  work. Branch operations do not restore environment state or merge filesystem
  changes. Current credentials, guards, capabilities and approval stay with the host.

Pi's pinned [branch summarization design](https://github.com/earendil-works/pi/blob/51313540a462f5f865e277e4118a3fde76d12f1b/packages/coding-agent/docs/compaction.md#branch-summarization)
motivates the common-ancestor and append-only summary model. This cookbook keeps
the existing Python runtime and standard-library storage; it does not reproduce
Pi's terminal tree UI or its automatic cumulative file-operation extraction.


## Run the whole handoff

```python
from agent.context.branches import BranchJournal

tree = BranchJournal("branches.sqlite", scope="reads-investigation")
main = tree.fork("main")
agent.run("Investigate independent reads.", session=main)
cache = tree.fork("cache", main.head)
barrier = tree.fork("barrier", main.head)
agent.run("Explore prefetch.", session=cache)
agent.run("Explore a batch barrier.", session=barrier)
job = tree.prepare_summary("cache-to-barrier", cache.head, barrier, model="configured-summary-model")
tree.run_summary(job["id"], summary_client)
tree.publish_summary(job["id"], barrier)
```

The source needs evidence after the common ancestor; an empty delta is rejected
before model dispatch. The target needs an existing user history, because context
metadata cannot start a conversation. The [complete always-offline example](../../examples/37_branches.py)
first forks a toast conversation at its first draft and rewinds the first session there, then
runs a real fixture tool, captures one authored summary, advances the target,
holds default publication, and explicitly adopts the known artifact. Its counters
and usage are fixtures rather than live-model quality or timing measurements.

```bash
uv run python -m examples.37_branches
```

If the target advanced, first inspect the new current request and the artifact.
`publish_summary(..., allow_advanced=True, actor="host", reason=...)` can adopt
onto a descendant of the original point on the same target branch. It records
both the prepared target and the publication point. It cannot silently
redirect output to another branch or an unrelated rewind. A default rejection
keeps the captured artifact; it does not send another request.

## Interfaces

| Interface | Contract |
| --- | --- |
| `BranchJournal(path, scope=..., max_nodes=10000, max_batch_bytes=2000000, max_summary_bytes=1000000)` | Dedicated WAL/FULL SQLite namespace with bounded ancestry walks, batches and saved summary responses. Reopening under another scope fails. |
| `fork(name, at=None)` | Create a named cursor at a complete immutable point; None starts an empty root. Repeating a name/base reopens that cursor; another base is rejected. |
| `open(name)` | Validate and pin the current head/revision in a new BranchSession handle. |
| `BranchSession.get_items()` | Fresh copies of its pinned history, including typed metadata; it does not follow another writer automatically. |
| `add_items`, `pop_item`, `clear` | Session methods. Writes compare the pinned head/revision; pop/clear retain old nodes. Complete a partial undo before appending or forking. |
| `rewind(head)` | Move only this cursor to a complete recorded point. No environment restoration or source execution. |
| `refresh()` | Explicitly adopt another writer's current complete cursor between invocations. |
| `history(head)`, `nodes(head)`, `branches()`, `events(branch_id)` | Passive archive and provenance reads; no dispatch, cursor movement or recovery. |
| `common_ancestor(first, second)` | Deepest shared immutable node, or None for disjoint roots; both points must be complete. |
| `prepare_summary(request_id, source_head, target, model=..., input_tokens=4000, max_tokens=1000)` | Freeze a source delta, target snapshot and one prompt. Duplicate request ids retain the original preparation point; changed source/branch/model/budgets are rejected. |
| `run_summary(id, client, cancel=...)` | One queued job invocation or reuse of a completed artifact. Active/captured/uncertain/failed work does not restart implicitly. No history is published here. |
| `get_summary`, `summaries`, `summary_events` | Passive raw intent/response evidence, parsed result when valid and host provenance. Reading an artifact grants no execution authority. |
| `recover_summary(id, revision, actor=..., reason=...)` | After stopping the owner, validate a saved response or retain uncertainty. Never queue another model invocation or reconcile a token receipt. |
| `cancel_summary(id, actor=..., reason=...)` | Permanently close unpublished output; retain evidence. A published history entry is immutable and cannot be revoked through this method. |
| `publish_summary(id, target, allow_advanced=False, actor=None, reason=None)` | Atomically append one marker and settle its job. Repeating publication reuses the marker without moving a later cursor. Descendant adoption requires explicit host provenance. |

## What the model receives

The stored entry has its own role and immutable source references:

```text
branch_summary
  content: validated handoff text
  journal_id, summary_id, source_head, ancestor
  prepared_target, published_target, omitted_batches
```

[Message projection](../../agent/messages.py) emits one user-context message with
an untrusted-notes prefix and the handoff text; provenance stays outside provider
message fields. It does not become a user request, shorten the target's history,
copy source configuration or authorize effects. `resume` considers the canonical
history's meaningful tail. Compaction includes the notes while retaining whether
the latest real request was already answered, including when a prior keep=0
marker hid that answer in the current view.

A summary job has its own generative call and usage record; it is not an Agent
Run and does not add usage to an unrelated Run. Configure its client with the
intended shared allowance and optional [request evidence observer](request-evidence.md).
The frozen intent records prompt/model/parameters, not credentials, headers or
all client defaults. Request evidence records the final constructed body and
physical retries. Original source tool calls remain historical data; a new run
uses its current tools, guards, application identity and approval policy.

## Failure, cancellation and limits

Preparation uses the cookbook's JSON-byte token estimate. It keeps newest whole
source batches, bounds transcript tool text and records omitted batches. The
transcript has the [margin of a summary request](sessions.md#compaction-options-and-usage),
so a line inside a source tool result cannot read as another role's message. This is
not exact provider tokenization or a hard billing ceiling. Non-text parts remain
in source history and are explicitly omitted from the text handoff. Captured
response text, formal refusal, finish reason and tool calls are validated before
publication. A refusal expressed only as ordinary text cannot be identified
reliably. Reported model names are not serving-build attestation.

A pre-set cancel event prevents that invocation from claiming queued work.
Cancellation observed during active completion or the final new/cached return
closes unpublished output. Persistent closure is also available through
`cancel_summary`; its flag is rechecked under the publication transaction.
A blocked socket can still return and its body remains evidence. Published
history cannot be erased by a later cancellation; moving a cursor selects a
new context without deleting the archive.

The response capture occurs after the configured client returns. Accounting or
observation may fail before that seam; a known transport outcome in another
journal does not manufacture this journal's missing body. Captured response
recovery and request/budget reconciliation are separate. Storage failure stops
the invocation; inspect and recover its current revision after the owner stops,
instead of retrying a paid request blindly. No streaming, migration daemon,
filesystem branching, terminal tree UI or automatic cumulative file extraction
is supplied here.

Read the [journal/session implementation](../../agent/context/branches.py),
[prompt/result boundary](../../agent/context/branch_summary.py),
[branch tests](../../tests/test_branches.py) and
[summary crash/concurrency tests](../../tests/test_branch_summaries.py).
