# Phase 11: Retrieval memory

Select current scoped evidence before ranking; expiry and deletion do not resurrect history.

## The question

Ada first preferred Python, then changed the preference to Rust until time 20. Both revisions remain in the archive. Search Rust before and after expiry without reviving the superseded Python preference.

The Python example below exercises real handlers through the runtime. The browser lesson on
retrieval uses the same store for a different job, [searching a document](#search-a-document).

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

## Search a document

The same store answers questions from a document. Split the document into passages, save each
under a key that says where it came from, and give the model only the search tool:

```bash
uv run python -m examples.49_documents
```

```text
handbook: 4 passages saved
you: How many days of paid leave do staff get?
  request: 2 messages, tools ['search_knowledge']
  request: 4 messages, tools ['search_knowledge']
  found: handbook.md:3-4 · score 3.52 · Full-time staff get 20 days of paid leave a year.
  found: handbook.md:6 · score 2.80 · Part-time staff get paid leave in proportion to their hours.
  answer: Full-time staff get 20 days of paid leave a year. (handbook.md:3-4)
```

The example's `passages()` splits the handbook at blank lines; `put(key, text, source)` saves each
passage, and `search_knowledge` returns the best two with their keys. The request carries those
two passages, not the handbook, and the answer names the one it used. The other two also share
words with the question; `limit=2` leaves them out. The key is ranked together with the text, so
`handbook`, `md` and the line numbers count as words of every passage. The keys are line ranges:
an edit that moves lines gives the passages new keys instead of superseding the old ones, so load
a changed document into a new store.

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
