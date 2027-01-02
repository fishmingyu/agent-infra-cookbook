"""Phase 6, offline: a provider reads the longest unchanged start of each request from its cache.

The report assistant answers the same three July questions in four conversations. With a stable system prompt
each request begins with the whole of the one before, so most of it is read from the cache. With the time at the
top of the system prompt the cache stops there: every request is read again from the system prompt on. With the clock
at the end of each new message instead, where each time stays, each request begins with the whole of the one before
again. A conversation that compacts starts again from its summary: the summary request, which repeats the last request
up to the turn it keeps, comes from the cache, and the request after it is cached only as far as the system prompt.

The provider is simulated. `PrefixCache` estimates the tokens of each part of a request in the order a provider
reads them (each tool definition, the system prompt, then each message), finds the longest run of leading parts
that an earlier request to the same model began with, and reports it as `usage.prompt_tokens_details.cached_tokens`.
Real providers cache up to breakpoints: OpenAI places its own, from GPT-5.6 at the end of the latest message, and
Claude caches only up to a `cache_control` breakpoint the request sets. This simulation counts whole parts, and
like OpenAI's newer models caches nothing shorter than 1,024 tokens.
"""

from dataclasses import replace
from itertools import count
import json
import re

from agent import Agent, Hook, JSONSession, ScriptedClient, Tool
from agent.context.compaction import PREFIX_INSTRUCTION, SUMMARY_PROMPT
from agent.messages import estimate_tokens

MINIMUM = 1024  # OpenAI's newer models cache no prompt shorter than this
SYSTEM = ("You help Ada prepare the monthly expense report.\n"
          "Read receipts with read_receipts before you state an amount, and never guess one.\n"
          "Check a doubtful expense with read_policy, and add a category to the report with add_to_report.\n"
          "Answer in one or two sentences, in EUR, with the number of receipts behind each total.")
QUESTIONS = ["What did I spend on travel in July?", "And on meals?", "Add both to the July report."]
# The July receipts of two categories, as (day, merchant, cents).
RECEIPTS = {
    "travel": [(2, "Rail Europe", 18420), (2, "Taxi Lyon", 2650), (3, "Hotel Bellecour", 31200),
               (9, "Lufthansa", 24890), (9, "Airport bus", 1200), (10, "Hotel Adlon", 28800),
               (16, "Rail Europe", 9640), (23, "Taxi Paris", 3180), (24, "Air France", 21660)],
    "meals": [(2, "Café Rive", 1850), (3, "Brasserie Georges", 4620), (3, "Boulangerie", 640),
              (9, "Kantine Mitte", 1290), (10, "Restaurant Tim Raue", 9800), (10, "Späti", 420),
              (16, "Le Train Bleu", 6350), (17, "Café Rive", 1720), (23, "Bistro Paul", 3890),
              (24, "Pret", 1150), (24, "Le Comptoir", 5240), (30, "Sushi Shop", 2780)],
}
REPORT: dict[str, str] = {}  # the July report's line for each category


def read_receipts(category: str, month: str = "2026-07", include_rejected: bool = False) -> list[dict]:
    return [{"date": f"{month}-{day:02}", "merchant": merchant, "amount_eur": cents / 100, "itemized": True}
            for day, merchant, cents in RECEIPTS.get(category, [])]


def read_policy(topic: str) -> str:
    return f"The policy on {topic}: an itemized receipt is required, and a card statement is not one."


def add_to_report(category: str, amount_eur: float, receipts: int, month: str = "2026-07", note: str = "") -> dict:
    REPORT[category] = f"{amount_eur:,.2f} EUR ({receipts} receipts)"
    return {"month": month, "lines": len(REPORT)}


# Definitions as full as an application's own. They come first in every request, and their 1,046 tokens are more
# than MINIMUM on their own.
CATEGORY = {"type": "string", "enum": ["travel", "meals", "lodging", "software", "hardware", "training", "office"],
            "description": "The expense category, as the report names it."}
MONTH = {"type": "string", "pattern": "^[0-9]{4}-[0-9]{2}$",
         "description": "The month the expenses belong to, as YYYY-MM, such as 2026-07 for July 2026."}
