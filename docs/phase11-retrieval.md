# Phase 11: Retrieval memory

Select current scoped evidence before ranking; expiry and deletion do not resurrect history.

## The question

Ada first preferred Python, then changed the preference to Rust until time 20. Both revisions remain in the archive. Search Rust before and after expiry without reviving the superseded Python preference.

The browser question starts with a prediction, then lets the reader change a condition,
inspect the authored engineering figure and debug a faulty implementation. Its values
are illustrative. The Python example below exercises real handlers through the runtime.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.19_retrieval
```

The scripted client makes the example deterministic; it demonstrates the harness
contract, not a live model's competence. Tests check actual state and denied effects.

## How it works

### Separate archive from current view

SQLite appends revisions under scope and key. A latest revision supersedes its predecessors even if it subsequently expires or is deleted.

### Retrieve with provenance

BM25 lexical ranking runs over current, unexpired facts in the trusted scope. Results include source and revision and remain tool-result data.

### Bind identity outside the query

The application derives scope from run context. Mentioning another user in a query does not change that scope. Knowledge writes can require approval.

## Connect it

```python
with Knowledge("facts.sqlite", scope=identity_scope) as memory:
    agent = Agent(tools=memory.tools())
    result = agent.run(task, context=current_identity, approve=ask)
# save_knowledge supersedes by key; forget_knowledge adds a tombstone.
```

Knowledge(path, scope=..., now=..., needs_approval=True) appends scoped revisions. put(key,text,source,expires_at) supersedes by key; an `expires_at` that has already passed raises ValueError, as it would hide the older revision unseen. The model's `save_knowledge` takes `expires_in` seconds instead, since the model has no clock. forget(key,source) writes a tombstone. search(query,limit) ranks only current eligible facts. Model-facing tools cannot supply scope.

Read the [implementation](../agent/ext/retrieval.py) and
[contract reference](reference/retrieval.md). The owning layer is `agent/ext/`;
it uses the public runtime, registry and hook interfaces and adds no runtime dependency.

## Reference and adaptation

[Primary reference](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) supplies context for the mechanism.
This cookbook's API, examples, fixtures and browser experiments are original teaching
implementations with the explicit limits below; no reported performance improvement
from another system is attributed to this implementation.

## Boundaries

This is lexical BM25, not embeddings or semantic truth arbitration. Different keys can still contradict. Source labels do not prove source trust, and the application controls expiry clocks and access policy.

Keep world-facing validation in tool handlers and backends. A diagram or scripted
success does not establish live-model reliability. See [runtime design](design.md)
for the layer, run-record and whole-batch contracts that remain in effect.
