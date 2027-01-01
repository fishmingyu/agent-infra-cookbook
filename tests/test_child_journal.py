"""Persistent child/input identity, real process loss, FIFO activation, durable outcomes and parent delivery."""

from concurrent.futures import ThreadPoolExecutor
import contextvars
import json
import select
import sqlite3
import subprocess
import sys
from threading import Barrier, Event

import pytest

from agent import Agent, APIConnectionError, ScriptedClient, SQLiteSession, Tool, ToolRegistry
from agent.tools.registry import run_context
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.long_running.durable import DurableSession
from examples._offline import sequence_chat


def definition(respond=None, *, safe=True, tools=(), version=1):
    client = ScriptedClient(respond or sequence_chat(['done']))
    return ChildDefinition('reader', 'Read a task', Agent(client=client, tools=tools, compact_at=None),
                           version=version, replay_safe=safe, replay_safe_tools=frozenset(t.name for t in tools))


def journal(tmp_path, spec=None, **options):
    return ChildJournal(tmp_path / 'children.sqlite', [spec or definition()], parent='parent', **options)


def test_deduplicated_membership_and_ordered_followups_survive_reopen_without_dispatch(tmp_path):
    saved = journal(tmp_path, definition(sequence_chat(['one', 'two'])))
    child = saved.admit('request', 'reader', 'first')['id']
    assert saved.admit('request', 'reader', 'first')['id'] == child
    with pytest.raises(ValueError, match='different child'):
        saved.admit('request', 'reader', 'changed')
    saved.send(child, 'follow', 'second')
    saved.send(child, 'follow', 'second')
    with pytest.raises(ValueError, match='different input'):
        saved.send(child, 'follow', 'changed')
    assert [item['status'] for item in saved.inputs(child)] == ['queued', 'queued']
    assert saved.activate(child)['answer'] == 'one'
    reopened = journal(tmp_path, definition(sequence_chat(['two'])))
    assert len(reopened.children()) == 1 and reopened.ready() == [child]
    assert reopened.activate(child)['answer'] == 'two'
    assert reopened.activate(child) == {'id': child, 'status': 'completed'}
    assert [item['record']['answer'] for item in reopened.inputs(child)] == ['one', 'two']


def test_two_children_run_concurrently_but_a_child_has_only_one_active_input(tmp_path):
    entered, release = Event(), Event()
    barrier = Barrier(2)
    calls = []
    def respond(**request):
        calls.append(request['messages'][-1]['content'])
        if len(request['messages']) == 1:
            barrier.wait(timeout=5)
            entered.set()
            assert release.wait(5)
        return sequence_chat(['answer'])(**request)
    saved = journal(tmp_path, definition(respond))
    first = saved.admit('a', 'reader', 'a')['id']
    second = saved.admit('b', 'reader', 'b')['id']
    with ThreadPoolExecutor(max_workers=2) as pool:
        futures = [pool.submit(saved.activate, child) for child in (first, second)]
        try:
            assert entered.wait(5)
            saved.send(first, 'follow', 'later')
            assert saved.activate(first)['status'] == 'blocked'
            assert saved.ready() == []
        finally:
            release.set()
        assert [future.result(timeout=10)['status'] for future in futures] == ['completed', 'completed']
    assert sorted(calls) == ['a', 'b']
    assert saved.ready() == [first]
    assert saved.activate(first)['status'] == 'completed'
    assert calls[-1] == 'later'


@pytest.mark.parametrize('installed', [[], [definition(version=2)]])
def test_unavailable_children_remain_discoverable_but_cannot_activate(tmp_path, installed):
    saved = journal(tmp_path)
    child = saved.admit('a', 'reader', 'a')['id']
    reopened = ChildJournal(tmp_path / 'children.sqlite', installed, parent='parent')
    assert reopened.children()[0]['available'] is False
    with pytest.raises(ValueError, match='matching child'):
        reopened.activate(child)
    assert reopened.get(child)['input']['attempts'] == 0
    with pytest.raises(ValueError, match='another parent'):
        ChildJournal(tmp_path / 'children.sqlite', [], parent='someone-else')


