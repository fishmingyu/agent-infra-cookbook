"""Phase 11, offline: four search indexes over the July expense handbook, and which of five questions each answers.

The handbook is cut into chunks of one sentence, and five questions from the July report are asked of four indexes.
BM25 scores the words a chunk shares with the question, so for "a cab to the airport" it ranks the chunk on taxis
third, behind two that share common words such as "a", "to" and "is". Vectors score meaning, so they find the
taxis, but every category code means the same to them, and they rank code 6420 second. Hybrid search fuses the
two rankings by reciprocal rank fusion and puts both first. "It must be filed within 30 days." names neither
mileage nor a claim, so none of the three finds it, until a model has written each chunk's context and the context
is indexed in front of the chunk.

`ToyEmbedder` stands in for an embedding model: a table of twelve concepts written by hand, each one dimension, so
a score can be followed by eye. It is not a model and knows only the phrases it lists. Scripted replies stand in for
the model that writes the contexts, written in advance as a model given the handbook and one chunk might write
them. Each of those requests starts with the whole handbook, so with a document long enough to cache a provider's
prefix cache would read it from its cache after the first; this handbook, about a hundred words, is too short.
"""

import json
import re

from agent import ScriptedClient
from agent.ext.memory.indexes import BM25Index, Chunk, HybridIndex, ToyEmbedder, VectorIndex, contextualize

HANDBOOK = """# Travel
Book trains in standard class.
Taxis are covered when no train runs.
Travel over 500 EUR needs approval before booking.

# Meals
Meals on a trip are covered up to 40 EUR a day.
Client dinners go under category code 6420.
Team lunches and drinks go under category code 6410.

# Training
Conference fees for staff abroad go under category code 7120.
Courses need approval from your manager.

# Mileage
Claim mileage for a private car at 0.30 EUR per kilometre.
It must be filed within 30 days.

# Receipts
Every expense needs an itemized receipt.
A card statement is not a receipt."""

# The toy embedder's table: each concept is a dimension, counted by the phrases listed for it.
CONCEPTS = {
    "taxi": ["taxi", "taxis", "cab", "cabs"],
    "train": ["train", "trains", "rail"],
    "flight": ["flight", "flights", "airport", "plane"],
    "meal": ["meal", "meals", "dinner", "dinners", "lunch", "lunches"],
    "drink": ["drink", "drinks", "wine", "alcohol"],
    "code": ["code", "category"],
    "training": ["course", "courses", "training"],
    "approval": ["approval", "approve", "permission"],
    "mileage": ["mileage", "private car", "kilometre"],
    "deadline": ["how long", "deadline", "due"],
    "receipt": ["receipt", "receipts", "proof"],
    "payment": ["card", "statement", "bank"],
}

# What the model writes for each chunk, given the whole handbook and that chunk.
CONTEXTS = {
    "Book trains in standard class.": "The Travel section of the July expense handbook: the class of a train ticket.",
    "Taxis are covered when no train runs.":
        "The Travel section of the July expense handbook: when a taxi is refunded.",
    "Travel over 500 EUR needs approval before booking.":
        "The Travel section of the July expense handbook: approval for an expensive trip.",
    "Meals on a trip are covered up to 40 EUR a day.":
        "The Meals section of the July expense handbook: the daily limit for meals.",
    "Client dinners go under category code 6420.":
        "The Meals section of the July expense handbook: the category code for client dinners.",
    "Team lunches and drinks go under category code 6410.":
        "The Meals section of the July expense handbook: the category code for team lunches.",
    "Conference fees for staff abroad go under category code 7120.":
        "The Training section of the July expense handbook: the category code for conference fees.",
    "Courses need approval from your manager.":
        "The Training section of the July expense handbook: approval for a course.",
    "Claim mileage for a private car at 0.30 EUR per kilometre.":
        "The Mileage section of the July expense handbook: the rate for a private car.",
    "It must be filed within 30 days.":
        "The Mileage section of the July expense handbook: the deadline for a mileage claim.",
    "Every expense needs an itemized receipt.":
        "The Receipts section of the July expense handbook: the receipt every claim needs.",
    "A card statement is not a receipt.": "The Receipts section of the July expense handbook: what is not a receipt.",
}

