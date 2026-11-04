"""summarize_with_prefix: a summary request resends the last request, so a provider's prompt cache serves it."""

import json
import threading

import pytest

from agent import Agent, Hook, JSONSession, SQLiteSession, Tool
from agent.context.compaction import SUMMARY_PROMPT, estimate_tokens, model_view
from agent.errors import Cancelled, status_error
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


class BackgroundProvider(Provider):
    """Hold summary responses until the caller has advanced or cancelled the conversation."""

    def __init__(self, turns, summaries):
        super().__init__(turns, summaries)
        self.started, self.release = threading.Event(), threading.Event()

    def respond(self, messages, **options):
        if is_prefix_summary(messages) or is_transcript_summary(messages):
            self.started.set()
            assert self.release.wait(5), "the summary was never released"
        return super().respond(messages, **options)


def background_run(runtime, session, client, prompt, streaming=False, **options):
    if streaming:
        return list(runtime.run_stream(prompt, session=session, client=client, **options))[-1]["result"]
    return runtime.run(prompt, session=session, client=client, **options)


def finish_background(runtime, session, provider):
    provider.release.set()
    runtime._background[id(session)].future.exception(timeout=5)


@pytest.mark.parametrize("streaming", [False, True])
@pytest.mark.parametrize("fallback", [False, True])
@pytest.mark.parametrize("storage", ["json", "sqlite"])
def test_background_summaries_reuse_the_prefix_and_keep_later_turns(tmp_path, streaming, fallback, storage):
    usage = {"prompt_tokens": 9}
    summaries = ([reply(calls=[call("unused", a=1, b=2)], usage=usage)] if fallback else [])
    provider = BackgroundProvider([reply("one " * 100, usage={"prompt_tokens": 400, "completion_tokens": 200}),
                                   reply("second answer", usage={"prompt_tokens": 10}),
                                   reply("done", usage={"prompt_tokens": 10})],
                                  [*summaries, reply("Short summary.", usage={"prompt_tokens": 7})])
    session = JSONSession() if storage == "json" else SQLiteSession(tmp_path / "session.db", "test")
    runtime = agent(compact_while_running=True)
    client = ScriptedClient(provider.respond, stream=as_stream(provider.respond))
    try:
        first = background_run(runtime, session, client, "first " * 100, streaming)
        assert provider.started.wait(5) and runtime.has_pending_compaction(session)
        second = background_run(runtime, session, client, "second question", streaming)
        assert not first.compactions and not second.compactions
        finish_background(runtime, session, provider)
        result = background_run(runtime, session, client, "third question", streaming)
        turn, second_turn, third_turn = provider.turn_requests()
        prefix, *transcript = provider.summary_requests()
        assert prefix["messages"][:-1] == [*turn["messages"], {"role": "assistant", "content": "one " * 100}]
        assert prefix["tools"] == turn["tools"] and prefix["model"] == turn["model"]
        assert "first " * 100 in json.dumps(second_turn["messages"])
        assert "first " * 100 not in json.dumps(third_turn["messages"])
        assert "second question" in json.dumps(third_turn["messages"])
        assert "second answer" in json.dumps(third_turn["messages"])
        assert len(transcript) == int(fallback) and all(is_transcript_summary(r["messages"]) for r in transcript)
        assert result.compacted and result.compactions == ([usage] if fallback else []) + [{"prompt_tokens": 7}]
        assert markers(session)[0]["added"] == 3  # second turn and the third question admitted before collection
        assert not runtime.has_pending_compaction(session)
    finally:
        provider.release.set()
        if storage == "sqlite":
            session.close()


def test_background_prefix_and_failed_fallback_keep_both_partial_usage_records():
    prefix_error, transcript_error = status_error(500, "prefix failed"), status_error(500, "transcript failed")
    prefix_error.partial, transcript_error.partial = {"usage": {"prompt_tokens": 4}}, {"usage": {"prompt_tokens": 5}}
    provider = BackgroundProvider([reply("one " * 100, usage={"prompt_tokens": 600}), reply("done")],
                                  [prefix_error, transcript_error])
    runtime, session = agent(compact_while_running=True), JSONSession()
    client = ScriptedClient(provider.respond)
    runtime.run("first " * 100, session=session, client=client)
    assert provider.started.wait(5)
    finish_background(runtime, session, provider)
    result = runtime.run("next", session=session, client=client)
    assert result.compactions == [{"prompt_tokens": 4}, {"prompt_tokens": 5}]
    assert result.content == "done" and not result.compacted and not markers(session)
    assert not runtime.has_pending_compaction(session)


def test_a_background_prefix_is_frozen_before_later_hooks_change_the_schema():
    from dataclasses import replace
    tool = Tool("read", "Read", {"type": "object", "description": "original"}, lambda: "read")

    class Change(Hook):
        def before_request(self, request):
            if request.messages[-1]["content"] == "next":
                tool.parameters["description"] = "changed"
            return replace(request, model="routed", system="Hooked system.")

    provider = BackgroundProvider([reply("one " * 100, usage={"prompt_tokens": 600}), reply("done")],
                                  [reply("Short summary.")])
    runtime, session = agent(compact_while_running=True, tools=[tool], hooks=[Change()]), JSONSession()
    client = ScriptedClient(provider.respond)
    runtime.run("first " * 100, session=session, client=client)
    assert provider.started.wait(5)
    runtime.run("next", session=session, client=client)
    finish_background(runtime, session, provider)
    assert runtime.apply_pending_compaction(session)
    (prefix,) = provider.summary_requests()
    assert prefix["model"] == "routed" and prefix["messages"][0]["content"] == "Hooked system."
    assert prefix["tools"][0]["function"]["parameters"]["description"] == "original"
    assert provider.turn_requests()[1]["tools"][0]["function"]["parameters"]["description"] == "changed"


