"""Search indexes over chunks of text: BM25, vectors, the two fused by rank, and chunks indexed with their context.

An index turns a question and a chunk into a score, and a search returns the best-scored chunks. `BM25Index` is an
inverted index: each word points at the chunks that hold it, and a chunk scores by how often it holds the question's
words, each worth more the fewer chunks have it. `VectorIndex` keeps a vector for each chunk from an embedder the
caller passes and scores by cosine similarity. `HybridIndex` runs both and fuses their rankings with `fuse`, and can
hand its best candidates to a reranker. `contextualize` asks a model where each chunk stands in its document and
keeps the answer with the chunk, to be indexed in front of it: Anthropic's Contextual Retrieval. The runtime calls no
embeddings or rerank API itself; the caller passes those as functions. See docs/phase11-retrieval.md.
"""

from dataclasses import dataclass, replace
import math
import re
from typing import Callable, Iterable

from agent.errors import ExtractionError
from agent.model.client import ModelClient
from agent.model.extract import extract_response

RRF_K = 60  # reciprocal rank fusion's constant, from Cormack, Clarke and Büttcher (2009)
UNSPACED = re.compile(r"[\u3040-\u30ff\u3400-\u9fff]")  # kana and Chinese characters, written without spaces

# Anthropic's prompt for a chunk's context: the whole document first, so every chunk's request starts the same.
CONTEXT_PROMPT = """<document>
{document}
</document>
Here is the chunk we want to situate within the whole document
<chunk>
{chunk}
</chunk>
Please give a short succinct context to situate this chunk within the overall document for the purposes of \
improving search retrieval of the chunk. Answer only with the succinct context and nothing else."""


def _spaced(text: str) -> str:
    """`text` with a space around each Chinese or Japanese character, where nothing else marks the end of a word."""
    return UNSPACED.sub(r" \g<0> ", text)


def words(text: str) -> list[str]:
    """The words of `text` in lower case, in order, as BM25 counts them; each Chinese or Japanese character is one."""
    return re.findall(r"\w+", _spaced(text.casefold()))


@dataclass(frozen=True)
class Chunk:
    """A piece of a document: `id` says where it came from, `text` is what the model is shown, and `context`,
    when a model wrote one, is indexed in front of the text so a search can find what the text leaves unsaid."""

    id: str
    text: str
    context: str = ""

    @property
    def indexed(self) -> str:
        """What an index reads: the context, then the text."""
        return f"{self.context}\n{self.text}" if self.context else self.text


def _hit(chunk: Chunk, score: float) -> dict:
    return {"id": chunk.id, "text": chunk.text, "context": chunk.context, "score": score}


def _distinct(chunks: Iterable[Chunk]) -> list[Chunk]:
    chunks = list(chunks)
    if len({chunk.id for chunk in chunks}) != len(chunks):  # fuse() tells chunks apart by id
        raise ValueError("each chunk needs an id of its own")
    return chunks


def _ranked(chunks: list[Chunk], scores: list[float], limit: int) -> list[dict]:
    """The chunks that score above 0, best first; a tie keeps the chunks' order."""
    order = sorted((index for index, score in enumerate(scores) if score > 0), key=lambda index: -scores[index])
    return [_hit(chunks[index], scores[index]) for index in order[:limit]]


class BM25Index:
    """An inverted index scored by BM25: for each word, the chunks that hold it and how many times.

    A chunk's score sums, over the question's distinct words, the word's rarity (idf: the fewer chunks hold it, the
    more it counts) times its frequency in the chunk, which saturates (k1 = 1.2) and counts for less in a chunk
    longer than average (b = 0.75). Only the chunks that hold a word of the question are read; one that shares no
    word scores 0.
    """

    def __init__(self, chunks: Iterable[Chunk]):
        self.chunks = _distinct(chunks)
        self.postings: dict[str, dict[int, int]] = {}
        self.lengths = []
        for index, chunk in enumerate(self.chunks):
            found = words(chunk.indexed)
            self.lengths.append(len(found))
            for word in found:
                counts = self.postings.setdefault(word, {})
                counts[index] = counts.get(index, 0) + 1
        self.average = sum(self.lengths) / max(1, len(self.lengths)) or 1

    def scores(self, query: str) -> list[float]:
        """The BM25 score of every chunk against `query`, in the chunks' order."""
        scores = [0.0] * len(self.chunks)
        for word in set(words(query)):
            holding = self.postings.get(word, {})
            idf = math.log(1 + (len(self.chunks) - len(holding) + .5) / (len(holding) + .5))
            for index, frequency in holding.items():
                length = self.lengths[index]
                scores[index] += idf * frequency * 2.2 / (frequency + 1.2 * (.25 + .75 * length / self.average))
        return scores

    def search(self, query: str, limit: int = 5) -> list[dict]:
        """Up to `limit` {id, text, context, score} hits, best first; chunks sharing no word are left out."""
        return _ranked(self.chunks, self.scores(query), limit)


def _number(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool) and math.isfinite(value)


def _vector(values, dimensions: int | None) -> list[float]:
    """An embedder's answer, checked: a list of finite numbers, as long as the ones before it."""
    if not isinstance(values, (list, tuple)) or not values or not all(map(_number, values)):
        raise ValueError("an embedder must return a nonempty list of finite numbers")
    if dimensions is not None and len(values) != dimensions:
        raise ValueError(f"an embedder returned {len(values)} numbers after {dimensions}")
    return [float(value) for value in values]


def cosine(a: list[float], b: list[float]) -> float:
    """How closely two vectors point the same way: 1 alike, 0 unrelated; 0 when either is all zeros."""
    norm = math.sqrt(sum(x * x for x in a)) * math.sqrt(sum(y * y for y in b))
    return sum(x * y for x, y in zip(a, b)) / norm if norm else 0.0