def test_known_failure_preserves_run_turns_and_usage_and_blocks_later_inputs(tmp_path):
    usage = {'prompt_tokens': 5, 'completion_tokens': 2}
    step = [0]
    def respond(**request):
        step[0] += 1
        if step[0] == 2:
            raise APIConnectionError('offline dropped response')
        raw = json.loads(sequence_chat([[('read', {})]])(**request))
        raw['usage'] = usage
        return json.dumps(raw)
    saved = journal(tmp_path, definition(respond, tools=[Tool('read', 'Read', {}, lambda: 'ok')]))
    child = saved.admit('a', 'reader', 'a')['id']
    saved.send(child, 'b', 'b')
    failed = saved.activate(child)
    assert failed['status'] == 'failed' and failed['turns'] == 1 and failed['usage'] == [usage]
    assert saved.ready() == [] and saved.activate(child)['status'] == 'blocked'
    assert [i['status'] for i in saved.inputs(child)] == ['failed', 'queued']


def test_durable_approval_pauses_before_effect_and_host_resolution_resumes_exact_call(tmp_path):
    calls = []
    tool = Tool('write', 'Write', {}, lambda: calls.append(1) or 'written', needs_approval=True)
    saved = journal(tmp_path, definition(sequence_chat([[('write', {})], 'done']), tools=[tool]))
    child = saved.admit('a', 'reader', 'a')['id']
    paused = saved.activate(child)
    assert paused['status'] == 'paused' and calls == []
    [approval] = saved.approvals(child)
    saved.resolve_approval(child, approval['id'], True, actor='operator')
    saved.retry(child, saved.get(child)['input']['revision'], actor='operator', reason='exact call approved')
    assert saved.activate(child)['answer'] == 'done' and calls == [1]


def test_parent_save_failure_does_not_acknowledge_or_lose_child_notice(tmp_path):
    saved = journal(tmp_path)
    child = saved.admit('a', 'reader', 'a')['id']
    saved.activate(child)
    class FailingSession(SQLiteSession):
        def add_items(self, entries):
            if any(e['role'] == 'notice' for e in entries):
                raise OSError('parent save failed')
            super().add_items(entries)
    with FailingSession(tmp_path / 'parent.sqlite') as session:
        parent = Agent(client=ScriptedClient(sequence_chat(['parent answer'])),
                       inbox=saved.inbox(session), compact_at=None)
        with pytest.raises(OSError, match='parent save failed'):
            parent.run('Collect', session=session)
    reopened = journal(tmp_path)
    with SQLiteSession(tmp_path / 'parent.sqlite') as session:
        inbox = reopened.inbox(session)
        assert len(inbox()) == 1
        parent = Agent(client=ScriptedClient(sequence_chat(['parent answer'])), inbox=inbox, compact_at=None)
        result = parent.resume(session)
        assert sum(m['role'] == 'notice' for m in result.messages) == 1 and inbox() == []
        notices = [m for m in session.get_items() if m['role'] == 'notice']
        assert len(notices) == 1 and 'child_event' in notices[0]


def test_save_before_outbox_ack_is_deduplicated_after_parent_restart(tmp_path):
    saved = journal(tmp_path)
    child = saved.admit('a', 'reader', 'a')['id']
    saved.activate(child)
    with SQLiteSession(tmp_path / 'parent.sqlite') as session:
        session.add_items([{'role': 'user', 'content': 'Collect'}])
        pending = saved.inbox(session)()
        assert pending == saved.inbox(session)()
        session.add_items(pending)
        # Do not call the inbox again: outcome remains unacknowledged in its own database.
    with SQLiteSession(tmp_path / 'parent.sqlite') as session:
        assert journal(tmp_path).inbox(session)() == []
        assert len([m for m in session.get_items() if m['role'] == 'notice']) == 1


@pytest.mark.parametrize('failure_point', ['outcome', 'outbox'])
def test_outcome_and_outbox_are_atomic_on_storage_failure(tmp_path, failure_point):
    saved = journal(tmp_path)
    child = saved.admit('a', 'reader', 'a')['id']
    with sqlite3.connect(saved.path) as db:
        if failure_point == 'outcome':
            db.execute("CREATE TRIGGER fail BEFORE UPDATE ON child_inputs WHEN NEW.status = 'completed' "
                       "BEGIN SELECT RAISE(ABORT, 'disk failed'); END")
        else:
            db.execute("CREATE TRIGGER fail BEFORE INSERT ON child_outbox "
                       "BEGIN SELECT RAISE(ABORT, 'disk failed'); END")
    with pytest.raises(sqlite3.IntegrityError, match='disk failed'):
        saved.activate(child)
    assert saved.get(child)['status'] == 'active'
    with SQLiteSession(tmp_path / 'parent.sqlite') as parent:
        assert saved.inbox(parent)() == []
    with sqlite3.connect(saved.path) as db:
        db.execute('DROP TRIGGER fail')
    recovered = saved.recover(child, saved.get(child)['input']['revision'], actor='operator', reason='worker joined')
    record = recovered['input']['record']
    assert record['answer'] == 'done' and record['source'] == 'conversation'
    assert record['turns'] is None and record['usage'] is None and record['models'] is None


