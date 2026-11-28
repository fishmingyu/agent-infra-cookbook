# Phase 11: Retrieval memory

Select current scoped evidence before ranking; expiry and deletion do not resurrect history.

## The question

A week of saves under two keys. The user prefers Python examples on Monday and Rust on Wednesday, until Friday; the report is due Friday, then Monday, and on Saturday the deadline is deleted. Every revision remains in the archive. Search each day without reviving a superseded value once the newest has expired or been deleted.

The Python example below exercises real handlers through the runtime. The browser lesson on
retrieval uses the same store for a different job, [searching a document](#search-a-document), and the
lesson after it compares [search indexes](#search-indexes): BM25, vectors, both fused, and chunks
indexed with their context.

## Run it offline

After the [setup](../README.md#quickstart):

```bash
uv run python -m examples.19_retrieval
```

```text
Mon  save language             language: Use Python examples. (revision 1)  deadline: nothing
Tue  save deadline             language: Use Python examples. (revision 1)  deadline: Report due Friday. (revision 1)
Wed  save language until Fri   language: Use Rust examples. (revision 2)  deadline: Report due Friday. (revision 1)
Thu  save deadline             language: Use Rust examples. (revision 2)  deadline: Report due Monday. (revision 2)
Fri  language expires          language: nothing  deadline: Report due Monday. (revision 2)
     the model searches 'Python examples': 0 found
Sat  delete deadline           language: nothing  deadline: nothing
Sun                            language: nothing  deadline: nothing
older saves found: 0
```

Each day searches by the key, which is ranked with the text. The lesson
[Updates & expiry](../book/learn/time-axis.mjs) draws the same week on a time axis.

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

## Search indexes

`Knowledge.search` scores with BM25 over an inverted index: for each word, the passages that hold it
and how many times. A passage's score adds, for each word of the question it holds, the word's
rarity (the fewer passages hold it, the more it counts) times how often it holds it, which counts
for less with each repeat and in a passage longer than the average. A passage that shares no word
with the question scores 0. [indexes.py](../agent/ext/memory/indexes.py) holds that index, `BM25Index`,
and three more ways to turn a question and a chunk of a document into a score:

| Index | Scores a chunk by | Finds | Misses |
| --- | --- | --- | --- |
| `BM25Index(chunks)` | the question's words in it, a rare word counting for more (k1 = 1.2, b = 0.75) | an exact word: a code, a name, an error message | a chunk that says it in other words |
| `VectorIndex(chunks, embed)` | the cosine of its vector and the question's | the same thing in other words | an exact code, since every code means much the same |
| `HybridIndex(chunks, embed)` | both rankings fused: the sum of 1 / (60 + rank) over the rankings that hold it | what either finds, first what both rank high | a chunk whose text does not say what it is about |
| `HybridIndex(contextualize(...), embed)` | the same, over each chunk with its context in front | that chunk too | |

Reciprocal rank fusion uses ranks, not scores, since a BM25 score and a cosine are on different
scales. k = 60 is the constant [Cormack, Clarke and Büttcher](https://cormack.uwaterloo.ca/cormacksigir09-rrf.pdf)
fixed in their first runs and found near the best; it keeps one list's first place from outweighing
the others. A chunk ranked first by one index alone ties with a chunk ranked first by the other
alone, and a tie keeps the better rank, then BM25's list, first; a chunk both indexes rank wins.

The runtime calls no embeddings API. `embed(text) -> list[float]` is a function the caller passes,
and the index checks what it returns: finite numbers, as many for every text. The client layer
speaks Chat Completions, which every run, summary and subagent shares; an embeddings endpoint has
another path, body and answer, not every provider serves one, and Anthropic offers no embedding
model of its own, so a few lines that call the caller's provider fit better as a function than as
a fourth method of every client. Offline, `ToyEmbedder(concepts)` stands in for one: a table
written by hand, where each concept is a dimension and a text's vector counts the phrases listed
for it, so "cab" and "taxis" point the same way. It is not a model and knows only what it lists.

```bash
uv run python -m examples.58_search_index
```

```text
where each index ranks the answer
                                                     bm25    vectors     hybrid contextual
  Is a cab to the airport covered?                      3          1          1          1
  What goes under code 6420?                            1          2          1          1
  How long do I have to file a mileage claim?           -          -          -          1
  Do I need approval before booking travel?             1          1          1          1
  Is a card statement enough?                           1          1          1          1
  found first                                         3/5        3/5        4/5        5/5
```

The example cuts the July expense handbook into twelve chunks, one sentence each. No chunk holds
"cab" or "airport", so BM25 ranks the taxi chunk third, behind two that share "a" and "to"; the
vectors rank it first. Only one chunk holds "6420", so BM25 ranks it first, while the toy vectors
see three category codes alike and rank it second. Fused, both come first. "It must be filed within
30 days." names neither mileage nor a claim, so none of the three finds it at all.

### Contextual retrieval

Anthropic's [Introducing Contextual Retrieval](https://www.anthropic.com/news/contextual-retrieval)
(September 2024) starts from that kind of chunk: "The company's revenue grew by 3% over the previous
quarter." names neither the company nor the quarter. A model is given the whole document and the
chunk, and asked for "a short succinct context to situate this chunk within the overall document
for the purposes of improving search retrieval of the chunk"; its answer, usually 50 to 100 tokens,
is put in front of the chunk before it is embedded (contextual embeddings) and before the BM25
index is built (contextual BM25).

`contextualize(chunks, document, client, model)` does that with the same prompt, `CONTEXT_PROMPT`,
one request per chunk, through any client a run uses: `ScriptedClient` in the example. Each chunk
keeps its own text, which is what a hit returns and the model is shown; `Chunk.indexed`, the context
and then the text, is what an index reads. A reply that is not a finished text answer raises
`ExtractionError`. In the example the context of the deadline chunk names the Mileage section and
"the deadline for a mileage claim", and the contextual index ranks it first.

The contexts cost one request per chunk, once, when the document is indexed. Every request starts
with the whole document and only the chunk at its end changes, so a provider with a prefix cache
reads the document from its cache after the first request, as
[Keep the prefix stable](phase6-context-engineering.md#keep-the-prefix-stable) describes; with prompt
caching, Anthropic put the cost at $1.02 per million document tokens. This runtime sends no
`cache_control`, so it gets a provider's automatic cache, such as OpenAI's from 1,024 tokens; Claude
caches only where a request asks.

Anthropic measured how often the chunk a question needed was missing from the top 20 retrieved,
over codebases, fiction and papers:

| Index | Missing from the top 20 | Fewer misses than embeddings |
| --- | --- | --- |
| Embeddings | 5.7% | |
| Contextual embeddings | 3.7% | 35% |
| Contextual embeddings and contextual BM25 | 2.9% | 49% |
| Both, reranked | 1.9% | 67% |

Their last row retrieved the top 150 chunks and had a reranking model put the best 20 first.
`HybridIndex.search(query, 20, depth=150, rerank=score)` does that with the caller's reranker:
`score(query, texts) -> list[float]`, one finite number for each candidate's indexed text, which
reorders the fused candidates before `limit` cuts them. These are Anthropic's numbers, not this
runtime's; the example's five questions measure nothing beyond themselves.

### When not to retrieve

Under about 200,000 tokens, some 500 pages, Anthropic's advice is to skip retrieval and put the
whole knowledge base in the prompt, where prompt caching makes it cheap and fast to send again.
An index earns its keep when the documents do not fit in the context window, or would cost more
to send whole than to search.

## Connect it

```python
with Knowledge("facts.sqlite", scope=identity_scope) as memory:
    agent = Agent(tools=memory.tools())
    result = agent.run(task, context=current_identity, approve=ask)
# save_knowledge supersedes by key; forget_knowledge adds a tombstone.
```

Knowledge(path, scope=..., now=..., needs_approval=True) appends scoped revisions. put(key,text,source,expires_at) supersedes by key; an `expires_at` that has already passed raises ValueError, as it would hide the older revision unseen. The model's `save_knowledge` takes `expires_in` seconds instead, since the model has no clock. forget(key,source) writes a tombstone. search(query,limit) ranks only current eligible facts. Model-facing tools cannot supply scope.

Read the [implementation](../agent/ext/memory/retrieval.py), the [indexes](../agent/ext/memory/indexes.py) and the
[contract reference](reference/retrieval.md). The owning layer is `agent/ext/`;
it uses the public runtime, registry and hook interfaces and adds no runtime dependency.

## Reference and adaptation

[Primary reference](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents) supplies context for the mechanism.
This cookbook's API, examples, fixtures and browser experiments are original teaching
implementations with the explicit limits below; no reported performance improvement
from another system is attributed to this implementation.

## Boundaries

`Knowledge` ranks by BM25 alone; the vector and hybrid indexes rank chunks the caller holds, with the
caller's embedder, and none of them arbitrates semantic truth. A toy embedder's scores say nothing about a real
model's. Different keys can still contradict. Source labels do not prove source trust, and the application controls expiry clocks and access policy.

Keep world-facing validation in tool handlers and backends. A diagram or scripted
success does not establish live-model reliability. See [runtime design](design.md)
for the layer, run-record and whole-batch contracts that remain in effect.