# Five questions from the July report, each with the chunk that answers it.
QUESTIONS = [
    ("Is a cab to the airport covered?", "Taxis are covered when no train runs."),
    ("What goes under code 6420?", "Client dinners go under category code 6420."),
    ("How long do I have to file a mileage claim?", "It must be filed within 30 days."),
    ("Do I need approval before booking travel?", "Travel over 500 EUR needs approval before booking."),
    ("Is a card statement enough?", "A card statement is not a receipt."),
]


def chunks(text: str) -> list[Chunk]:
    """Each sentence of `text` as a chunk named by its line; headings are left out."""
    return [Chunk(f"handbook.md:{number}", line) for number, line in enumerate(text.splitlines(), 1)
            if line and not line.startswith("#")]


def writer(messages, **params):
    """The scripted model: it reads the chunk out of the prompt and answers with the context written for it."""
    chunk = re.search(r"<chunk>\n(.*)\n</chunk>", messages[-1]["content"]).group(1)
    message = {"role": "assistant", "content": CONTEXTS[chunk]}
    return json.dumps({"model": "offline", "choices": [{"message": message, "finish_reason": "stop"}]})


def vector(embed: ToyEmbedder, text: str) -> str:
    """A toy vector by the names of its dimensions, leaving out the zeros."""
    named = [f"{name} {value:g}" for name, value in zip(CONCEPTS, embed(text)) if value]
    return ", ".join(named) or "all zeros"


def hit(found: dict) -> str:
    """A hit as its chunk and score; a fused hit also says where each ranking put it."""
    if "ranks" not in found:
        return f"{found['id']} {found['score']:.2f}"
    ranks = ", ".join(f"{name} {rank}" for name, rank in found["ranks"].items())
    return f"{found['id']} {found['score']:.4f} ({ranks})"


def rank(hits: list[dict], text: str) -> int | None:
    """Where the chunk with `text` stands among `hits`, from 1, or None."""
    return next((number for number, found in enumerate(hits, 1) if found["text"] == text), None)


def main():
    plain = chunks(HANDBOOK)
    embed = ToyEmbedder(CONCEPTS)
    written = contextualize(plain, HANDBOOK, ScriptedClient(writer), "offline", max_tokens=100)
    hybrid, contextual = HybridIndex(plain, embed), HybridIndex(written, embed)
    print(f"handbook.md: {len(plain)} chunks, {sum(hybrid.bm25.lengths)} words")
    print(f"contexts: {len(written)} requests, each starting with the whole handbook; "
          f"{sum(contextual.bm25.lengths)} words with them")
    for chunk in written:
        if chunk.text.startswith("It "):
            print(f"  {chunk.id}  {chunk.text}")
            print(f"  context: {chunk.context}")
    indexes = {"bm25": BM25Index(plain).search, "vectors": VectorIndex(plain, embed).search,
               "hybrid": hybrid.search, "contextual": contextual.search}
    found = {name: [] for name in indexes}
    for question, answer in QUESTIONS:
        print()
        print(question)
        print(f"  answer: {next(chunk.id for chunk in plain if chunk.text == answer)}  {answer}")
        print(f"  vectors: question {vector(embed, question)}; answer {vector(embed, answer)}")
        for name, search in indexes.items():
            hits = search(question, 3)
            found[name].append(rank(hits, answer))
            print(f"  {name:<10}  " + ("  ".join(map(hit, hits)) or "nothing"))
    print()
    print("where each index ranks the answer")
    print(f"  {'':<44}" + "".join(f"{name:>11}" for name in indexes))
    for number, (question, _) in enumerate(QUESTIONS):
        print(f"  {question:<44}" + "".join(f"{found[name][number] or '-':>11}" for name in indexes))
    print(f"  {'found first':<44}" + "".join(f"{found[name].count(1)}/{len(QUESTIONS)}".rjust(11) for name in indexes))


if __name__ == "__main__":
    main()
