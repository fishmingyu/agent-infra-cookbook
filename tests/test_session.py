"""Continuing conversations through the existing loop and real Python tools."""

import json
import sqlite3

import pytest

from agent import Agent, JSONSession, MaxTurnsExceeded, RateLimitError, SQLiteSession, Tool
from agent.context.session import transaction
from agent.model.client import ScriptedClient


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
    assert agent.run("Compute 2 + 3.", session=session, client=ScriptedClient(respond)).content == "5"
    first = session.get_items()
    assert agent.run("Add 3 to the previous result.", session=session, client=ScriptedClient(respond)).content == "8"
    assert requests[2] == [{"role": "system", "content": "Use tools."},
                           *first, {"role": "user", "content": "Add 3 to the previous result."}]
    assert open_session().get_items() == requests[-1][1:] + [{"role": "assistant", "content": "8"}]
    assert effects == [(2, 3), (5, 3)]


def test_sessions_are_independent_and_returned_data_is_owned(arithmetic):
    agent, _ = arithmetic
    first, second = JSONSession(), JSONSession()
    parts = [{"type": "text", "text": "5"}]
    details = [{"type": "reasoning.encrypted", "data": "opaque"}]
    result = agent.run("First", session=first, client=ScriptedClient(lambda **kw: reply(parts, reasoning_details=details)))
    agent.run("Second", session=second, client=ScriptedClient(lambda **kw: reply("8")))
    snapshot = first.get_items()
    result.messages[-1]["content"][0]["text"] = "changed"
    snapshot[-1]["reasoning_details"][0]["data"] = "changed"
    assert first.get_items()[-1] == {"role": "assistant", "content": parts, "reasoning_details": details}
    assert second.get_items() == [{"role": "user", "content": "Second"},
                               {"role": "assistant", "content": "8"}]


@pytest.mark.parametrize("failure_kind", ["api", "limit"])
def test_failure_can_resume_without_replaying_completed_tools(arithmetic, failure_kind, tmp_path):
    agent, effects = arithmetic
    session = JSONSession()
    failure = RateLimitError(429, '{"error":{"message":"slow down"}}')
    failure.partial = {"content": "partial"}
    attempts = []
    pending = [call("pending", 5, 3)]
    def respond(**kwargs):
        attempts.append(1)
        if len(attempts) == 1:
            return reply(calls=[call("done", 2, 3)])
        if failure_kind == "api":
            raise failure
        return reply(calls=pending)
    error_type = RateLimitError if failure_kind == "api" else MaxTurnsExceeded
    with pytest.raises(error_type) as caught:
        agent.run("Compute 2 + 3.", session=session, client=ScriptedClient(respond), max_turns=2)
    error = caught.value
    if failure_kind == "api":
        assert error is failure
        assert (error.status, error.body, error.partial) == (
            429, '{"error":{"message":"slow down"}}', {"content": "partial"},
        )
    else:
        assert error.pending_calls == pending
    assert session.get_items() == error.run.messages[1:]
    assert session.get_items()[-1] == {"role": "tool", "tool_call_id": "done", "content": "5"}
    retained = session.get_items()
    error.run.messages[-2]["tool_calls"][0]["function"]["arguments"] = "changed"
    assert session.get_items() == retained
    path = tmp_path / "session.json"
    session.save(path)
    session = JSONSession.load(path)
    def finish(messages, **kwargs):
        assert [m["role"] for m in messages] == ["system", "user", "assistant", "tool"]
        assert json.loads(messages[-2]["tool_calls"][0]["function"]["arguments"]) == {"a": 2, "b": 3}
        return reply("5")
    assert agent.resume(session, client=ScriptedClient(finish)).content == "5"
    assert effects == [(2, 3)]


@pytest.mark.parametrize("answered", [False, True])
def test_resume_requires_an_unanswered_request(answered):
    agent, session = Agent(), JSONSession()
    if answered:
        agent.run("Task", session=session, client=ScriptedClient(lambda **kw: reply("done")))
    with pytest.raises(ValueError, match="unfinished request"):
        agent.resume(session, client=ScriptedClient(lambda **kw: pytest.fail("unexpected model request")))


@pytest.mark.parametrize("params", [
    {"max_turns": 0}, {"n": 2}, {"stream": False},
])
@pytest.mark.parametrize("streaming", [False, True])
def test_programming_errors_do_not_append_user_input(params, streaming, open_session, monkeypatch):
    session = open_session()
    session.add_items([{"role": "user", "content": "earlier"}, {"role": "assistant", "content": "done"}])
    before = session.get_items()
    monkeypatch.setattr("agent.model.client.model_limits", lambda *a, **k: pytest.fail("unexpected lookup"))
    with pytest.raises((ValueError, TypeError)):
        run = Agent().run_stream if streaming else Agent().run
        run("Task", session=session, client=ScriptedClient(lambda **kw: pytest.fail("unexpected request")), **params)
    assert open_session().get_items() == before