def test_cancel_fences_old_completion_and_records_queued_cancellation(tmp_path):
    path = tmp_path / 'children.sqlite'
    child_id = []
    def respond(**request):
        journal(tmp_path).cancel(child_id[0], actor='host', reason='stop current invocation')
        return sequence_chat(['too late'])(**request)
    saved = journal(tmp_path, definition(respond))
    child = saved.admit('a', 'reader', 'a')['id']
    child_id.append(child)
    saved.send(child, 'follow', 'later')
    with pytest.raises(ValueError, match='stale child'):
        saved.activate(child)
    assert saved.get(child)['status'] == 'cancel_requested'
    assert [i['status'] for i in saved.inputs(child)] == ['uncertain', 'cancelled']
    assert saved.ready() == []
    with pytest.raises(ValueError, match='closed'):
        saved.send(child, 'new', 'more')
    with pytest.raises(ValueError):
        saved.retry(child, saved.get(child)['input']['revision'], actor='host', reason='cannot reopen cancelled child')
    recovered = saved.recover(child, saved.get(child)['input']['revision'], actor='host',
                              reason='old invocation joined; inspect the late committed answer')
    assert recovered['status'] == 'cancel_requested'
    assert saved.outcomes(child)[0]['answer'] == 'too late'
    assert saved.outcomes(child)[0]['usage'] is None
    assert saved.outcomes(child)[0]['activation_revision'] == 1
    assert saved.outcomes(child)[0]['reconciliation_revision'] == 2
    assert saved.ready() == []


def test_interrupted_run_blocks_followups_instead_of_skipping_a_pending_conversation_input(tmp_path):
    cancelled = Event()
    cancelled.set()
    saved = journal(tmp_path)
    child = saved.admit('a', 'reader', 'a')['id']
    saved.send(child, 'follow', 'later')
    assert saved.activate(child, cancel=cancelled)['status'] == 'interrupted'
    assert saved.ready() == []
    assert [i['status'] for i in saved.inputs(child)] == ['interrupted', 'queued']


def test_activation_of_a_cancelled_queued_child_does_not_report_completion(tmp_path):
    saved = journal(tmp_path)
    child = saved.admit('a', 'reader', 'not started')['id']
    saved.cancel(child, actor='host', reason='cancel before dispatch')
    assert saved.activate(child)['status'] == 'cancel_requested'
    assert saved.inputs(child)[0]['attempts'] == 0 and saved.outcomes(child) == []


def test_parent_tool_dispatch_failure_retains_deduplicated_admission(tmp_path):
    saved = journal(tmp_path)
    def broken_dispatch(id):
        raise RuntimeError('executor unavailable')
    registry = ToolRegistry(saved.tools(broken_dispatch))
    call = {'id': 'c', 'type': 'function', 'function': {'name': 'spawn_agent',
            'arguments': json.dumps({'agent': 'reader', 'task': 'work', 'request_id': 'stable'})}}
    assert 'executor unavailable' in registry.execute(call)['content']
    assert len(saved.children()) == 1 and saved.children()[0]['status'] == 'queued'
    ready = []
    registry = ToolRegistry(saved.tools(ready.append))
    report = json.loads(registry.execute(call)['content'])
    assert ready == [report['id']] and len(saved.children()) == 1
    call['function']['arguments'] = json.dumps({'agent': 'reader', 'task': 'work', 'request_id': 'stable',
                                                'parent': 'forged'})
    assert 'TypeError' in registry.execute(call)['content']