TOOLS = [
    Tool("read_receipts",
         "Read the receipts of one expense category for one month. Returns a list of receipts, each with its date, "
         "the merchant, the amount in EUR and whether an itemized receipt is attached. Use it before you total a "
         "category or answer a question about one, and never estimate an amount from memory. Receipts that "
         "finance rejected are left out unless include_rejected is true; say so when you include them. A month "
         "with no receipts returns an empty list, which is not an error.",
         {"type": "object", "properties": {
             "category": CATEGORY, "month": MONTH,
             "include_rejected": {"type": "boolean", "description": "Also return receipts finance rejected, each "
                                  "marked as such. Leave it false for a total that goes into a report."}},
          "required": ["category"]}, read_receipts),
    Tool("read_policy",
         "Read the company's expense policy on one topic, such as hotel refunds, per diem limits, alcohol, client "
         "dinners, mileage or software subscriptions. Returns the policy's own words, which you may quote. Use it "
         "when an expense looks doubtful, when the user asks whether something can be claimed, or before you "
         "explain why finance rejected a receipt. The policy changes rarely, so one read per topic in a "
         "conversation is enough.",
         {"type": "object", "properties": {
             "topic": {"type": "string", "description": "A short topic in plain words, such as \"hotel refunds\" "
                       "or \"client dinners\". Name one topic per call."}},
          "required": ["topic"]}, read_policy),
    Tool("add_to_report",
         "Add one category's total to a month's expense report draft, or replace the line that category already "
         "has. Returns the month and how many lines the draft holds. Add a category only once you have read its "
         "receipts in this conversation, with the total and the count those receipts give. The draft is shared "
         "with finance, so write the note for a reader who has not seen this conversation.",
         {"type": "object", "properties": {
             "category": CATEGORY, "month": MONTH,
             "amount_eur": {"type": "number", "description": "The category's total in EUR, to the cent."},
             "receipts": {"type": "integer", "description": "How many receipts the total adds up."},
             "note": {"type": "string", "description": "A short note for finance, such as a receipt that is "
                      "missing or an expense that needed the policy. Leave it empty when there is nothing to say."}},
          "required": ["category", "amount_eur", "receipts"]}, add_to_report),
]


def cached_prefix(parts: list[dict], earlier: list[list[dict]]) -> int:
    """Tokens of the longest run of leading parts that one of the `earlier` requests also began with.

    A part is one tool definition or one message, and the run stops at the first part that differs. A run shorter
    than MINIMUM tokens is not cached.
    """
    best = 0
    for before in earlier:
        tokens = 0
        for part, other in zip(parts, before):
            if part != other:
                break
            tokens += estimate_tokens([part])
        best = max(best, tokens)
    return best if best >= MINIMUM else 0


class PrefixCache:
    """A scripted provider with a prefix cache: it answers with `reply` and reports what its cache covered."""

    def __init__(self, reply):
        self.reply, self.seen = reply, {}  # the requests sent to each model, as their parts in order

    def __call__(self, messages, model, tools=(), **params):
        parts = [*tools, *messages]
        earlier = self.seen.setdefault(model, [])
        cached = cached_prefix(parts, earlier)
        earlier.append(parts)
        body = json.loads(self.reply(messages))
        body["usage"] = {"prompt_tokens": sum(estimate_tokens([part]) for part in parts), "completion_tokens": 20,
                         "prompt_tokens_details": {"cached_tokens": cached}}
        return json.dumps(body)


TOTAL = re.compile(r"(\w+) in July came to ([\d,]+\.\d\d) EUR over (\d+) receipts")


