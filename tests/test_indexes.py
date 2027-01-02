"""Search indexes: BM25 over an inverted index, vectors by cosine, both fused by rank, a reranker, and chunks indexed
with the context a model wrote for them."""

import json
import math

import pytest

from agent import ScriptedClient
from agent.errors import ExtractionError
from agent.ext.memory.indexes import (CONTEXT_PROMPT, BM25Index, Chunk, HybridIndex, ToyEmbedder, VectorIndex, contextualize,
                               cosine, fuse, words)
from agent.ext.memory.retrieval import Knowledge

CHUNKS = [Chunk("a", "Taxis are covered when no train runs."),
          Chunk("b", "Client dinners go under category code 6420."),
          Chunk("c", "Team lunches go under category code 6410."),
          Chunk("d", "It must be filed within 30 days.")]
EMBED = ToyEmbedder({"taxi": ["taxi", "taxis", "cab"], "code": ["code", "category"], "meal": ["dinners", "lunches"],
                     "mileage": ["mileage"], "deadline": ["how long", "deadline"]})


def reply(content, finish="stop", **message):
    return json.dumps({"choices": [{"message": {"role": "assistant", "content": content, **message},
                                    "finish_reason": finish}]})


def test_bm25_reads_only_the_chunks_holding_a_word_and_a_rarer_word_counts_for_more():
    index = BM25Index(CHUNKS)
    assert index.postings["code"] == {1: 1, 2: 1} and index.postings["6420"] == {1: 1}
    scores = index.scores("code 6420")
    assert scores[1] > scores[2] > 0 and scores[0] == scores[3] == 0
    # A chunk that shares no word with the question is not a hit, however few hits there are.
    assert [hit["id"] for hit in index.search("Is a cab covered?")] == ["a"]
    assert index.search("cab") == []
    assert [hit["id"] for hit in index.search("code", limit=1)] == ["b"]


def test_each_character_of_text_written_without_spaces_is_a_word():
    assert words("Café fares: 42.5 EUR, july_2026") == ["café", "fares", "42", "5", "eur", "july_2026"]
    assert words("报销GPT-5的API费用。") == ["报", "销", "gpt", "5", "的", "api", "费", "用"]
    assert words("ジョン・スミス") == list("ジョンスミス")  # a mark between words is not one, as in English
    index = BM25Index([Chunk("deadline", "差旅费报销需要在三十天内提交。"), Chunk("class", "火车订二等座。")])
    assert [hit["id"] for hit in index.search("报销")] == ["deadline"]
    assert [hit["id"] for hit in index.search("火车票订几等座？")] == ["class"]
    assert index.search("午餐") == []


def test_knowledge_search_ranks_with_the_same_bm25():
    with Knowledge(":memory:") as memory:
        for chunk in CHUNKS:
            memory.put(chunk.id, chunk.text, "handbook")
        found = memory.search("code 6420 taxis")
    # Knowledge ranks a fact by its key and its text together.
    expected = BM25Index([Chunk(chunk.id, f"{chunk.id} {chunk.text}") for chunk in CHUNKS]).search("code 6420 taxis")
    assert [(row["key"], row["score"]) for row in found] == [(hit["id"], hit["score"]) for hit in expected]


def test_the_toy_embedder_counts_its_concepts_and_vectors_find_another_word_for_the_same_thing():
    assert EMBED("A cab, or two taxis, under code 7120") == [2.0, 1.0, 0.0, 0.0, 0.0]
    assert EMBED("It must be filed within 30 days.") == [0.0] * 5  # it knows only what it lists
    assert ToyEmbedder({"taxi": ["出租车", "的士"], "fare": ["fare"]})("坐出租车去机场, taxi fares") == [1.0, 0.0]
    index = VectorIndex(CHUNKS, EMBED)
    hits = index.search("Can I take a cab?")
    assert [hit["id"] for hit in hits] == ["a"] and hits[0]["score"] == pytest.approx(1.0)
    # Every code chunk points the same way: the vectors cannot tell 6420 from 6410.
    assert index.scores("code 6420")[1] == index.scores("code 6420")[2] == pytest.approx(2 / math.sqrt(5))
    assert cosine([1, 1], [1, 0]) == pytest.approx(1 / math.sqrt(2)) and cosine([0, 0], [1, 0]) == 0


def test_an_embedder_s_vectors_and_the_chunk_ids_are_checked_where_they_enter():
    with pytest.raises(ValueError, match="numbers after 2"):
        VectorIndex(CHUNKS[:2], lambda text: [1.0, 0.0] if text.startswith("Taxis") else [1.0, 0.0, 0.0])
    with pytest.raises(ValueError, match="finite"):
        VectorIndex(CHUNKS[:1], lambda text: [math.nan, 1.0])
    with pytest.raises(ValueError, match="finite"):
        VectorIndex(CHUNKS[:1], lambda text: [])
    index = VectorIndex(CHUNKS[:1], lambda text: [1.0] * (2 if text.startswith("Taxis") else 3))
    with pytest.raises(ValueError, match="numbers after 2"):
        index.search("a question")
    with pytest.raises(ValueError, match="id of its own"):
        BM25Index([CHUNKS[0], CHUNKS[0]])