@pytest.mark.parametrize("ready_before_resume", [False, True])
def test_cancellation_during_a_background_prefix_wait_preserves_both_fallback_responses(ready_before_resume):
    provider = BackgroundProvider([reply("one " * 100, usage={"prompt_tokens": 600}), reply("done")],
                                  [reply(calls=[call("unused", a=1, b=2)], usage={"prompt_tokens": 9}),
                                   reply("Short summary.", usage={"prompt_tokens": 7})])
    runtime, session, cancel = agent(compact_while_running=True), JSONSession(), threading.Event()
    client = ScriptedClient(provider.respond, stream=as_stream(provider.respond))
    runtime.run("first " * 100, session=session, client=client)
    assert provider.started.wait(5)
    with pytest.raises(Cancelled) as stopped:
        for event in runtime.run_stream("next " * 500, session=session, client=client, cancel=cancel):
            if event["type"] == "compacting":
                cancel.set()
                if ready_before_resume:
                    finish_background(runtime, session, provider)
    assert runtime.has_pending_compaction(session) and stopped.value.run.compactions == []
    finish_background(runtime, session, provider)
    result = runtime.resume(session, client=client)
    assert result.compacted and result.compactions == [{"prompt_tokens": 9}, {"prompt_tokens": 7}]
    assert not runtime.has_pending_compaction(session)


def test_a_failed_store_retries_a_background_prefix_without_repeating_either_request():
    class Store(JSONSession):
        fail = False

        def add_items(self, items):
            if self.fail and any(item["role"] == "compaction" for item in items):
                raise OSError("storage unavailable")
            return super().add_items(items)

    provider = BackgroundProvider([reply("one " * 100, usage={"prompt_tokens": 600}), reply("done")],
                                  [reply(calls=[call("unused", a=1, b=2)], usage={"prompt_tokens": 9}),
                                   reply("Short summary.", usage={"prompt_tokens": 7})])
    runtime, session = agent(compact_while_running=True), Store()
    client = ScriptedClient(provider.respond)
    runtime.run("first " * 100, session=session, client=client)
    assert provider.started.wait(5)
    finish_background(runtime, session, provider)
    session.fail = True
    with pytest.raises(OSError, match="storage unavailable") as stopped:
        runtime.run("next", session=session, client=client)
    assert stopped.value.run.compactions == [{"prompt_tokens": 9}, {"prompt_tokens": 7}]
    assert runtime.has_pending_compaction(session)
    session.fail = False
    result = runtime.resume(session, client=client)
    assert result.compacted and result.compactions == []
    assert len(provider.summary_requests()) == 2 and len(markers(session)) == 1


def test_background_prefix_falls_back_when_hooks_omit_original_history():
    from dataclasses import replace

    class CurrentOnly(Hook):
        def before_request(self, request):
            return replace(request, messages=request.messages[-1:])

    provider = BackgroundProvider([reply("one " * 100, usage={"prompt_tokens": 600})],
                                  [reply("Favorite color GREEN; task answered.")])
    runtime, session = agent(compact_while_running=True, hooks=[CurrentOnly()]), JSONSession()
    session.add_items([{"role": "user", "content": "Favorite color GREEN."},
                       {"role": "assistant", "content": "Noted."}])
    runtime.run("current " * 100, session=session, client=ScriptedClient(provider.respond))
    assert provider.started.wait(5)
    finish_background(runtime, session, provider)
    assert runtime.apply_pending_compaction(session)
    summary, = provider.summary_requests()
    assert is_transcript_summary(summary["messages"])
    assert "GREEN" in json.dumps(summary["messages"]) and "GREEN" in json.dumps(model_view(session.get_items()))


@pytest.mark.parametrize("streaming", [False, True])
@pytest.mark.parametrize("retry", [False, True])
def test_cancellation_during_request_preparation_stops_before_dispatch(streaming, retry):
    cancel = threading.Event()

    class Stop(Hook):
        requests = 0

        def before_request(self, request):
            self.requests += 1
            if self.requests == 1 + int(retry):
                cancel.set()
            return request

    too_long = status_error(400, "maximum context length is 1000 tokens. However, you requested about 1200 tokens")
    provider = Provider(([too_long] if retry else []) + [reply("must not be sent")])
    runtime, session = agent(compact_at=0.8, hooks=[Stop()]), JSONSession()
    session.add_items([{"role": "user", "content": "old " * 100},
                       {"role": "assistant", "content": "done " * 90}])
    client = ScriptedClient(provider.respond, stream=as_stream(provider.respond))
    with pytest.raises(Cancelled) as stopped:
        background_run(runtime, session, client, "next", streaming, cancel=cancel)
    assert len(provider.turn_requests()) == int(retry)
    assert stopped.value.run.turns == 0 and stopped.value.run.usage == []
