"""Real worker death, conservative tool replay, and atomic complete-batch publication."""

from dataclasses import replace
import json
import sqlite3
import subprocess
import sys

import pytest

from agent import Agent, Hook, ScriptedClient, Tool
from agent.ext.long_running.durable import DurableSession
from examples._offline import durable_chat


def worker(tmp_path, crash, policy='unsafe'):
    return subprocess.run([sys.executable, '-m', 'examples.16_durable', '--worker',
        str(tmp_path / 'journal.sqlite'), str(tmp_path / 'backend.sqlite'), crash, policy],
        capture_output=True, text=True, timeout=15)


def effects(tmp_path):
    path = tmp_path / 'backend.sqlite'
    if not path.exists():
        return 0
    with sqlite3.connect(path) as db:
        return db.execute('SELECT COUNT(*) FROM effects').fetchone()[0]


@pytest.mark.parametrize('point, count, kind', [
    ('intent', 1, 'Recorded'), ('attempt', 0, 'Interrupted'), ('effect', 1, 'Interrupted'),
    ('result', 1, 'Recorded'), ('batch', 1, 'Recorded'), ('answer', 1, 'Recorded'),
])
def test_worker_crashes_at_each_durable_boundary_and_recovers_without_blind_reexecution(tmp_path, point, count, kind):
    first = worker(tmp_path, point)
    assert first.returncode == 17, first.stderr
    # Opening alone must not execute anything or manufacture a complete history batch.
    with DurableSession(tmp_path / 'journal.sqlite') as saved:
        items = saved.get_items()
        if point in ('intent', 'attempt', 'effect', 'result'):
            assert [m['role'] for m in items] == ['user']
            assert saved.pending() is not None
    resumed = worker(tmp_path, 'none')
    assert resumed.returncode == 0, resumed.stderr
    report = json.loads(resumed.stdout)
    assert report['answer'].startswith(kind)
    assert report['inputs'] == 1 and report['attempts'] == 1
    assert effects(tmp_path) == count
    with DurableSession(tmp_path / 'journal.sqlite') as saved:
        assert saved.pending() is None
        items = saved.get_items()
        assert [m['role'] for m in items] == ['user', 'assistant', 'tool', 'assistant']
        assert items[1]['tool_calls'][0]['id'] == items[2]['tool_call_id']


def test_replay_safe_attempt_reuses_a_backend_idempotency_key_after_real_process_death(tmp_path):
    assert worker(tmp_path, 'effect', 'safe').returncode == 17
    recovered = worker(tmp_path, 'none', 'safe')
    assert recovered.returncode == 0, recovered.stderr
    report = json.loads(recovered.stdout)
    assert report['attempts'] == 2 and report['answer'].startswith('Recorded')
    assert effects(tmp_path) == 1
    duplicate = json.loads(worker(tmp_path, 'none', 'safe').stdout)
    assert duplicate == report


def test_safe_replay_requires_original_and_current_consent_and_stops_crash_loops(tmp_path):
    assert worker(tmp_path, 'effect', 'unsafe').returncode == 17
    # Adding consent later does not retroactively declare the interrupted call safe.
    assert 'Interrupted' in json.loads(worker(tmp_path, 'none', 'safe').stdout)['answer']
    other = tmp_path / 'revoked'
    other.mkdir()
    assert worker(other, 'effect', 'safe').returncode == 17
    assert 'Interrupted' in json.loads(worker(other, 'none', 'unsafe').stdout)['answer']
    loop = tmp_path / 'loop'
    loop.mkdir()
    for _ in range(3):
        assert worker(loop, 'effect', 'safe').returncode == 17
    stopped = worker(loop, 'none', 'safe')
    assert stopped.returncode == 0, stopped.stderr
    assert 'RestartLimit' in json.loads(stopped.stdout)['answer']
    assert effects(loop) == 1


