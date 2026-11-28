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

## Search indexes

[indexes.py](../../agent/ext/memory/indexes.py) ranks chunks of a document the caller holds; `Knowledge.search` ranks
its facts with the same `BM25Index`. The [phase guide](../phase11-retrieval.md#search-indexes) compares them.

| Call | Contract |
| --- | --- |
| `Chunk(id, text, context="")` | A piece of a document. `text` is what a hit returns; `indexed` is `context`, a newline and `text`, or `text` alone. |
| `BM25Index(chunks)` | An inverted index of each chunk's `indexed` words: `postings[word]` maps a chunk's position to how often it holds the word. |
| `.scores(query)`, `.search(query, limit=5)` | Every chunk's BM25 score (k1 = 1.2, b = 0.75), in order; up to `limit` `{"id", "text", "context", "score"}` hits, best first, leaving out a score of 0. |
| `VectorIndex(chunks, embed)` | Embeds each chunk's `indexed` text once with the caller's `embed(text) -> list[float]`; `scores` and `search` rank by cosine similarity to the query's vector, leaving out 0 or less. |
| `cosine(a, b)` | The cosine of two vectors of one length; 0 when either is all zeros. |
| `fuse(rankings, k=60)` | Reciprocal rank fusion of `{name: hits}`: a chunk scores the sum of `1 / (k + rank)`, rank from 1, over the rankings that hold it. Every chunk once, best first, with `"ranks"` by name; a tie keeps the better rank, then the order of `rankings`. |
| `HybridIndex(chunks, embed, k=60)` | `.bm25` and `.vectors` over the same chunks. `search(query, limit=5, depth=150, rerank=None)` fuses each index's best `depth`; `rerank(query, texts) -> scores`, given each candidate's indexed text, reorders them by its scores, kept as `"relevance"`, before `limit` cuts them. |
| `contextualize(chunks, document, client, model, **params)` | One `client.chat` request per chunk with `CONTEXT_PROMPT`, the whole document first; returns the chunks with `context` set and `text` unchanged. |
| `ToyEmbedder(concepts)` | For examples and tests, not a model: `{concept: [phrases]}`, one dimension per concept, each counting its phrases as whole words, case ignored. |

Checks sit where a value comes from outside the caller's code. An embedder's vector must be a nonempty list of
finite numbers, as long as the first one; a reranker's answer one finite number per text: otherwise `ValueError`.
Two chunks with one `id` raise `ValueError`, since `fuse` tells hits apart by id. A context reply that is not a
finished, nonempty text answer, or that refuses or calls a tool, raises `ExtractionError` naming the chunk.

## Failure and lifetime

`Knowledge` ranks by BM25 alone, and no index arbitrates semantic truth. Different keys can still contradict. Source labels do not prove source trust, and the application controls expiry clocks and access policy.

Normal tool errors are model feedback. An error that stops the run carries `error.run`;
run-local audit metadata stays on `Run.audit`, outside model context. Each example uses
explicit resource ownership and cleanup. No generic external rollback is promised.

## Verification

See [the implementation](../../agent/ext/memory/retrieval.py), [the indexes](../../agent/ext/memory/indexes.py),
[offline example](../../examples/19_retrieval.py), the
[document search example](../../examples/49_documents.py), the
[search index example](../../examples/58_search_index.py) with [its tests](../../tests/test_indexes.py),
and the browser lesson's [figure](../../book/learn/flow.mjs), which shows document search.
