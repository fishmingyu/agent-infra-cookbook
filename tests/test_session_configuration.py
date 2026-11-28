"""Configuration stays in the full session log and outside every provider conversation."""

import json

import pytest

from agent import JSONSession, SQLiteSession
from agent.context.compaction import model_view
from agent.context.configuration import latest
from agent.messages import model_messages


@pytest.fixture(params=["json", "sqlite"])
def session(request, tmp_path):
    value = JSONSession() if request.param == "json" else SQLiteSession(tmp_path / "session.sqlite")
    yield value
    if isinstance(value, SQLiteSession):
        value.close()


def configuration(session):
    tools = session.put_snapshot([])
    prompt = session.put_snapshot({"base": "Be concise.", "sections": [], "system": "Be concise."})
    return [{"role": "model", "model": "small"}, {"role": "context", "tools": tools, "prompt": prompt},
            {"role": "extensions", "enabled": [{"name": "skills", "version": 1}]},
            {"role": "state", "extension": "skills", "value": {"active": ["calendar"]}}]


def test_configuration_is_not_a_message_or_a_summary_input(session):
    records = configuration(session)
    session.add_items(records)
    session.add_items([{"role": "user", "content": "Hello"}])
    assert session.get_log() == [*records, {"role": "user", "content": "Hello"}]
    assert session.get_items() == [{"role": "user", "content": "Hello"}]
    assert model_messages(session.get_log()) == session.get_items()
    assert model_view(session.get_log()) == session.get_items()
    assert latest(session.get_log(), "state", extension="skills")["value"] == {"active": ["calendar"]}


def test_configuration_does_not_make_an_assistant_a_valid_first_message(session):
    session.add_items(configuration(session))
    before = session.get_log()
    with pytest.raises(ValueError, match="start with a user"):
        session.add_items([{"role": "assistant", "content": "hello"}])
    assert session.get_log() == before


def test_configuration_cannot_split_a_tool_batch(session):
    session.add_items([{"role": "user", "content": "Read"}])
    call = {"id": "c1", "type": "function", "function": {"name": "read", "arguments": "{}"}}
    with pytest.raises(ValueError, match="split a tool batch"):
        session.add_items([{"role": "assistant", "content": None, "tool_calls": [call]},
                           {"role": "state", "extension": "skills", "value": {}},
                           {"role": "tool", "tool_call_id": "c1", "content": "ok"}])
    assert len(session.get_log()) == 1


def test_missing_snapshot_is_rejected_without_appending_context(session):
    with pytest.raises(ValueError, match="snapshot"):
        session.add_items([{"role": "context", "tools": "sha256:" + "a" * 64, "prompt": "sha256:" + "b" * 64}])
    assert session.get_log() == []


def test_json_configuration_round_trip_and_snapshot_deduplication(tmp_path):
    session = JSONSession()
    records = configuration(session)
    assert session.put_snapshot([]) == records[1]["tools"]
    session.add_items(records)
    session.add_items([{"role": "user", "content": "hello"}])
    path = tmp_path / "session.json"
    session.save(path)
    saved = json.loads(path.read_text())
    assert len(saved["snapshots"]) == 2
    restored = JSONSession.load(path)
    assert restored.get_log() == session.get_log()
    assert restored.get_snapshot(records[1]["tools"]) == []
    saved["snapshots"][records[1]["tools"]] = ["altered"]
    path.write_text(json.dumps(saved))
    with pytest.raises(ValueError, match="snapshots"):
        JSONSession.load(path)


def test_sqlite_configuration_reopens_and_conversation_listing_ignores_records(tmp_path):
    path = tmp_path / "session.sqlite"
    with SQLiteSession(path) as session:
        records = configuration(session)
        session.add_items(records)
        session.add_items([{"role": "user", "content": "hello"}])
        assert session.conversations() == [("default", 1, {"role": "user", "content": "hello"})]
    with SQLiteSession(path) as restored:
        assert restored.get_log()[:4] == records
        assert restored.get_snapshot(records[1]["prompt"])["base"] == "Be concise."


def test_compaction_plans_and_transcripts_ignore_trailing_extension_state():
    from agent.context.compaction import plan_compaction, transcript
    items = [{'role': 'user', 'content': 'old ' * 2000}, {'role': 'assistant', 'content': 'answer ' * 200}]
    metadata = {'role': 'state', 'extension': 'private', 'value': {'secret': 'never summarize me'}}
    assert plan_compaction([*items, metadata], 1000) == plan_compaction(items, 1000)
    assert transcript([*items, metadata]) == transcript(items)


def test_branch_configuration_forks_reopens_and_pop_skips_metadata(tmp_path):
    from agent.context.branches import BranchJournal
    path = tmp_path / 'branches.sqlite'
    tree = BranchJournal(path, scope='test')
    root = tree.fork('root')
    records = configuration(root)
    root.add_items([*records, {'role': 'user', 'content': 'hello'}, {'role': 'assistant', 'content': 'done'}])
    point = root.head
    root.add_items([{'role': 'state', 'extension': 'skills', 'value': {'active': ['later']}}])
    fork = tree.fork('earlier', point)
    assert latest(fork.get_log(), 'state')['value'] == {'active': ['calendar']}
    restored = BranchJournal(path, scope='test').open('earlier')
    assert restored.get_snapshot(records[1]['tools']) == []
    assert root.pop_item() == {'role': 'assistant', 'content': 'done'}
    assert root.get_items() == [{'role': 'user', 'content': 'hello'}]


def test_durable_configuration_snapshots_reopen(tmp_path):
    from agent.ext.long_running.durable import DurableSession
    path = tmp_path / 'durable.sqlite'
    with DurableSession(path) as session:
        records = configuration(session)
        session.add_items(records)
        session.add_items([{'role': 'user', 'content': 'hello'}])
    with DurableSession(path) as session:
        assert session.get_log()[:4] == records
        assert session.get_snapshot(records[1]['prompt'])['base'] == 'Be concise.'


@pytest.mark.parametrize('tools,prompt', [
    ({}, {'base': '', 'sections': [], 'system': ''}),
    ([], {'base': '', 'sections': 'invalid', 'system': ''}),
])
def test_json_reload_rejects_hash_consistent_but_malformed_snapshot_bodies(tmp_path, tools, prompt):
    from agent.context.configuration import snapshot_id
    tool_id, prompt_id = snapshot_id(tools), snapshot_id(prompt)
    path = tmp_path / 'malformed.json'
    path.write_text(json.dumps({'version': 1, 'messages': [
        {'role': 'context', 'tools': tool_id, 'prompt': prompt_id}],
        'snapshots': {tool_id: tools, prompt_id: prompt}}))
    with pytest.raises(ValueError, match='configuration snapshot'):
        JSONSession.load(path)