def test_failure_before_first_response_retains_user_for_resume():
    session = JSONSession()
    failure = RateLimitError(429, "slow down")
    def fail(**kwargs):
        raise failure
    with pytest.raises(RateLimitError):
        Agent(system_prompt="Old instructions").run("Task", session=session, client=ScriptedClient(fail))
    def finish(messages, **kwargs):
        assert messages == [{"role": "system", "content": "Old instructions"},
                            {"role": "user", "content": "Task"}]
        return reply("done")
    Agent(system_prompt="New instructions").resume(session, client=ScriptedClient(finish))


def test_save_load_preserves_unicode_parts_and_opaque_metadata(arithmetic, tmp_path):
    agent, _ = arithmetic
    session = JSONSession()
    replies = iter([reply(calls=[call("sum", 2, 3)],
                          reasoning_details=[{"type": "reasoning.encrypted", "data": "opaque"}]),
                    reply([{"type": "text", "text": "\u7ed3\u679c\uff1a5"}])])
    agent.run("\u8ba1\u7b97 2 + 3", session=session, client=ScriptedClient(lambda **kw: next(replies)))
    path = tmp_path / "session.json"
    session.save(path)
    restored = JSONSession.load(path)
    assert restored.get_items() == session.get_items()
    assert "\u8ba1\u7b97" in path.read_text(encoding="utf-8")
    saved = json.loads(path.read_text())
    assert saved['version'] == 1 and saved['messages'] == session.get_log()
    assert len(saved['snapshots']) == 2
    assert restored.get_log() == session.get_log()
    agent.run("Another task", session=restored, client=ScriptedClient(lambda **kw: reply("done")))
    assert len(restored.get_items()) == len(session.get_items()) + 2


def test_a_journal_s_transaction_is_kept_whole_or_not_at_all(tmp_path):
    path = tmp_path / "journal.sqlite"
    with transaction(path, write=True) as db:
        db.execute("CREATE TABLE notes (text TEXT)")
        db.execute("INSERT INTO notes VALUES ('kept')")
    with pytest.raises(KeyError):
        with transaction(path, write=True) as db:
            db.execute("INSERT INTO notes VALUES ('dropped')")
            raise KeyError("an error before the end")
    with transaction(path) as db:
        assert [row["text"] for row in db.execute("SELECT text FROM notes")] == ["kept"]
    with pytest.raises(sqlite3.ProgrammingError, match="closed"):
        db.execute("SELECT text FROM notes")


@pytest.mark.parametrize("backend", ["json", "sqlite"])
def test_text_that_utf_8_cannot_hold_is_stored_and_loads_back_unchanged(backend, tmp_path):
    path = tmp_path / "session"
    # A byte of another encoding in a pasted request, and an answer cut inside an emoji.
    items = [{"role": "user", "content": "the caf\udce9"}, {"role": "assistant", "content": "\u7ed3\u679c \ud83d"}]
    if backend == "json":
        session = JSONSession()
        session.add_items(items)
        session.save(path)
        assert JSONSession.load(path).get_items() == items
        assert "\u7ed3\u679c \\ud83d" in path.read_text(encoding="utf-8")  # only that half is escaped
    else:
        with SQLiteSession(path) as session:
            session.add_items(items)
        with SQLiteSession(path) as session:
            assert session.get_items() == items


@pytest.mark.parametrize("snapshot", [
    {"version": True, "messages": []},
    {"version": 2, "messages": []},
    {"version": 1, "messages": {}},
    {"version": 1, "messages": ["not a message"]},
    {"version": 1, "messages": [{"role": "system", "content": "instructions"}]},
    {"version": 1, "messages": [{"role": "assistant", "content": "orphan"}]},
    {"version": 1, "messages": [{"role": "user", "content": 123}]},
    {"version": 1, "messages": [{"role": "user", "content": "Task"},
                                {"role": "assistant", "tool_calls": [call("sum", 2, 3)]},
                                {"role": "tool", "tool_call_id": "sum", "content": {"result": 5}}]},
    {"version": 1, "messages": [{"role": "user", "content": "Task"},
                                {"role": "tool", "tool_call_id": "orphan", "content": "5"}]},
    {"version": 1, "messages": [{"role": "user", "content": "Task"},
                                {"role": "assistant", "tool_calls": [call("sum", 2, 3)]}]},
    {"version": 1, "messages": [{"role": "user", "content": "Task"},
                                {"role": "assistant", "tool_calls": [call("sum", 2, 3), call("sum", 4, 5)]}]},
    {"version": 1, "messages": [{"role": "user", "content": "Task"},
                                {"role": "assistant", "tool_calls": [call("sum", 2, 3)]},
                                {"role": "assistant", "content": "missing result"}]},
    {"version": 1, "messages": [{"role": "user", "content": "Task", "tool_calls": []}]},
    {"version": 1, "messages": [{"role": "user", "content": "Task"},
                                {"role": "assistant", "tool_calls": [{"id": "bad", "function": {}}]}]},
])
def test_invalid_snapshots_are_rejected(snapshot, tmp_path):
    path = tmp_path / "session.json"
    path.write_text(json.dumps(snapshot), encoding="utf-8")
    with pytest.raises(ValueError):
        JSONSession.load(path)


