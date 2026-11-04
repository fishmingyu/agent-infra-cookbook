"""summarize_with_prefix: a summary request resends the last request, so a provider's prompt cache serves it."""

import json

import pytest

from agent import Agent, Hook, JSONSession, Tool
from agent.context.compaction import SUMMARY_PROMPT, estimate_tokens, model_view
from agent.errors import status_error
from agent.model.client import ScriptedClient

NUMBERS = {"type": "object", "properties": {"a": {"type": "number"}, "b": {"type": "number"}}}
ADD = Tool("add", "Add two numbers.", NUMBERS, lambda a, b: a + b)
READ = Tool("read", "Read a page.", {"type": "object", "properties": {}}, lambda: "w" * 9000)


def reply(content=None, calls=None, usage=None):
    message = {"role": "assistant", "content": content}
    if calls:
        message["tool_calls"] = calls
    return json.dumps({"choices": [{"message": message, "finish_reason": "tool_calls" if calls else "stop"}],
                       "usage": usage})


def call(call_id, tool="add", **arguments):
    return {"id": call_id, "type": "function", "function": {"name": tool, "arguments": json.dumps(arguments)}}


def is_prefix_summary(messages):
    last = messages[-1]
    return last["role"] == "user" and last["content"].startswith("Stop working on the task for this one reply")


def is_transcript_summary(messages):
    return messages[0] == {"role": "system", "content": SUMMARY_PROMPT}


class Provider:
    """Scripted turns; summary requests answered by `summaries` in order. Records every request."""

    def __init__(self, turns, summaries=(reply("Short summary.", usage={"prompt_tokens": 7}),)):
        self.turns, self.summaries, self.requests = list(turns), list(summaries), []

    def respond(self, messages, **options):
        self.requests.append({"messages": json.loads(json.dumps(messages)), **options})
        answer = (self.summaries if is_prefix_summary(messages) or is_transcript_summary(messages)
                  else self.turns).pop(0)
        if isinstance(answer, Exception):
            raise answer
        return answer

    def turn_requests(self):
        return [r for r in self.requests if not is_prefix_summary(r["messages"])
                and not is_transcript_summary(r["messages"])]

    def summary_requests(self):
        return [r for r in self.requests if is_prefix_summary(r["messages"]) or is_transcript_summary(r["messages"])]


def as_stream(respond):
    def streamed(messages, **options):
        raw = json.loads(respond(messages, **options))
        choice = raw["choices"][0]
        delta = {"content": choice["message"]["content"]}
        if "tool_calls" in choice["message"]:
            delta["tool_calls"] = [{"index": i, **c} for i, c in enumerate(choice["message"]["tool_calls"])]
        chunks = [{"choices": [{"index": 0, "delta": delta}]},
                  {"choices": [{"index": 0, "delta": {}, "finish_reason": choice["finish_reason"]}],
                   "usage": raw["usage"]}]
        return iter([line for chunk in chunks for line in (f"data: {json.dumps(chunk)}", "")] + ["data: [DONE]", ""])
    return streamed


def agent(**options):
    options = {"model": "m", "tools": [ADD], "system_prompt": "Be brief.", "compact_at": 0.5,
               "context_window": 1000, "summarize_with_prefix": True, **options}
    return Agent(**options)


def markers(session):
    return [item for item in session.get_items() if item["role"] == "compaction"]


@pytest.mark.parametrize("streaming", [False, True])
def test_after_a_run_the_summary_resends_its_last_request(streaming):
    provider = Provider([reply("one " * 100, usage={"prompt_tokens": 400, "completion_tokens": 200})])
    session = JSONSession()
    client = ScriptedClient(provider.respond, stream=as_stream(provider.respond))
    if streaming:
        result = list(agent().run_stream("first " * 100, session=session, client=client))[-1]["result"]
    else:
        result = agent().run("first " * 100, session=session, client=client)
    (turn,), (summary,) = provider.turn_requests(), provider.summary_requests()
    assert summary["messages"][:-1] == [*turn["messages"], {"role": "assistant", "content": "one " * 100}]
    assert summary["tools"] == turn["tools"] and summary["model"] == turn["model"]  # the same prefix, for the cache
    assert "All of it will be replaced" in summary["messages"][-1]["content"]  # nothing is kept after this one
    assert result.compacted and result.compactions == [{"prompt_tokens": 7}]
    assert markers(session)[0]["summary"] == "Short summary."


def test_before_a_request_the_summary_resends_the_previous_one_and_what_followed():
    # At compact_at 0.8 the prefix form needs a window over about 41k tokens: the 20% left must hold
    # the summary, up to 8192 tokens.
    pages = Tool("read", "Read a page.", {"type": "object", "properties": {"name": {"type": "string"}}},
                 lambda name: f"{name}: " + "w" * 30_000)
    def page(name, prompt_tokens):
        usage = {"prompt_tokens": prompt_tokens, "completion_tokens": 10}
        return reply(calls=[call(name, "read", name=name)], usage=usage)
    provider = Provider([page("a", 1000), page("b", 15_000), page("c", 30_000),
                         reply("done", usage={"prompt_tokens": 20_000, "completion_tokens": 5})])
    session = JSONSession()
    result = agent(tools=[pages], compact_at=0.8, context_window=50_000).run(
        "read a, b and c", session=session, client=ScriptedClient(provider.respond))
    turns, (summary,) = provider.turn_requests(), provider.summary_requests()
    previous = turns[2]["messages"]  # the request whose answer, page c, took the context past compact_at
    added = summary["messages"][len(previous):-1]
    assert summary["messages"][:len(previous)] == previous
    assert [m["role"] for m in added] == ["assistant", "tool"] and added[0]["tool_calls"][0]["id"] == "c"
    assert "Its last" in summary["messages"][-1]["content"]
    assert result.content == "done" and result.compacted