CRASH_WORKER = '''
import os, sqlite3, sys
from agent import Agent, ScriptedClient, Tool
from agent.ext.scheduling.children import ChildJournal, ChildDefinition
from examples._offline import sequence_chat
path, point, safe = sys.argv[1:]
def effect():
    with sqlite3.connect(path + '.backend') as db:
        db.execute('CREATE TABLE IF NOT EXISTS effects (value)')
        db.execute('INSERT INTO effects VALUES (1)')
    os._exit(17)
def respond(**request):
    if point == 'active': os._exit(17)
    return sequence_chat([[('effect', {})]] if point == 'effect' else ['saved answer'])(**request)
agent = Agent(client=ScriptedClient(respond), tools=[Tool('effect', 'Effect', {}, effect)], compact_at=None)
spec = ChildDefinition('reader', 'Read', agent, replay_safe=safe == 'yes')
saved = ChildJournal(path, [spec], parent='parent')
child = saved.admit('a', 'reader', 'a')['id']
saved.send(child, 'follow', 'later')
if point == 'admit': os._exit(17)
if point == 'answer':
    with sqlite3.connect(path) as db:
        db.execute("CREATE TRIGGER fail BEFORE INSERT ON child_outbox BEGIN SELECT RAISE(ABORT, 'crash'); END")
    try: saved.activate(child)
    except sqlite3.IntegrityError: os._exit(17)
saved.activate(child)
os._exit(17)
'''


@pytest.mark.parametrize('point,expected', [('admit', 'queued'), ('active', 'active'), ('effect', 'active'),
                                         ('answer', 'active'), ('outcome', 'queued')])
def test_real_child_process_loss_preserves_admission_effect_uncertainty_and_known_answer(tmp_path, point, expected):
    path = tmp_path / 'children.sqlite'
    first = subprocess.run([sys.executable, '-c', CRASH_WORKER, str(path), point, 'no'],
                           capture_output=True, text=True, timeout=15)
    assert first.returncode == 17, first.stderr
    saved = journal(tmp_path)
    [member] = saved.children()
    child = member['id']
    assert member['status'] == expected and len(saved.inputs(child)) == 2
    if point in ('active', 'effect', 'answer'):
        if point == 'answer':
            with sqlite3.connect(path) as db:
                db.execute('DROP TRIGGER fail')
        recovered = saved.recover(child, member['input']['revision'], actor='host', reason='worker process exited')
        if point == 'answer':
            first_input = saved.inputs(child)[0]
            assert first_input['record']['answer'] == 'saved answer'
            assert first_input['record']['source'] == 'conversation' and first_input['record']['usage'] is None
            assert recovered['status'] == 'queued'
        else:
            assert recovered['status'] == 'uncertain'
            assert saved.activate(child)['status'] == 'blocked'
    if point == 'effect':
        with sqlite3.connect(str(path) + '.backend') as backend:
            assert backend.execute('SELECT COUNT(*) FROM effects').fetchone()[0] == 1
    if point == 'outcome':
        assert saved.inputs(child)[0]['record']['answer'] == 'saved answer'
        assert saved.inputs(child)[0]['record']['source'] == 'run'


@pytest.mark.parametrize('original,current,expected', [(True, True, 'queued'), (True, False, 'uncertain'),
                                                      (False, True, 'uncertain')])
def test_safe_recovery_requires_original_and_current_activation_consent(tmp_path, original, current, expected):
    path = tmp_path / 'children.sqlite'
    crashed = subprocess.run([sys.executable, '-c', CRASH_WORKER, str(path), 'active', 'yes' if original else 'no'],
                             capture_output=True, text=True, timeout=15)
    assert crashed.returncode == 17, crashed.stderr
    saved = journal(tmp_path, definition(safe=current))
    child = saved.children()[0]['id']
    result = saved.recover(child, saved.get(child)['input']['revision'], actor='host', reason='process exited')
    assert result['status'] == expected
    if expected == 'queued':
        revoked = journal(tmp_path, definition(safe=False))
        assert revoked.activate(child)['status'] == 'uncertain'


def test_reconciled_host_retry_is_one_attempt_and_cannot_bypass_the_attempt_limit(tmp_path):
    def fail(**request):
        raise APIConnectionError('no usable answer')
    saved = journal(tmp_path, definition(fail, safe=False), max_attempts=2)
    child = saved.admit('a', 'reader', 'a')['id']
    for attempt in (1, 2):
        assert saved.activate(child)['status'] == 'failed'
        item = saved.get(child)['input']
        assert item['attempts'] == attempt
        if attempt == 1:
            saved.retry(child, item['revision'], actor='host', reason='backend confirms no completed effect')
        else:
            with pytest.raises(ValueError, match='attempt limit'):
                saved.retry(child, item['revision'], actor='host', reason='cannot exceed cap')
    assert [r['attempt'] for r in saved.outcomes(child)] == [1, 2]
    assert [r['status'] for r in saved.outcomes(child)] == ['failed', 'failed']