class VectorIndex:
    """Chunks stored with a vector each, ranked by cosine similarity to the question's vector.

    `embed(text) -> list[float]` is the caller's: an embedding model behind an API, or `ToyEmbedder` offline. The
    index embeds every chunk's indexed text once, here, and the question at each search. Every vector must have
    the same length, which a ValueError enforces.
    """

    def __init__(self, chunks: Iterable[Chunk], embed: Callable[[str], list[float]]):
        self.chunks, self.embed = _distinct(chunks), embed
        self.vectors = []
        for chunk in self.chunks:
            self.vectors.append(_vector(embed(chunk.indexed), len(self.vectors[0]) if self.vectors else None))

    def scores(self, query: str) -> list[float]:
        """The cosine similarity of every chunk to `query`, in the chunks' order."""
        asked = _vector(self.embed(query), len(self.vectors[0]) if self.vectors else None)
        return [cosine(asked, vector) for vector in self.vectors]

    def search(self, query: str, limit: int = 5) -> list[dict]:
        """Up to `limit` {id, text, context, score} hits, most similar first; a similarity of 0 or less is left out."""
        return _ranked(self.chunks, self.scores(query), limit)


def fuse(rankings: dict[str, list[dict]], k: int = RRF_K) -> list[dict]:
    """Merge rankings by reciprocal rank fusion: a chunk scores the sum of 1 / (k + rank) over the rankings it is
    in, its rank counted from 1. Returns every chunk once, best first, each hit with that `score` and its `ranks`
    by ranking name; a tie keeps the better rank first, then the order of `rankings`."""
    fused: dict[str, dict] = {}
    for rank in range(1, max(map(len, rankings.values()), default=0) + 1):
        for name, hits in rankings.items():
            if rank <= len(hits):
                hit = hits[rank - 1]
                entry = fused.setdefault(hit["id"], {**hit, "score": 0.0, "ranks": {}})
                entry["score"] += 1 / (k + rank)
                entry["ranks"][name] = rank
    for entry in fused.values():  # each hit's ranks in the order of `rankings`
        entry["ranks"] = {name: entry["ranks"][name] for name in rankings if name in entry["ranks"]}
    return sorted(fused.values(), key=lambda hit: -hit["score"])


class HybridIndex:
    """BM25 and vectors over the same chunks, their rankings fused by `fuse`, with an optional rerank step."""

    def __init__(self, chunks: Iterable[Chunk], embed: Callable[[str], list[float]], *, k: int = RRF_K):
        chunks = _distinct(chunks)
        self.bm25, self.vectors, self.k = BM25Index(chunks), VectorIndex(chunks, embed), k

    def search(self, query: str, limit: int = 5, *, depth: int = 150,
               rerank: Callable[[str, list[str]], list[float]] | None = None) -> list[dict]:
        """Take the best `depth` chunks from each index, fuse the two rankings and return the first `limit`.

        With `rerank(query, texts) -> scores`, such as a reranking model, the fused candidates are put in the
        order of its scores (each hit keeps it as `relevance`) before `limit` cuts them; it is given each chunk's
        indexed text, context first. Its answer must be one finite number per text, or a ValueError is raised.
        """
        found = fuse({"bm25": self.bm25.search(query, depth), "vectors": self.vectors.search(query, depth)}, self.k)
        if rerank is not None and found:
            texts = [Chunk(hit["id"], hit["text"], hit["context"]).indexed for hit in found]
            relevance = rerank(query, texts)
            if not isinstance(relevance, (list, tuple)) or len(relevance) != len(found) \
                    or not all(map(_number, relevance)):
                raise ValueError("a reranker must return one finite score for each text")
            for hit, value in zip(found, relevance):
                hit["relevance"] = value
            found.sort(key=lambda hit: -hit["relevance"])
        return found[:limit]


class ToyEmbedder:
    """A stand-in for an embedding model, for examples and tests: no model, only a table written by hand.

    `concepts` maps a concept to the phrases that mean it, such as "taxi" to "taxi", "taxis" and "cab". Each concept
    is one dimension, and a text's vector counts how often the phrases of each concept stand in it as whole words.
    "cab" and "taxis" then point the same way though they share no letter, which is what an embedding model learns
    from data over hundreds of dimensions. This table knows only what it lists: any other text is all zeros.
    """

    def __init__(self, concepts: dict[str, list[str]]):
        self.names = list(concepts)
        self.patterns = [re.compile(r"\b(?:" + "|".join(re.escape(_spaced(phrase).strip()) for phrase in phrases) +
                                    r")\b", re.IGNORECASE) for phrases in concepts.values()]

    def __call__(self, text: str) -> list[float]:
        return [float(len(pattern.findall(_spaced(text)))) for pattern in self.patterns]


def contextualize(chunks: Iterable[Chunk], document: str, client: ModelClient, model: str, **params) -> list[Chunk]:
    """Each chunk with the context a model wrote for it: one request per chunk, CONTEXT_PROMPT with the document.

    The document comes first in every request and only the chunk after it changes, so a provider's prefix cache can
    read the document from its cache after the first request. `params` go into each request, such as `max_tokens`.
    The chunks' text is kept as it was. A reply that is not a finished, nonempty text answer raises ExtractionError.
    """
    written = []
    for chunk in chunks:
        prompt = CONTEXT_PROMPT.format(document=document, chunk=chunk.text)
        reply = extract_response(client.chat([{"role": "user", "content": prompt}], model, **params))
        context = (reply["content"] or "").strip()
        if reply["finish_reason"] != "stop" or reply["refusal"] or reply["tool_calls"] or not context:
            raise ExtractionError(f"the context of chunk {chunk.id} is not a finished text answer")
        written.append(replace(chunk, context=context))
    return written