def test_admission_deduplicates_before_and_after_completion_and_rejects_conflicts(tmp_path):
    with DurableSession(tmp_path / 'db.sqlite') as session:
        admitted = session.submit('one', 'Hello')
        assert admitted == session.submit('one', 'Hello')
        with pytest.raises(ValueError, match='different content'):
            session.submit('one', 'Different')
        with pytest.raises(ValueError, match='unfinished input'):
            session.submit('two', 'Hello')
        session.add_items([{'role': 'assistant', 'content': 'Hi'}])
        assert session.submit('one', 'Hello')['answer'] == 'Hi'
        session.submit('two', 'Next')
        assert len(session.get_items()) == 3


def test_retry_uses_current_guards_approval_context_and_original_offered_tools(tmp_path):
    assert worker(tmp_path, 'attempt', 'safe').returncode == 17
    seen = []
    class Narrow(Hook):
        def before_request(self, request):
            return replace(request, tools=request.tools.only([]))
    # A broader process registry does not silently widen the resumed tool boundary.
    tool = Tool('record_order', 'unused', {}, lambda **kw: seen.append(kw))
    with DurableSession(tmp_path / 'journal.sqlite', replay_safe=['record_order']) as session:
        agent = Agent(model='offline', tools=[tool], hooks=[Narrow()],
                      client=ScriptedClient(durable_chat), compact_at=None)
        run = session.resume(agent)
        assert 'ValueError' in run.content  # the now-hidden tool is rejected by the current registry
        assert seen == []


def test_changed_schema_blocks_recovery_before_any_effect(tmp_path):
    assert worker(tmp_path, 'intent').returncode == 17
    with DurableSession(tmp_path / 'journal.sqlite') as session:
        tool = Tool('record_order', 'changed', {}, lambda: pytest.fail('must not execute'))
        agent = Agent(model='offline', tools=[tool], client=ScriptedClient(durable_chat), compact_at=None)
        with pytest.raises(ValueError, match='definition changed') as error:
            session.resume(agent)
        assert [m['role'] for m in error.value.run.messages] == ['user']
        assert session.pending() is not None


def test_result_filter_is_committed_before_recovery_can_reuse_a_result(tmp_path):
    class Mask(Hook):
        def after_tool(self, call, message, request):
            return {**message, 'content': json.dumps({'masked': True})}
    class StopAfterResult(DurableSession):
        def record(self, call, message):
            super().record(call, message)
            raise SystemExit('simulate lost owner')
    tool = Tool('record_order', 'Record', {}, lambda **kw: {'private': 'secret'})
    def respond(messages, **kwargs):
        if messages[-1]['role'] == 'tool':
            return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': 'done'},
                                           'finish_reason': 'stop'}]})
        return durable_chat(messages)
    agent = Agent(model='offline', tools=[tool], hooks=[Mask()], client=ScriptedClient(respond), compact_at=None)
    with StopAfterResult(tmp_path / 'db.sqlite') as session:
        session.submit('one', 'Record')
        with pytest.raises(SystemExit):
            session.resume(agent)
    with DurableSession(tmp_path / 'db.sqlite') as session:
        assert 'secret' not in str(session.tasks)
        assert session.resume(agent).content == 'done'
        assert json.loads(session.get_items()[2]['content']) == {'masked': True}


def test_storage_failure_does_not_publish_uncommitted_history_to_run_or_next_request(tmp_path):
    class FailPublish(DurableSession):
        def add_items(self, items):
            if items and items[0].get('tool_calls'):
                raise sqlite3.OperationalError('store unavailable')
            super().add_items(items)
    tool = Tool('record_order', 'Record', {}, lambda **kw: {'recorded': True})
    with FailPublish(tmp_path / 'db.sqlite') as session:
        session.submit('one', 'Record')
        agent = Agent(model='offline', tools=[tool], client=ScriptedClient(durable_chat), compact_at=None)
        with pytest.raises(sqlite3.OperationalError) as error:
            session.resume(agent)
        assert [m['role'] for m in error.value.run.messages] == ['user']
        assert [m['role'] for m in session.get_items()] == ['user']
        assert session.tasks[0]['result'] is not None


