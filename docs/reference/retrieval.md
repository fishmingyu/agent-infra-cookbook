# Retrieval memory reference

The contract of `Knowledge`, scoped facts in SQLite, and of the search indexes.
[Retrieval memory](../phase11-retrieval.md#how-it-works) explains why the archive and the current view are separate and
why scope is bound outside the query.

## API

| Call | Contract |
| --- | --- |
| `Knowledge(path, scope=None, now=time.time, needs_approval=True)` | Appends revisions under scope and key. `scope(run_context())` names the scope of every call; without it, one `"default"` scope. Model-facing tools cannot supply a scope. |
| `put(key, text, source, expires_at=None)` | `{"id", "key", "revision", "source", "deleted"}`. Nonempty `key` (≤128), `text` (≤10,000) and `source` (≤1024). An `expires_at` that has passed raises `ValueError`, since it would hide the older revision unseen. |
| `forget(key, source)` | Appends a tombstone; the key is not found until a later `put`. |
| `search(query, limit=5)` | Up to `limit` (1–20) of `{"id", "key", "revision", "text", "source", "expires_at", "score", "trust": "retrieved-data"}`, best BM25 score first; only the latest revision of each key, if it is neither expired nor deleted. |
| `tools()` | `save_knowledge(key, text, source, expires_in)`, with expiry in seconds from now; `search_knowledge(query, limit)`; `forget_knowledge(key, source)`. The writes need approval unless `needs_approval=False`. |

## Search indexes

[indexes.py](../../agent/ext/memory/indexes.py) ranks chunks of a document the caller holds; `Knowledge.search` ranks
its facts with the same `BM25Index`. The [phase guide](../phase11-retrieval.md#search-indexes) compares them.

| Call | Contract |
| --- | --- |
| `Chunk(id, text, context="")` | A piece of a document. `text` is what a hit returns; `indexed` is `context`, a newline and `text`, or `text` alone. |
| `words(text)` | The words the index counts, in lower case and in order: each run of letters, digits and `_`, and each Chinese or Japanese character by itself. `find_tools` [splits tool names and descriptions](skills.md#api) with it too. |
| `BM25Index(chunks)` | An inverted index of each chunk's `indexed` words: `postings[word]` maps a chunk's position to how often it holds the word. |
| `.scores(query)`, `.search(query, limit=5)` | Every chunk's BM25 score (k1 = 1.2, b = 0.75), in order; up to `limit` `{"id", "text", "context", "score"}` hits, best first, leaving out a score of 0. |
| `VectorIndex(chunks, embed)` | Embeds each chunk's `indexed` text once with the caller's `embed(text) -> list[float]`; `scores` and `search` rank by cosine similarity to the query's vector, leaving out 0 or less. |
| `cosine(a, b)` | The cosine of two vectors of one length; 0 when either is all zeros. |
| `fuse(rankings, k=60)` | Reciprocal rank fusion of `{name: hits}`: a chunk scores the sum of `1 / (k + rank)`, rank from 1, over the rankings that hold it. Every chunk once, best first, with `"ranks"` by name; a tie keeps the better rank, then the order of `rankings`. |
| `HybridIndex(chunks, embed, k=60)` | `.bm25` and `.vectors` over the same chunks. `search(query, limit=5, depth=150, rerank=None)` fuses each index's best `depth`; `rerank(query, texts) -> scores`, given each candidate's indexed text, reorders them by its scores, kept as `"relevance"`, before `limit` cuts them. |
| `contextualize(chunks, document, client, model, **params)` | One `client.chat` request per chunk with `CONTEXT_PROMPT`, the whole document first; returns the chunks with `context` set and `text` unchanged. |
| `ToyEmbedder(concepts)` | For examples and tests, not a model: `{concept: [phrases]}`, one dimension per concept, each counting its phrases as whole words, case ignored; one in Chinese or Japanese counts anywhere in the text. |

Checks sit where a value comes from outside the caller's code. An embedder's vector must be a nonempty list of
finite numbers, as long as the first one; a reranker's answer one finite number per text: otherwise `ValueError`.
Two chunks with one `id` raise `ValueError`, since `fuse` tells hits apart by id. A context reply that is not a
finished, nonempty text answer, or that refuses or calls a tool, raises `ExtractionError` naming the chunk.

## Limits

`Knowledge` ranks by BM25 alone, and no index arbitrates semantic truth. Different keys can still contradict. Source labels do not prove source trust, and the application controls expiry clocks and access policy.

Chinese and Japanese text matches by single characters, which is loose: a passage that shares a common character such
as 的 with the question can rank above the one that answers it. `words` does not know other scripts written without
spaces. It cuts Thai at its vowel and tone marks, not between words, so a search there can miss what the text holds.

## Source

See [the implementation](../../agent/ext/memory/retrieval.py), [the indexes](../../agent/ext/memory/indexes.py),
[offline example](../../examples/19_retrieval.py), the
[document search example](../../examples/49_documents.py), the
[search index example](../../examples/58_search_index.py) with [its tests](../../tests/test_indexes.py),
and the browser lesson's [figure](../../book/learn/flow.mjs), which shows document search.