def reply(messages):
    """Authored replies: a summary when asked for one, otherwise a read, a total or the report's lines.

    A total is taken from what the assistant said, in the history or in a summary of it."""
    def answer(content=None, calls=()):
        message = {"role": "assistant", "content": content}
        if calls:
            message["tool_calls"] = [{"id": f"call-{len(messages)}-{i}", "type": "function", "function": {
                "name": name, "arguments": json.dumps(arguments)}} for i, (name, arguments) in enumerate(calls)]
        return json.dumps({"model": "offline", "choices": [{"message": message,
                           "finish_reason": "tool_calls" if calls else "stop"}]})

    said = " ".join(message["content"] for message in messages[1:]
                    if message["role"] != "tool" and isinstance(message.get("content"), str))
    last = messages[-1]
    if last["content"] == PREFIX_INSTRUCTION or messages[0]["content"] == SUMMARY_PROMPT:
        totals = " ".join(match.group(0) + "." for match in TOTAL.finditer(said))
        return answer(f"Ada is preparing the July expense report. {totals} Next: the other categories, "
                      "then the report.")
    if last["role"] == "tool" and not last["content"].startswith("["):
        return answer("Added travel and meals to the July report.")
    if last["role"] == "tool":
        category = json.loads(messages[-2]["tool_calls"][0]["function"]["arguments"])["category"]
        receipts, _ = json.JSONDecoder().raw_decode(last["content"])  # the time may follow them
        return answer(f"{category.capitalize()} in July came to {sum(r['amount_eur'] for r in receipts):,.2f} EUR "
                      f"over {len(receipts)} receipts.")
    if "report" in last["content"]:
        return answer(calls=[("add_to_report", {"category": name.lower(), "amount_eur": float(amount.replace(",", "")),
                                                "receipts": int(count)})
                             for name, amount, count in TOTAL.findall(said)])
    return answer(calls=[("read_receipts", {"category": "meals" if "meals" in last["content"] else "travel",
                                             "month": "2026-07"})])


def clock():
    """The time, four seconds on at each look."""
    return (f"Today is Thursday 26 November, 09:41:{seconds:02}." for seconds in count(7, 4))


class TopClock(Hook):
    """Put the time at the top of the system prompt of every request, as an app might."""

    def __init__(self):
        self.time = clock()

    def before_request(self, request):
        return replace(request, system=f"{next(self.time)}\n{request.system}")


class EndClock(Hook):
    """Put the time at the end of each new message, where it stays.

    `stamp` writes it under a question before it is asked; `after_tool` puts it on a result before it is recorded."""

    def __init__(self):
        self.time = clock()

    def stamp(self, text):
        return f"{text}\n\n{next(self.time)}"

    def after_tool(self, call, message, request):
        return {**message, "content": self.stamp(message["content"])}


def cached(usage: dict) -> int:
    """The tokens a response's usage says were read from the cache."""
    return (usage.get("prompt_tokens_details") or {}).get("cached_tokens", 0)


def conversation(title: str, ask=str, **options) -> None:
    """Ask the three questions in one session, each as `ask` writes it, and print each request's prompt tokens, the
    cached part, and what no cache covered in all of them."""
    print(title)
    REPORT.clear()
    agent = Agent(model="offline", system_prompt=SYSTEM, tools=TOOLS, client=ScriptedClient(PrefixCache(reply)),
                  context_window=3000, **options)
    session, number, uncached = JSONSession(), 0, 0
    for question in QUESTIONS:
        result = agent.run(ask(question), session=session)
        for usage in result.usage:
            number += 1
            print(f"  request {number}  {usage['prompt_tokens']:>5,} tokens  {cached(usage):>5,} cached")
        for usage in result.compaction_usage:  # a summary made after the run, with the run's usage
            print(f"  summary    {usage['prompt_tokens']:>5,} tokens  {cached(usage):>5,} cached")
        uncached += sum(usage["prompt_tokens"] - cached(usage) for usage in result.usage + result.compaction_usage)
    print(f"  uncached   {uncached:>5,} tokens in all")
    print(f"  July report: {', '.join(f'{name} {line}' for name, line in REPORT.items())}")


def main():
    conversation("A stable system prompt", compact_at=None)
    conversation("The time at the top of the system prompt", compact_at=None, hooks=[TopClock()])
    end = EndClock()
    conversation("The time at the end of each new message", ask=end.stamp, compact_at=None, hooks=[end])
    conversation("A conversation that compacts", compact_at=0.7, summarize_with_prefix=True)


if __name__ == "__main__":
    main()