def test_reciprocal_rank_fusion_adds_one_over_sixty_plus_the_rank_from_each_ranking():
    bm25 = [{"id": "b", "score": 5.0}, {"id": "c", "score": 2.5}, {"id": "e", "score": 1.0}]
    vectors = [{"id": "e", "score": 1.0}, {"id": "b", "score": 0.9}]
    fused = fuse({"bm25": bm25, "vectors": vectors})
    assert [hit["id"] for hit in fused] == ["b", "e", "c"]
    assert fused[0]["score"] == 1 / 61 + 1 / 62 and fused[0]["ranks"] == {"bm25": 1, "vectors": 2}
    assert fused[1]["score"] == 1 / 63 + 1 / 61 and fused[1]["ranks"] == {"bm25": 3, "vectors": 1}
    assert fused[2]["score"] == 1 / 62
    # A tie keeps the better rank first, then the order of the rankings.
    tied = fuse({"bm25": [{"id": "x"}], "vectors": [{"id": "y"}]}, k=1)
    assert [(hit["id"], hit["score"]) for hit in tied] == [("x", 0.5), ("y", 0.5)]


def test_hybrid_search_finds_both_another_word_and_an_exact_code():
    index = HybridIndex(CHUNKS, EMBED)
    assert index.search("Is a cab covered?", 1)[0]["id"] == "a"  # vectors: cab is taxis
    first = index.search("What goes under code 6420?", 1)[0]
    assert first["id"] == "b" and first["ranks"] == {"bm25": 1, "vectors": 1}
    # `depth` is how many candidates each index hands to the fusion.
    shallow = index.search("code 6410", 5, depth=1)
    assert [hit["id"] for hit in shallow] == ["c", "b"]


def test_a_reranker_reorders_the_fused_candidates_and_its_answer_is_checked():
    index = HybridIndex(CHUNKS, EMBED)
    seen = []

    def rerank(query, texts):
        seen.append((query, texts))
        return [1.0 if "6410" in text else 0.0 for text in texts]

    hits = index.search("code 6420", 2, rerank=rerank)
    assert [hit["id"] for hit in hits] == ["c", "b"] and hits[0]["relevance"] == 1.0
    assert seen[0][0] == "code 6420" and len(seen[0][1]) == 2  # every fused candidate, before `limit`
    with pytest.raises(ValueError, match="one finite score"):
        index.search("code", rerank=lambda query, texts: [1.0])
    with pytest.raises(ValueError, match="one finite score"):
        index.search("code", rerank=lambda query, texts: [math.inf] * len(texts))


def test_contextual_chunks_ask_once_per_chunk_with_the_document_first_and_keep_their_text():
    document = "# Mileage\nClaim mileage for a private car.\nIt must be filed within 30 days."
    sent = []

    def model(messages, **params):
        sent.append((messages, params))
        chunk = messages[0]["content"].split("<chunk>\n")[1].split("\n</chunk>")[0]
        return reply("The deadline for a mileage claim." if chunk.startswith("It") else "The mileage rate.")

    chunks = [Chunk("m1", "Claim mileage for a private car."), Chunk("m2", "It must be filed within 30 days.")]
    written = contextualize(chunks, document, ScriptedClient(model), "offline", max_tokens=100)
    assert [chunk.text for chunk in written] == [chunk.text for chunk in chunks]
    assert written[1].context == "The deadline for a mileage claim."
    assert written[1].indexed == "The deadline for a mileage claim.\nIt must be filed within 30 days."
    # One request a chunk; each starts with the same document, so only what follows it differs.
    assert len(sent) == 2 and all(params == {"model": "offline", "max_tokens": 100} for _, params in sent)
    prompts = [messages[0]["content"] for messages, _ in sent]
    assert prompts[1] == CONTEXT_PROMPT.format(document=document, chunk=chunks[1].text)
    start = prompts[0].index("<chunk>")
    assert prompts[0][:start] == prompts[1][:start] and document in prompts[0][:start]
    # Only the context makes the chunk findable; what the hit carries is the chunk's own text.
    question = "How long do I have for a mileage claim?"
    assert [hit["id"] for hit in BM25Index(chunks).search(question)] == ["m1"]
    assert VectorIndex(chunks, EMBED).scores(question)[1] == 0
    assert BM25Index(written).scores(question)[1] > 0
    found = VectorIndex(written, EMBED).search(question, 1)[0]
    assert found["id"] == "m2" and found["text"] == "It must be filed within 30 days."


@pytest.mark.parametrize("answer", [reply("cut short", finish="length"), reply("   "), reply(None, refusal="No."),
                                    reply(None, tool_calls=[{"id": "x", "type": "function",
                                                             "function": {"name": "f", "arguments": "{}"}}])])
def test_a_context_that_is_not_a_finished_text_answer_is_refused(answer):
    with pytest.raises(ExtractionError, match="chunk m1"):
        contextualize([Chunk("m1", "Text.")], "Text.", ScriptedClient(lambda **_: answer), "offline")