@pytest.mark.parametrize("text", ['{"version":', '{"version":1,"messages":[],"extra":NaN}'])
def test_non_json_snapshots_are_rejected(text, tmp_path):
    path = tmp_path / "session.json"
    path.write_text(text)
    with pytest.raises(ValueError):
        JSONSession.load(path)


def test_failed_replacement_keeps_old_snapshot_and_removes_temporary_file(tmp_path, monkeypatch):
    path = tmp_path / "session.json"
    session = JSONSession()
    session.save(path)
    Agent().run("Task", session=session, client=ScriptedClient(lambda **kw: reply("done")))
    def fail_replace(source, destination):
        assert JSONSession.load(source).get_items() == session.get_items()
        raise OSError("replacement failed")
    monkeypatch.setattr("agent.context.session.os.replace", fail_replace)
    with pytest.raises(OSError, match="replacement failed"):
        session.save(path)
    assert JSONSession.load(path).get_items() == []
    assert list(tmp_path.iterdir()) == [path]


@pytest.fixture(params=["json", "sqlite"])
def open_session(request, tmp_path):
    """Open the same conversation again: in memory for JSON, from disk for SQLite."""
    opened = []
    def open_(**kwargs):
        if request.param == "json":
            session = opened[0] if opened else JSONSession(**kwargs)
        else:
            session = SQLiteSession(tmp_path / "sessions.db", **kwargs)
        opened.append(session)
        return session
    yield open_
    for session in opened:
        if isinstance(session, SQLiteSession):
            session.close()


@pytest.mark.parametrize("interruption", [KeyboardInterrupt, RuntimeError])
def test_completed_batches_survive_an_interrupted_request(arithmetic, open_session, interruption):
    agent, effects = arithmetic
    session = open_session()
    def interrupt_after_tools(messages, **kwargs):
        if messages[-1]["role"] == "tool":
            raise interruption("stopped")
        return reply(calls=[call("sum", 2, 3)])
    with pytest.raises(interruption):
        agent.run("Compute 2 + 3.", session=session, client=ScriptedClient(interrupt_after_tools))
    session = open_session()
    assert [m["role"] for m in session.get_items()] == ["user", "assistant", "tool"]
    assert agent.resume(session, client=ScriptedClient(lambda **kw: reply("5"))).content == "5"
    assert effects == [(2, 3)]


def test_an_interrupted_batch_keeps_finished_calls_and_marks_the_rest(open_session):
    effects = []
    def add(a, b):
        if effects:
            raise KeyboardInterrupt  # Ctrl+C while the second call runs
        effects.append((a, b))
        return a + b
    agent = Agent(model="test", tools=[Tool("add", "Add", {}, add)])
    calls = [call("one", 2, 3), call("two", 5, 3), call("three", 8, 1)]
    with pytest.raises(KeyboardInterrupt) as caught:
        agent.run("Add them up.", session=open_session(), client=ScriptedClient(lambda **kw: reply(calls=calls)))
    stored = open_session().get_items()
    assert [m["role"] for m in stored] == ["user", "assistant", "tool", "tool", "tool"]
    assert json.loads(stored[2]["content"]) == 5  # the finished call keeps its result
    errors = [json.loads(m["content"])["error"] for m in stored[3:]]
    assert [error["type"] for error in errors] == ["Interrupted", "Interrupted"]
    assert "may have partially executed" in errors[0]["message"] and "did not run" in errors[1]["message"]
    assert caught.value.run.messages[-4:] == stored[-4:]
    sent = []
    def answer(messages, **kwargs):
        sent.append(messages)
        return reply("Stopped as asked.")
    assert agent.resume(open_session(), client=ScriptedClient(answer)).content == "Stopped as asked."
    assert sent[0][-4:] == stored[-4:] and effects == [(2, 3)]  # nothing ran twice


