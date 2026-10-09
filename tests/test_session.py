"""Continuing conversations through the existing loop and real Python tools."""

import json

import pytest

from agent import Agent, JSONSession, RateLimitError, Tool


def call(call_id, a, b):
    return {"id": call_id, "type": "function", "function": {
        "name": "add", "arguments": json.dumps({"a": a, "b": b}),
    }}


def reply(content=None, calls=None, **metadata):
    message = {"role": "assistant", "content": content, **metadata}
    if calls:
        message["tool_calls"] = calls
    return json.dumps({"choices": [{"message": message,
        "finish_reason": "tool_calls" if calls else "stop"}]})


@pytest.fixture
def arithmetic():
    effects = []
    def add(a, b):
        effects.append((a, b))
        return a + b
    return Agent(model="test", system_prompt="Use tools.",
                 tools=[Tool("add", "Add", {}, add)]), effects


def test_two_requests_share_history_without_duplicate_input(arithmetic, open_session):
    agent, effects = arithmetic
    session = open_session()
    replies = iter([reply(calls=[call("first", 2, 3)]), reply("5"),
                    reply(calls=[call("second", 5, 3)]), reply("8")])
    requests = []
    def respond(messages, **kwargs):
        requests.append(json.loads(json.dumps(messages)))
        return next(replies)
    assert agent.run("Compute 2 + 3.", session=session, chat_fn=respond).content == "5"
    first = session.get_items()
    assert agent.run("Add 3 to the previous result.", session=session, chat_fn=respond).content == "8"
    assert requests[2] == [{"role": "system", "content": "Use tools."},
                           *first, {"role": "user", "content": "Add 3 to the previous result."}]
    assert open_session().get_items() == requests[-1][1:] + [{"role": "assistant", "content": "8"}]
    assert effects == [(2, 3), (5, 3)]


def test_sessions_are_independent_and_returned_data_is_owned(arithmetic):
    agent, _ = arithmetic
    first, second = JSONSession(), JSONSession()
    parts = [{"type": "text", "text": "5"}]
    details = [{"type": "reasoning.encrypted", "data": "opaque"}]
    result = agent.run("First", session=first, chat_fn=lambda **kw: reply(parts, reasoning_details=details))
    agent.run("Second", session=second, chat_fn=lambda **kw: reply("8"))
    snapshot = first.get_items()
    result.messages[-1]["content"][0]["text"] = "changed"
    snapshot[-1]["reasoning_details"][0]["data"] = "changed"
    assert first.get_items()[-1] == {"role": "assistant", "content": parts, "reasoning_details": details}
    assert second.get_items() == [{"role": "user", "content": "Second"},
                               {"role": "assistant", "content": "8"}]


@pytest.mark.parametrize("answered", [False, True])
def test_resume_requires_an_unanswered_request(answered):
    agent, session = Agent(), JSONSession()
    if answered:
        agent.run("Task", session=session, chat_fn=lambda **kw: reply("done"))
    with pytest.raises(ValueError, match="unfinished request"):
        agent.resume(session, chat_fn=lambda **kw: pytest.fail("unexpected model request"))


@pytest.mark.parametrize("params", [{"max_turns": 0}, {"n": 2}, {"stream": False}])
def test_programming_errors_do_not_append_user_input(params):
    session = JSONSession()
    with pytest.raises((ValueError, TypeError)):
        Agent().run("Task", session=session, chat_fn=lambda **kw: pytest.fail("unexpected request"), **params)
    assert session.get_items() == []


def test_failure_before_first_response_retains_user_for_resume():
    session = JSONSession()
    failure = RateLimitError(429, "slow down")
    def fail(**kwargs):
        raise failure
    with pytest.raises(RateLimitError):
        Agent(system_prompt="Old instructions").run("Task", session=session, chat_fn=fail)
    def finish(messages, **kwargs):
        assert messages == [{"role": "system", "content": "New instructions"},
                            {"role": "user", "content": "Task"}]
        return reply("done")
    Agent(system_prompt="New instructions").resume(session, chat_fn=finish)


@pytest.fixture
def open_session():
    """Open the same conversation again: here, the one in-memory JSON session."""
    opened = []
    def open_(**kwargs):
        if not opened:
            opened.append(JSONSession(**kwargs))
        return opened[0]
    return open_


@pytest.mark.parametrize("interruption", [KeyboardInterrupt, RuntimeError])
def test_completed_batches_survive_an_interrupted_request(arithmetic, open_session, interruption):
    agent, effects = arithmetic
    session = open_session()
    def interrupt_after_tools(messages, **kwargs):
        if messages[-1]["role"] == "tool":
            raise interruption("stopped")
        return reply(calls=[call("sum", 2, 3)])
    with pytest.raises(interruption):
        agent.run("Compute 2 + 3.", session=session, chat_fn=interrupt_after_tools)
    session = open_session()
    assert [m["role"] for m in session.get_items()] == ["user", "assistant", "tool"]
    assert agent.resume(session, chat_fn=lambda **kw: reply("5")).content == "5"
    assert effects == [(2, 3)]


def test_non_json_batch_is_rejected_whole_and_input_remains_resumable(open_session):
    session = open_session()
    with pytest.raises(ValueError):
        Agent().run("Task", session=session, chat_fn=lambda **kw: reply("done", score=float("nan")))
    assert open_session().get_items() == [{"role": "user", "content": "Task"}]
    with pytest.raises(ValueError):
        session.add_items([{"role": "assistant", "content": "ok"}, {"role": "assistant", "score": float("nan")}])
    assert open_session().get_items() == [{"role": "user", "content": "Task"}]


def test_pop_item_and_clear(open_session):
    session = open_session()
    assert session.pop_item() is None
    session.add_items([{"role": "user", "content": "One"}, {"role": "assistant", "content": "Two"}])
    assert session.pop_item() == {"role": "assistant", "content": "Two"}
    assert open_session().get_items() == [{"role": "user", "content": "One"}]
    session.clear()
    assert open_session().get_items() == []


@pytest.mark.parametrize("history, batch", [
    ([], [{"role": "assistant", "content": "starts without a user"}]),
    ([[{"role": "user", "content": "Task"}]], [{"role": "assistant", "content": None, "tool_calls": [call("a", 1, 2)]}]),
])
def test_add_items_rejects_what_could_not_be_loaded_again(open_session, history, batch):
    session = open_session()
    for items in history:
        session.add_items(items)
    before = session.get_items()
    with pytest.raises(ValueError):
        session.add_items(batch)
    assert open_session().get_items() == before  # nothing stored; SQLite still opens