def test_multipart_final_answer_settles_admission_and_preserves_raw_history(tmp_path):
    raw = [{'type': 'text', 'text': 'done'}]
    client = ScriptedClient(lambda **kw: json.dumps({'choices': [{'message': {
        'role': 'assistant', 'content': raw}, 'finish_reason': 'stop'}]}))
    with DurableSession(tmp_path / 'db.sqlite') as session:
        session.submit('one', 'Hello')
        assert session.resume(Agent(client=client, compact_at=None)).content == 'done'
        assert session.submit('one', 'Hello')['answer'] == 'done'
        assert session.get_items()[-1]['content'] == raw


def test_an_answer_cut_inside_an_emoji_is_stored_and_not_asked_for_again(tmp_path):
    client = ScriptedClient(lambda **kw: json.dumps({'choices': [{'message': {
        'role': 'assistant', 'content': 'Sent \ud83d'}, 'finish_reason': 'stop'}]}))  # half of it, as JSON writes it
    with DurableSession(tmp_path / 'db.sqlite') as session:
        session.submit('one', 'Send it')
        assert session.resume(Agent(client=client, compact_at=None)).content == 'Sent \ufffd'
        assert session.submission('one')['answer'] == 'Sent \ufffd'


def test_a_call_and_an_answer_whose_emoji_came_in_two_chunks_are_stored(tmp_path):
    def sse(*deltas, finish='stop'):
        chunks = [*({'delta': delta} for delta in deltas), {'finish_reason': finish}]
        return iter([line for chunk in chunks for line in ('data: ' + json.dumps({'choices': [chunk]}), '')]
                    + ['data: [DONE]', ''])

    def piece(arguments, **head):
        return {'tool_calls': [{'index': 0, **head, 'function': {'name': 'send' if head else '',
                                                                 'arguments': arguments}}]}

    def respond(messages, **options):
        if messages[-1]['role'] == 'tool':
            return sse({'content': 'Sent \ud83d'}, {'content': '\ude00'})
        return sse(piece('{"text": "\ud83d', id='send-1', type='function'), piece('\ude00"}'), finish='tool_calls')

    sent = []
    send = Tool('send', 'Send', {'type': 'object', 'properties': {'text': {'type': 'string'}}},
                lambda text: sent.append(text))
    with DurableSession(tmp_path / 'db.sqlite') as session:
        session.submit('one', 'Send it')
        agent = Agent(model='offline', tools=[send], client=ScriptedClient(respond), compact_at=None)
        *_, done = agent.resume_stream(session, checkpoint=session)
        assert sent == ['\U0001f600'] and done['result'].content == 'Sent \U0001f600'
        assert session.submission('one')['answer'] == 'Sent \U0001f600'


def test_ctrl_c_after_a_result_commit_preserves_the_saved_success(tmp_path):
    class Stop(DurableSession):
        def record(self, call, message):
            super().record(call, message)
            raise KeyboardInterrupt()
    tool = Tool('record_order', 'Record', {}, lambda **kw: {'recorded': True})
    with Stop(tmp_path / 'db.sqlite') as session:
        session.submit('one', 'Record')
        agent = Agent(model='offline', tools=[tool], client=ScriptedClient(durable_chat), compact_at=None)
        with pytest.raises(KeyboardInterrupt) as error:
            session.resume(agent)
        result = session.tasks[0]['result']
        assert json.loads(result['content']) == {'recorded': True}
        assert session.get_items()[-1] == result
        assert error.value.run.messages == session.get_items()
        assert session.pending() is None


@pytest.mark.parametrize('refuse, approve, expected', [(False, True, 'Recorded'),
    (True, True, 'Refused'), (False, False, 'Rejected')])
def test_new_attempts_repeat_current_guards_approval_and_run_context(tmp_path, refuse, approve, expected):
    from agent.tools.registry import run_context
    assert worker(tmp_path, 'attempt', 'safe').returncode == 17
    seen = []
    class Guard(Hook):
        def before_tool(self, name, arguments, request):
            seen.append(('guard', request.context))
            return 'revoked' if refuse else None
    def ask(call):
        seen.append(('approval', call['id']))
        return approve
    def effect(**kwargs):
        seen.append(('effect', run_context()))
        return {'recorded': True}
    with DurableSession(tmp_path / 'journal.sqlite', replay_safe=['record_order']) as session:
        original = session.pending()['tools'][0]['function']
        tool = Tool(original['name'], original['description'], original['parameters'], effect, needs_approval=True)
        agent = Agent(model='offline', tools=[tool], hooks=[Guard()], compact_at=None,
                      client=ScriptedClient(durable_chat))
        assert expected in session.resume(agent, approve=ask, context={'user': 'ada'}).content
        assert seen[0] == ('guard', {'user': 'ada'})
        assert any(kind == 'approval' for kind, _ in seen) == (not refuse)
        assert any(kind == 'effect' for kind, _ in seen) == (not refuse and approve)
        if not refuse and approve:
            assert seen[-1] == ('effect', {'user': 'ada'})


