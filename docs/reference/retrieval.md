# Retrieval memory reference

The [phase guide](../phase11-retrieval.md) develops the learning question.

## Interface and state

Knowledge(path, scope=..., now=..., needs_approval=True) appends scoped revisions. put(key,text,source,expires_at) supersedes by key; an `expires_at` that has already passed raises ValueError, as it would hide the older revision unseen. The model's `save_knowledge` takes `expires_in` seconds instead, since the model has no clock. forget(key,source) writes a tombstone. search(query,limit) ranks only current eligible facts. Model-facing tools cannot supply scope.

### Separate archive from current view

SQLite appends revisions under scope and key. A latest revision supersedes its predecessors even if it subsequently expires or is deleted.

### Retrieve with provenance

BM25 lexical ranking runs over current, unexpired facts in the trusted scope. Results include source and revision and remain tool-result data.

### Bind identity outside the query

The application derives scope from run context. Mentioning another user in a query does not change that scope. Knowledge writes can require approval.

## API

| Call | Contract |
| --- | --- |
| `Knowledge(path, scope=None, now=time.time, needs_approval=True)` | `scope(run_context())` names the scope of every call; without it, one `"default"` scope. |
| `put(key, text, source, expires_at=None)` | `{"id", "key", "revision", "source", "deleted"}`. Nonempty `key` (≤128), `text` (≤10,000) and `source` (≤1024). An `expires_at` that has passed raises `ValueError`. |
| `forget(key, source)` | Appends a tombstone; the key is not found until a later `put`. |
| `search(query, limit=5)` | Up to `limit` (1–20) of `{"id", "key", "revision", "text", "source", "expires_at", "score", "trust": "retrieved-data"}`, best BM25 score first; only the latest revision of each key, if it is neither expired nor deleted. |
| `tools()` | `save_knowledge(key, text, source, expires_in)`, with expiry in seconds from now; `search_knowledge(query, limit)`; `forget_knowledge(key, source)`. The writes need approval unless `needs_approval=False`. |

## Failure and lifetime

This is lexical BM25, not embeddings or semantic truth arbitration. Different keys can still contradict. Source labels do not prove source trust, and the application controls expiry clocks and access policy.

Normal tool errors are model feedback. An error that stops the run carries `error.run`;
run-local audit metadata stays on `Run.audit`, outside model context. Each example uses
explicit resource ownership and cleanup. No generic external rollback is promised.

## Verification

See [the implementation](../../agent/ext/retrieval.py),
[offline example](../../examples/19_retrieval.py), the
[document search example](../../examples/49_documents.py),
and the browser lesson's [film](../../book/learn/film-retrieval.mjs) and
[lab model](../../book/learn/labs.mjs), which show document search.
Its [figure](../../book/learn/engineering.mjs) uses the same two conditions. Tests check source
links, predictions and geometry as well as the Python behavioral contracts.