def test_the_summary_resends_the_request_as_the_hooks_changed_it():
    class Reminder(Hook):
        def before_request(self, request):
            request.system += "\nRemember the budget."
            return request

    provider = Provider([reply("one " * 100, usage={"prompt_tokens": 400, "completion_tokens": 200})])
    agent(hooks=[Reminder()]).run("first " * 100, session=JSONSession(), client=ScriptedClient(provider.respond))
    (summary,) = provider.summary_requests()
    assert summary["messages"][0] == {"role": "system", "content": "Be brief.\nRemember the budget."}


@pytest.mark.parametrize('prefix', [False, True])
def test_filtered_requests_cannot_replace_history_the_summary_never_received(prefix):
    from dataclasses import replace
    class CurrentOnly(Hook):
        def before_request(self, request):
            return replace(request, messages=request.messages[-1:])
    session = JSONSession()
    session.add_items([{'role': 'user', 'content': 'Favorite color GREEN. ' + 'old ' * 600},
                       {'role': 'assistant', 'content': 'ack ' * 100}])
    summaries = []
    def respond(messages, **options):
        text = json.dumps(messages)
        if is_prefix_summary(messages) or is_transcript_summary(messages):
            summaries.append(messages)
            return reply('Favorite color GREEN; task answered.' if 'GREEN' in text else 'Task answered.',
                         usage={'prompt_tokens': estimate_tokens(messages), 'completion_tokens': 10})
        answer = 'answer ' * 250
        return reply(answer, usage={'prompt_tokens': estimate_tokens(messages),
                     'completion_tokens': estimate_tokens([{'role': 'assistant', 'content': answer}])})
    agent(hooks=[CurrentOnly()], tools=[], context_window=2000, compact_at=0.4,
          summarize_with_prefix=prefix).run('current ' * 100, session=session, client=ScriptedClient(respond))
    assert len(summaries) == 2 and all(is_transcript_summary(messages) for messages in summaries)
    assert all('GREEN' in json.dumps(messages) for messages in summaries)
    assert 'GREEN' in json.dumps(model_view(session.get_items(), 2000))


def test_additive_message_hooks_still_allow_prefix_reuse():
    from dataclasses import replace
    class Reminder(Hook):
        def before_request(self, request):
            return replace(request, messages=[{'role': 'user', 'content': 'Note.'}, *request.messages])
    provider = Provider([reply('one ' * 100, usage={'prompt_tokens': 400, 'completion_tokens': 200})])
    agent(hooks=[Reminder()]).run('first ' * 100, session=JSONSession(), client=ScriptedClient(provider.respond))
    summary, = provider.summary_requests()
    assert is_prefix_summary(summary['messages']) and summary['messages'][1]['content'] == 'Note.'


def test_off_by_default_and_for_manual_compaction_the_transcript_is_sent():
    provider = Provider([reply("one " * 100, usage={"prompt_tokens": 400, "completion_tokens": 200}),
                         reply("two " * 100, usage={"prompt_tokens": 100, "completion_tokens": 5})],
                        summaries=[reply("Short."), reply("Shorter.")])
    session, client = JSONSession(), ScriptedClient(provider.respond)
    agent(summarize_with_prefix=False).run("first " * 100, session=session, client=client)
    agent().run("second " * 100, session=session, client=client, compact_after_run=False)
    agent().compact(session, client=client)  # no request of a run to resend
    assert [is_transcript_summary(r["messages"]) for r in provider.summary_requests()] == [True, True]


def test_a_request_too_large_to_resend_falls_back_to_the_transcript():
    provider = Provider([reply(calls=[call("r", "read")], usage={"prompt_tokens": 100, "completion_tokens": 5}),
                         reply("read it", usage={"prompt_tokens": 3700, "completion_tokens": 5})])
    session = JSONSession()
    result = agent(tools=[READ], compact_at=0.9, context_window=4000).run(
        "read the page", session=session, client=ScriptedClient(provider.respond))
    (summary,) = provider.summary_requests()
    # The page alone leaves no room for a summary in the prefix form; the transcript shortens it.
    assert is_transcript_summary(summary["messages"]) and result.compacted


@pytest.mark.parametrize("first", [reply(calls=[call("x", a=1, b=2)], usage={"prompt_tokens": 9}),
                                   status_error(500, "upstream failed")])
def test_a_reply_that_is_no_summary_falls_back_to_the_transcript(first):
    provider = Provider([reply("one " * 100, usage={"prompt_tokens": 400, "completion_tokens": 200})],
                        summaries=[first, reply("Short summary.", usage={"prompt_tokens": 7})])
    session = JSONSession()
    result = agent().run("first " * 100, session=session, client=ScriptedClient(provider.respond))
    prefix, transcript = provider.summary_requests()
    assert is_prefix_summary(prefix["messages"]) and is_transcript_summary(transcript["messages"])
    assert result.compacted and markers(session)[0]["summary"] == "Short summary."
    assert result.compactions[-1] == {"prompt_tokens": 7}  # the tool call's usage is counted before it
    assert len(result.compactions) == (2 if isinstance(first, str) else 1)