def test_a_multi_call_batch_reuses_its_saved_prefix_before_attempting_the_rest(tmp_path):
    class StopSecond(DurableSession):
        def claim(self, call):
            result = super().claim(call)
            if call['id'] == 'b':
                raise SystemExit('lost owner before second effect')
            return result
    seen = []
    def chat(messages, **kwargs):
        if messages[-1]['role'] == 'tool':
            return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': 'done'},
                                           'finish_reason': 'stop'}]})
        calls = [{'id': id, 'type': 'function', 'function': {'name': 'read', 'arguments': json.dumps({'key': id})}}
                 for id in ('a', 'b')]
        return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': None, 'tool_calls': calls},
                                      'finish_reason': 'tool_calls'}]})
    tool = Tool('read', 'Read', {}, lambda key: seen.append(key) or key)
    agent = Agent(model='offline', tools=[tool], client=ScriptedClient(chat), compact_at=None)
    with StopSecond(tmp_path / 'db.sqlite', replay_safe=['read']) as session:
        session.submit('one', 'Read both')
        with pytest.raises(SystemExit):
            session.resume(agent)
        assert [m['role'] for m in session.get_items()] == ['user']
    with DurableSession(tmp_path / 'db.sqlite', replay_safe=['read']) as session:
        assert session.resume(agent).content == 'done'
        assert seen == ['a', 'b']
        assert [t['attempts'] for t in session.tasks] == [1, 2]
        assert [m['content'] for m in session.get_items() if m['role'] == 'tool'] == ['a', 'b']


def test_multipart_checked_tool_result_can_be_reused_after_restart(tmp_path):
    raw = [{'type': 'text', 'text': 'saved result'}]
    class Parts(Hook):
        def after_tool(self, call, message, request):
            return {**message, 'content': raw}
    class Stop(DurableSession):
        def record(self, call, message):
            super().record(call, message)
            raise SystemExit('lost owner after saving parts')
    effects = []
    tool = Tool('record_order', 'Record', {}, lambda **kw: effects.append(True) or 'original')
    def reply(messages, **kwargs):
        if messages[-1]['role'] == 'tool':
            assert messages[-1]['content'] == raw
            return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': 'done'},
                                           'finish_reason': 'stop'}]})
        return durable_chat(messages)
    agent = Agent(model='offline', tools=[tool], hooks=[Parts()], client=ScriptedClient(reply), compact_at=None)
    with Stop(tmp_path / 'db.sqlite') as session:
        session.submit('one', 'Record')
        with pytest.raises(SystemExit):
            session.resume(agent)
    with DurableSession(tmp_path / 'db.sqlite') as session:
        assert session.resume(agent).content == 'done'
        assert session.get_items()[2]['content'] == raw
        assert effects == [True]


@pytest.mark.parametrize('name', ['lookup', 'call_tool'])
def test_another_call_with_a_recorded_id_is_refused_whatever_the_recorded_arguments_hold(tmp_path, name):
    with DurableSession(tmp_path / 'db.sqlite') as session:
        session.submit('one', 'Go')
        recorded = {'id': 'c', 'type': 'function', 'function': {'name': name, 'arguments': '[1]'}}
        session.begin({'role': 'assistant', 'content': None, 'tool_calls': [recorded]}, [])
        other = {'id': 'c', 'type': 'function', 'function': {'name': 'other', 'arguments': '{}'}}
        for method in (session.claim, session.saved, session.approve):
            with pytest.raises(ValueError, match='does not match its durable intent'):
                method(other)
