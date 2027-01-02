# Retrieval memory

Search saved facts and documents: only the newest entry under a key is searched, and an expired or
deleted one does not bring back the entry it replaced.

## The question

A week of saves under two keys. The user prefers Python examples on Monday, and Rust on Wednesday
until Friday. The report is due Friday, then Monday, and on Saturday the deadline is deleted. Every
revision stays in the archive. Each day's search must not bring back an older value once the newest
has expired or been deleted.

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

Each day searches by the key, which is ranked with the text. The Updates & Expiry lesson plays the
same week day by day, each save a row and each day's search beside them ([flow.mjs](../book/learn/flow.mjs)).

## How it works

### Separate archive from current view

SQLite appends revisions under scope and key. The latest revision replaces the ones before it, and
still does after it expires or is deleted.

### Retrieve with provenance

BM25 ranks only the current, unexpired facts of the run's scope, by the words they share with the
query. Each result carries its source and revision, and reaches the model as a tool result, as data.
Anthropic's [Effective context engineering for AI agents](https://www.anthropic.com/research/effective-context-engineering-for-ai-agents)
calls this agentic memory: notes an agent writes outside its context window and pulls back in later.

### Bind identity outside the query

The application derives the scope from the run's context. Mentioning another user in a query does not
change that scope. Saving and forgetting can require approval.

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
and how many times. A passage's score adds up, for each word of the question it holds, the word's
rarity times how often the passage holds it. The fewer passages hold a word, the more it counts.
Each repeat of a word adds less than the one before, and adds less still in a passage longer than
the average. A passage that shares no word with the question scores 0.

A word here is a run of letters and digits. Chinese and Japanese put no spaces between words, so each
of their characters counts as a word: 报销 (claim an expense) finds 差旅费报销需要在三十天内提交 (claim
travel expenses within thirty days). A character says less than a word, so such matches are looser.
In an index of that passage and 酒店迷你吧的费用不能报销 (the hotel minibar cannot be claimed), the
question 出差的报销期限是多久 (how long do I have to claim a trip) finds the minibar first, because it
shares 的 with the question, one of the commonest characters. Other scripts written without spaces,
such as Thai, are not cut between words, so a search in them can miss what the text holds.

[indexes.py](../agent/ext/memory/indexes.py) holds that index, `BM25Index`, and three more ways to
turn a question and a chunk of a document into a score:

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
and the index checks what it returns: finite numbers, as many for every text. Why a function, and
not a fourth method of every client?

- The client layer speaks Chat Completions, which every run, summary and subagent shares.
- An embeddings endpoint has another path, body and answer, and not every provider serves one.
- Anthropic offers no embedding model of its own.

So a few lines that call the caller's provider fit better as a function. Offline,
`ToyEmbedder(concepts)` stands in for one: a table written by hand, where each concept is a
dimension and a text's vector counts the phrases listed for it, so "cab" and "taxis" point the
same way. It is not a model and knows only what it lists.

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
"cab" or "airport", so BM25 ranks the taxi chunk third, behind two that share common words such as
"a", "to" and "is"; the vectors rank it first. Only one chunk holds "6420", so BM25 ranks it first,
while the toy vectors see three category codes alike and rank it second. Fused, both come first. "It
must be filed within 30 days." names neither mileage nor a claim, so none of the three finds it at
all.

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
can read the document from its cache after the first request, as
[Keep the prefix stable](phase6-context-engineering.md#keep-the-prefix-stable) describes; with
Claude's prompt caching, Anthropic put the cost at $1.02 per million document tokens. This runtime
sends no `cache_control`, so it gets only a provider's automatic cache, which starts at 1,024 tokens
on OpenAI's newer models; Claude caches only where a request asks. The example's handbook, about a
hundred words, is shorter than either caches, so its requests would be read whole each time.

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

- `Knowledge(path, scope=..., now=..., needs_approval=True)` appends revisions, each under a scope.
- `put(key, text, source, expires_at)` replaces what the key held. An `expires_at` that has already
  passed raises `ValueError`, as it would hide the older revision unseen. The model's
  `save_knowledge` takes `expires_in` seconds instead, since the model has no clock.
- `forget(key, source)` writes a tombstone.
- `search(query, limit)` ranks only the current facts the scope may see.
- The model's tools cannot choose a scope.

Read the [implementation](../agent/ext/memory/retrieval.py), the [indexes](../agent/ext/memory/indexes.py) and the
[contract reference](reference/retrieval.md).

## Boundaries

`Knowledge` ranks by BM25 alone; the vector and hybrid indexes rank chunks the caller holds, with the
caller's embedder. None of them decides which of two facts is true, and facts under different keys
can still contradict each other. A toy embedder's scores say nothing about a real model's. A source
label does not prove the source can be trusted, and the application controls the clock for expiry
and who may read what.