def test_non_json_batch_is_rejected_whole_and_input_remains_resumable(open_session):
    session = open_session()
    with pytest.raises(ValueError):
        Agent().run("Task", session=session, client=ScriptedClient(lambda **kw: reply("done", score=float("nan"))))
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


def test_sqlite_conversations_are_isolated_by_session_id(tmp_path):
    path = tmp_path / "sessions.db"
    with SQLiteSession(path, "a") as first, SQLiteSession(path, "b") as second:
        Agent().run("First", session=first, client=ScriptedClient(lambda **kw: reply("1")))
        Agent().run("Second", session=second, client=ScriptedClient(lambda **kw: reply("2")))
        second.clear()
        assert [m["content"] for m in first.get_items()] == ["First", "1"]
        assert second.get_items() == []


def test_sqlite_batch_is_one_transaction(tmp_path):
    path = tmp_path / "sessions.db"
    with SQLiteSession(path) as session:
        session.add_items([{"role": "user", "content": "Task"}])
        session._connection.execute(
            "CREATE TRIGGER reject BEFORE INSERT ON messages WHEN NEW.message LIKE '%boom%' "
            "BEGIN SELECT RAISE(ABORT, 'rejected'); END")
        with pytest.raises(sqlite3.DatabaseError, match="rejected"):
            session.add_items([{"role": "assistant", "content": None, "tool_calls": [call("sum", 2, 3)]},
                               {"role": "tool", "tool_call_id": "sum", "content": "boom"}])
    with SQLiteSession(path) as reopened:
        assert reopened.get_items() == [{"role": "user", "content": "Task"}]


@pytest.mark.parametrize("rows", [
    ['{"role": "assistant", "content": "orphan"}'],
    ['{"role": "user", "content": NaN}'],
    ['not json'],
])
def test_sqlite_rejects_invalid_stored_conversations(rows, tmp_path):
    path = tmp_path / "sessions.db"
    SQLiteSession(path).close()
    with sqlite3.connect(path) as connection:
        connection.executemany("INSERT INTO messages (session_id, message) VALUES ('default', ?)",
                               [(row,) for row in rows])
    connection.close()
    with pytest.raises(ValueError):
        SQLiteSession(path)


@pytest.mark.parametrize("session_id", ["", 1])
def test_sqlite_requires_a_session_id(session_id, tmp_path):
    with pytest.raises(ValueError, match="session_id"):
        SQLiteSession(tmp_path / "sessions.db", session_id)


def test_sqlite_rejects_files_that_are_not_databases(tmp_path):
    path = tmp_path / "sessions.db"
    path.write_text("not a database")
    with pytest.raises(sqlite3.DatabaseError):
        SQLiteSession(path)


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


def test_sqlite_pop_item_rejects_non_json_numbers(tmp_path):
    with SQLiteSession(tmp_path / "s.db") as session:
        session._connection.execute(
            "INSERT INTO messages (session_id, message) VALUES ('default', '{\"role\": \"user\", \"content\": NaN}')")
        session._connection.commit()
        with pytest.raises(ValueError):
            session.pop_item()


@pytest.mark.parametrize("streaming", [False, True])
@pytest.mark.parametrize("interrupted", [True, False])
def test_a_new_request_after_an_unanswered_one_says_so(open_session, interrupted, streaming):
    from agent.runtime import UNANSWERED
    agent, session = Agent(model="test"), open_session()
    def interrupt(**kwargs):
        raise KeyboardInterrupt  # Ctrl+C while waiting for the model
    if interrupted:
        with pytest.raises(KeyboardInterrupt):
            agent.run("First task.", session=session, client=ScriptedClient(interrupt))
    else:
        agent.run("First task.", session=session, client=ScriptedClient(lambda **kw: reply("Done.")))
    sent = []
    def answer(messages, **kwargs):
        sent.append(messages)
        if streaming:
            chunk = {"choices": [{"index": 0, "delta": {"content": "Second done."}, "finish_reason": "stop"}]}
            return iter([f"data: {json.dumps(chunk)}", "", "data: [DONE]", ""])
        return reply("Second done.")
    if streaming:
        list(agent.run_stream("Second task.", session=session, client=ScriptedClient(answer)))
    else:
        agent.run("Second task.", session=session, client=ScriptedClient(answer))
    users = [m["content"] for m in sent[0] if m["role"] == "user"]
    expected = ["First task.", UNANSWERED, "Second task."] if interrupted else ["First task.", "Second task."]
    assert users == expected
    assert [m["content"] for m in open_session().get_items() if m["role"] == "user"] == expected  # stored too