def test_submission_lookup_does_not_admit_or_guess_a_conversation_answer(tmp_path):
    with DurableSession(tmp_path / 'conversation.sqlite') as session:
        assert session.submission('not-admitted') is None and session.get_items() == []
        session.submit('q', 'Question')
        assert session.submission('q') == {'request_id': 'q', 'prompt': 'Question', 'status': 'pending', 'answer': None}
        session.add_items([{'role': 'assistant', 'content': 'Answer'}])
        assert session.submission('q')['answer'] == 'Answer'


def test_parent_tools_dispatch_background_children_with_bound_context_and_persistent_notices(tmp_path):
    contexts, futures = [], []
    child_steps = [[('who', {})], 'first', [('who', {})], 'follow-up']
    saved = journal(tmp_path, definition(sequence_chat(child_steps),
                                       tools=[Tool('who', 'Current run context', {},
                                                   lambda: contexts.append(run_context()) or 'bound')]))
    with ThreadPoolExecutor(max_workers=2) as pool:
        def dispatch(child):
            context = contextvars.copy_context()
            futures.append(pool.submit(context.run, saved.activate, child, context=run_context()))

        def join():
            for future in list(futures):
                future.result(timeout=10)
            for child in saved.ready():
                saved.activate(child, context=run_context())
            return 'joined all admitted work'

        def parent_reply(messages, **kwargs):
            tool_results = [m for m in messages if m['role'] == 'tool']
            if not tool_results:
                step = [('spawn_agent', {'agent': 'reader', 'task': 'first', 'request_id': 'stable-spawn'})]
            elif len(tool_results) == 1:
                child = json.loads(tool_results[0]['content'])['id']
                step = [('send_agent', {'id': child, 'task': 'follow-up', 'request_id': 'stable-follow'}), ('join', {})]
            else:
                step = 'Parent received both outcomes.'
            return sequence_chat([step])(messages=messages, **kwargs)

        with SQLiteSession(tmp_path / 'parent.sqlite') as session:
            parent = Agent(client=ScriptedClient(parent_reply),
                           tools=[*saved.tools(dispatch), Tool('join', 'Join the host executor', {}, join)],
                           inbox=saved.inbox(session), compact_at=None)
            result = parent.run('Delegate', session=session, context={'user': 'alice'})
            assert result.content == 'Parent received both outcomes.'
            assert len([m for m in session.get_items() if m['role'] == 'notice']) == 2
    assert contexts == [{'user': 'alice'}, {'user': 'alice'}]
    assert len(saved.children()) == 1


def test_real_old_process_cannot_overwrite_a_recovered_committed_answer(tmp_path):
    code = '''
import sys
from agent import Agent, ScriptedClient
from agent.ext.scheduling.children import ChildJournal, ChildDefinition
from examples._offline import sequence_chat
class HeldAfterAnswer(Agent):
    def resume(self, session, **options):
        result = super().resume(session, **options)
        print('answer committed', flush=True)
        sys.stdin.readline()
        return result
agent = HeldAfterAnswer(client=ScriptedClient(sequence_chat(['known answer'])), compact_at=None)
saved = ChildJournal(sys.argv[1], [ChildDefinition('reader', 'Read', agent)], parent='parent')
child = saved.admit('a', 'reader', 'a')['id']
try:
    saved.activate(child)
except ValueError as error:
    print(str(error), flush=True)
'''
    process = subprocess.Popen([sys.executable, '-c', code, str(tmp_path / 'children.sqlite')],
                               stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.PIPE, text=True)
    try:
        assert select.select([process.stdout], [], [], 10)[0]
        assert process.stdout.readline().strip() == 'answer committed'
        saved = journal(tmp_path)
        child = saved.children()[0]['id']
        recovered = saved.recover(child, saved.get(child)['input']['revision'],
                                  actor='host', reason='test a stale checkpoint write after known answer')
        assert recovered['input']['record']['answer'] == 'known answer'
        stdout, stderr = process.communicate('release\n', timeout=10)
        assert process.returncode == 0, stderr
        assert 'stale child activation revision' in stdout
        assert len(saved.outcomes(child)) == 1
    finally:
        if process.poll() is None:
            process.kill()
        process.communicate(timeout=10)
