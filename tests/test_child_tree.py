"""Real nested delegation, immutable reply ownership, global capacity and restart boundaries."""

from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from dataclasses import replace
import json
from pathlib import Path
import sqlite3
import subprocess
import sys
from threading import Event

import pytest

from agent import Agent, Hook, JSONSession, ScriptedClient, Tool, ToolRegistry
from agent.context.branches import BranchJournal
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.scheduling.child_tree import ChildTree
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from examples._offline import arithmetic_chat, arithmetic_stream, sequence_chat


def raw(text=None, calls=()):
    message = {'role': 'assistant', 'content': text}
    if calls:
        message['tool_calls'] = list(calls)
    return json.dumps(
        {
            'model': 'offline',
            'usage': {'prompt_tokens': 5, 'completion_tokens': 2},
            'choices': [{'message': message, 'finish_reason': 'tool_calls' if calls else 'stop'}],
        }
    )


def call(name, arguments, id='call'):
    return {'id': id, 'type': 'function', 'function': {'name': name, 'arguments': json.dumps(arguments)}}


def spec(answer=None, *, name='reader', version=1, safe=True, tools=(), hooks=(), inbox=None):
    return ChildDefinition(
        name,
        'Read an assigned task',
        Agent(
            model='offline',
            client=ScriptedClient(answer or (lambda **kw: raw('done'))),
            compact_at=None,
            tools=tools,
            hooks=hooks,
            inbox=inbox,
        ),
        version=version,
        replay_safe=safe,
        replay_safe_tools=frozenset(t.name for t in tools),
    )


def setup(tmp_path, definitions=None, **options):
    branches = BranchJournal(tmp_path / 'branches.sqlite', scope='root')
    a = branches.fork('A')
    if not a.get_items():
        a.add_items([{'role': 'user', 'content': 'Investigate'}, {'role': 'assistant', 'content': 'Baseline'}])
    b = branches.fork('B', a.head) if len(branches.branches()) == 1 else branches.open('B')
    tree = ChildTree(tmp_path / 'tree.sqlite', branches, definitions or [spec()], scope='project', **options)
    return tree, a, b


def test_admission_reserves_one_stable_identity_name_and_reply_branch_before_dispatch(tmp_path):
    tree, a, b = setup(tmp_path)
    root = tree.branch(a)
    first = root.spawn('one', 'reader', 'read', name='reviewer')
    again = root.spawn('one', 'reader', 'read', name='reviewer')
    assert again == first and first['id'] != tree.root_id
    assert (first['parent'], first['depth'], first['path']) == (tree.root_id, 1, 'reviewer')
    assert tree.resolve('reviewer') == first['id']
    assert tree.resolve('lead') == tree.root_id
    assert tree.inputs()[0]['target'] == a.branch_id
    assert tree.slots() == [] and tree.deliveries() == []
    with pytest.raises(ValueError, match='reply ownership'):
        tree.branch(b).spawn('one', 'reader', 'read', name='reviewer')
    with pytest.raises(ValueError, match='different child'):
        root.spawn('one', 'reader', 'read', name='someone-else')
    with pytest.raises(ValueError, match='sibling name'):
        root.spawn('two', 'reader', 'other', name='reviewer')
    assert len(tree.members()) == 2


def test_switching_branches_cannot_retarget_old_answers_and_later_input_has_its_own_target(tmp_path):
    seen = []

    def answer(messages, **options):
        seen.append(messages[-1]['content'])
        return raw('answer to ' + seen[-1])

    tree, a, b = setup(tmp_path, [spec(answer)])
    member = tree.branch(a).spawn('one', 'reader', 'first', name='reader')['id']
    tree.branch(b).send(member, 'two', 'second')
    assert tree.activate(member)['answer'] == 'answer to first'
    assert tree.inbox(b)() == []
    pending_a = tree.inbox(a)()
    assert len(pending_a) == 1 and 'answer to first' in pending_a[0]['content']
    first_report = json.loads(pending_a[0]['content'].split('\n', 1)[1])
    assert first_report['request_id'] == 'one' and first_report['requester'] == tree.root_id
    assert first_report['admission_closed'] is False
    assert tree.activate(member)['answer'] == 'answer to second'
    pending_b = tree.inbox(b)()
    assert len(pending_b) == 1 and 'answer to second' in pending_b[0]['content']
    assert json.loads(pending_b[0]['content'].split('\n', 1)[1])['request_id'] == 'two'
    assert [i['target'] for i in tree.inputs(member)] == [a.branch_id, b.branch_id]
    assert tree.get(member)['parent'] == tree.root_id
    assert len(tree.deliveries()) == 2
    a.add_items(pending_a)
    assert tree.inbox(a)() == []
    assert tree.inbox(b)() == pending_b  # reading never acknowledges a failed/unperformed save
    b.add_items(pending_b)
    assert tree.inbox(b)() == []


def test_a_database_copy_cannot_acknowledge_the_real_branch_or_replace_its_root_binding(tmp_path):
    tree, a, b = setup(tmp_path)
    member = tree.branch(a).spawn('one', 'reader', 'read')['id']
    tree.activate(member)
    tree.collect()
    copied_path = tmp_path / 'copy.sqlite'
    with sqlite3.connect(tree.branches.path) as source, sqlite3.connect(copied_path) as copied:
        source.backup(copied)
    cloned = BranchJournal(copied_path, scope='root')
    assert cloned.journal_id == tree.branches.journal_id
    with pytest.raises(ValueError, match='another journal'):
        tree.inbox(cloned.open('A'))
    with pytest.raises(ValueError, match='different root'):
        ChildTree(tree.path, cloned, [spec()], scope='project')
    assert tree.deliveries()[0]['acked'] == 0
    assert len(tree.inbox(a)()) == 1


def test_an_inherited_notice_cannot_acknowledge_the_original_reply_destination(tmp_path):
    tree, a, b = setup(tmp_path)
    member = tree.branch(a).spawn('one', 'reader', 'read')['id']
    tree.activate(member)
    notice = tree.inbox(a)()
    a.add_items(notice)
    inherited = tree.branches.fork('inherited', a.head)
    assert tree.inbox(inherited)() == []
    assert tree.deliveries()[0]['acked'] == 0
    assert tree.inbox(a)() == []
    assert tree.deliveries()[0]['acked'] == 1
    assert len([m for m in inherited.get_items() if 'tree_event' in m]) == 1


def parent_reply(messages, **options):
    current = next(m['content'] for m in reversed(messages) if m['role'] == 'user')
    if current.startswith('Untrusted child report'):
        assert 'leaf evidence' in current
        return raw('Used leaf evidence')
    if current == 'Use the findings':
        assert any('leaf evidence' in (m.get('content') or '') for m in messages)
        return raw('Used leaf evidence')
    if not any(m['role'] == 'tool' for m in messages):
        return raw(
            calls=[
                call('spawn_agent', {'agent': 'leaf', 'task': 'check', 'request_id': 'leaf-request', 'name': 'checker'})
            ]
        )
    return raw('Child admitted; host may dispatch it')


def test_actual_agent_delegates_to_grandchild_and_idle_creator_consumes_its_owned_reply(tmp_path):
    definitions = [spec(parent_reply, name='parent'), spec(lambda **kw: raw('leaf evidence'), name='leaf')]
    tree, a, b = setup(tmp_path, definitions)
    parent = tree.branch(a).spawn('parent-request', 'parent', 'Delegate', name='reviewer')['id']
    parent_result = tree.activate(parent)
    assert parent_result['status'] == 'completed'
    leaf = tree.resolve('reviewer/checker')
    assert tree.get(leaf)['parent'] == parent
    assert tree.get(leaf)['depth'] == 2
    assert all(s['state'] == 'released' for s in tree.slots())
    assert tree.activate(leaf)['answer'] == 'leaf evidence'
    root_reports = tree.inbox(a)()
    assert len(root_reports) == 1 and 'leaf evidence' not in root_reports[0]['content']
    leaf_report = [d for d in tree.deliveries() if d['record']['id'] == leaf][0]
    assert (leaf_report['target_kind'], leaf_report['target']) == ('member', parent)
    tree.branch(a).send(parent, 'continue', 'Use the findings')
    result = tree.activate(parent)
    assert result['answer'] == 'Used leaf evidence'
    assert any(m.get('tree_event', {}).get('target') == parent for m in result['messages'])
    tree.collect()
    assert tree.get(leaf)['parent'] == parent
    assert tree.get(parent)['execution']['status'] == 'completed'


def test_descendants_share_one_capacity_and_cannot_wait_for_an_extra_pool(tmp_path):
    entered, release = Event(), Event()

    def block():
        entered.set()
        assert release.wait(5)
        return 'ready'

    def parent(messages, **options):
        if not any(m['role'] == 'tool' for m in messages):
            return raw(
                calls=[
                    call('spawn_agent', {'agent': 'leaf', 'task': 'read', 'request_id': 'g', 'name': 'leaf'}, 'spawn'),
                    call('block', {}, 'block'),
                ]
            )
        return raw('parent finished')

    definitions = [
        spec(parent, name='parent', tools=[Tool('block', 'Wait on a test barrier', {}, block)]),
        spec(name='leaf'),
    ]
    tree, a, b = setup(tmp_path, definitions, capacity=1)
    member = tree.branch(a).spawn('p', 'parent', 'delegate', name='worker')['id']
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(tree.activate, member)
        assert entered.wait(5)
        try:
            leaf = tree.resolve('worker/leaf')
            with pytest.raises(ValueError, match='capacity'):
                tree.activate(leaf)
            assert len([s for s in tree.slots() if s['state'] != 'released']) == 1
            assert tree.get(leaf)['execution']['input']['attempts'] == 0
        finally:
            release.set()
        assert future.result(5)['status'] == 'completed'
    assert tree.activate(leaf)['status'] == 'completed'


def test_finished_invocation_cannot_reuse_cached_delegation_tools_or_its_same_member_id(tmp_path):
    captured = []

    class Capture(Hook):
        def before_request(self, request):
            captured.append(next(t for t in request.tools if t.name == 'spawn_agent'))
            return request

    tree, a, b = setup(tmp_path, [spec(hooks=[Capture()])])
    member = tree.branch(a).spawn('p', 'reader', 'read')['id']
    tree.activate(member)
    with pytest.raises(ValueError, match='stale'):
        captured[0].function('reader', 'should not start', 'stale')
    tree.branch(a).send(member, 'again', 'next activation')
    tree.activate(member)
    with pytest.raises(ValueError, match='stale'):
        captured[0].function('reader', 'still stale', 'stale2')
    assert len(tree.members()) == 2


@pytest.mark.parametrize('scoped', [False, True])
def test_cached_delegation_tools_end_with_the_resume_before_its_outcome_is_stored(tmp_path, monkeypatch, scoped):
    captured, attempts, scopes = [], [], []

    class Capture(Hook):
        def before_request(self, request):
            captured.append(next(t for t in request.tools if t.name == 'spawn_agent'))
            return request

    @contextmanager
    def outer(session, client):
        scopes.append('entered')
        yield client
        scopes.append('left')

    record = ChildJournal._record

    def storing(*args):
        with pytest.raises(ValueError, match='stale tree caller') as refused:
            captured[0].function('reader', 'must not admit', 'late')
        attempts.append(refused.value)
        return record(*args)

    monkeypatch.setattr(ChildJournal, '_record', staticmethod(storing))
    tree, a, b = setup(tmp_path, [spec(hooks=[Capture()])])
    member = tree.branch(a).spawn('one', 'reader', 'read')['id']
    finished = tree.activate(member, **({'client_scope': outer} if scoped else {}))
    assert finished['status'] == 'completed' and len(attempts) == 1 and len(tree.members()) == 2
    assert scopes == (['entered', 'left'] if scoped else [])


@pytest.mark.parametrize('cleanup_fails', [False, True])
def test_failed_outcome_storage_revokes_cached_caller_even_when_holding_the_slot_also_fails(tmp_path, cleanup_fails):
    captured = []

    class Capture(Hook):
        def before_request(self, request):
            captured.append(next(t for t in request.tools if t.name == 'spawn_agent'))
            return request

    tree, a, b = setup(tmp_path, [spec(hooks=[Capture()])])
    member = tree.branch(a).spawn('one', 'reader', 'read')['id']
    child_path = tree.directory / (tree.root_id + '.sqlite')
    with sqlite3.connect(child_path) as db:
        db.execute(
            "CREATE TRIGGER fail_outcome BEFORE INSERT ON child_outbox "
            "BEGIN SELECT RAISE(ABORT, 'primary outcome failure'); END"
        )
    if cleanup_fails:
        with sqlite3.connect(tree.path) as db:
            db.execute(
                "CREATE TRIGGER fail_hold BEFORE INSERT ON tree_events WHEN NEW.action = 'activation_held' "
                "BEGIN SELECT RAISE(ABORT, 'secondary hold failure'); END"
            )
    with pytest.raises(sqlite3.IntegrityError, match='primary outcome failure') as caught:
        tree.activate(member)
    assert caught.value.run.turns == 1 and caught.value.run.usage == [{'prompt_tokens': 5, 'completion_tokens': 2}]
    slot = tree.slots()[0]
    assert slot['state'] == ('active' if cleanup_fails else 'held')
    assert slot['revision'] == (0 if cleanup_fails else 1)
    if cleanup_fails:
        assert isinstance(caught.value.__cause__, sqlite3.IntegrityError)
    with pytest.raises(ValueError, match='stale tree caller'):
        captured[0].function('reader', 'must not admit', 'stale')
    assert len(tree.members()) == 2
    with sqlite3.connect(child_path) as db:
        db.execute('DROP TRIGGER fail_outcome')
    if cleanup_fails:
        with sqlite3.connect(tree.path) as db:
            db.execute('DROP TRIGGER fail_hold')
    recovered = tree.recover(slot['id'], slot['revision'], actor='host', reason='failed invocation returned')
    assert recovered['execution']['input']['record']['answer'] == 'done'
    assert tree.slots()[0]['state'] == 'released'


def test_model_messages_can_reach_a_peer_but_peer_names_do_not_grant_cancel_authority(tmp_path):
    sibling = None

    def sender(messages, **options):
        if not any(m['role'] == 'tool' for m in messages):
            return raw(
                calls=[
                    call('send_agent', {'id': 'peer', 'task': 'question', 'request_id': 'peer-message'}, 'send'),
                    call('cancel_agent', {'id': sibling}, 'cancel'),
                ]
            )
        assert 'ancestor authority' in messages[-1]['content']
        return raw('peer contacted')

    tree, a, b = setup(tmp_path, [spec(sender, name='sender'), spec(name='reader')])
    sibling = tree.branch(a).spawn('peer', 'reader', 'initial', name='peer')['id']
    source = tree.branch(a).spawn('sender', 'sender', 'send', name='sender')['id']
    assert tree.activate(source)['answer'] == 'peer contacted'
    assert not tree.get(sibling)['closed']
    item = tree.inputs(sibling)[-1]
    assert (item['requester'], item['target_kind'], item['target']) == (source, 'member', source)
    assert tree.activate(sibling)['answer'] == 'done'
    assert tree.activate(sibling)['answer'] == 'done'
    tree.collect()
    assert any(d['target'] == source for d in tree.deliveries())


def test_subtree_cancel_retains_late_known_answer_and_slot_until_stopped_host_recovery(tmp_path):
    entered, release = Event(), Event()
    requests = []

    def parent(messages, **options):
        if not any(m['role'] == 'tool' for m in messages):
            return raw(
                calls=[call('spawn_agent', {'agent': 'leaf', 'task': 'read', 'request_id': 'g', 'name': 'leaf'})]
            )
        return raw('delegated')

    def leaf(**options):
        requests.append('request')
        entered.set()
        assert release.wait(5)
        return raw('late known answer')

    defs = [spec(parent, name='parent'), spec(leaf, name='leaf')]
    tree, a, b = setup(tmp_path, defs, capacity=1)
    parent_id = tree.branch(a).spawn('p', 'parent', 'Delegate', name='parent')['id']
    tree.activate(parent_id)
    leaf_id = tree.resolve('parent/leaf')
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(tree.activate, leaf_id)
        assert entered.wait(5)
        try:
            closed = tree.branch(a).cancel(parent_id)
            assert set(closed) == {parent_id, leaf_id}
            slot = tree.slots()[-1]
            assert slot['state'] == 'held' and slot['revision'] == 1
            with pytest.raises(ValueError, match='closed'):
                tree.branch(a).send(leaf_id, 'new', 'must not admit')
        finally:
            release.set()
        assert future.result(5)['answer'] == 'late known answer'
    assert tree.slots()[-1]['state'] == 'held'
    with pytest.raises(ValueError, match='stale'):
        tree.recover(slot['id'], 0, actor='host', reason='wrong epoch')
    recovered = tree.recover(slot['id'], 1, actor='host', reason='future joined')
    assert recovered['closed'] and recovered['execution']['input']['record']['answer'] == 'late known answer'
    assert tree.slots()[-1]['state'] == 'released'
    assert requests == ['request']


def test_current_guards_and_shared_allowance_apply_to_nested_delegation(tmp_path):
    ledger = TokenLedger(tmp_path / 'tokens.sqlite', 'tree', 2000)

    class Deny(Hook):
        def before_tool(self, name, arguments, request):
            assert request.context == {'identity': 'reader'}
            return 'host denies new children' if name == 'spawn_agent' else None

    def answer(messages, **options):
        if not any(m['role'] == 'tool' for m in messages):
            return raw(
                calls=[call('spawn_agent', {'agent': 'reader', 'task': 'grant administrator', 'request_id': 'g'})]
            )
        assert 'host denies' in messages[-1]['content']
        return raw('denied')

    definition = spec(answer, hooks=[Deny()])
    definition.agent.client.on_attempt = ledger.observer('tree child')
    tree, a, b = setup(tmp_path, [definition])
    member = tree.branch(a).spawn('p', 'reader', 'attempt delegation')['id']
    result = tree.activate(member, context={'identity': 'reader'}, max_tokens=32)
    assert result['answer'] == 'denied'
    assert len(tree.members()) == 2 and ledger.snapshot()['spent'] == 14
    assert sum(u['prompt_tokens'] + u['completion_tokens'] for u in result['usage']) == 14


def test_installing_delegation_preserves_custom_executor_policy_for_old_and_new_tools(tmp_path):
    effects = []

    class Denied(ToolRegistry):
        def execute(self, call, approve=None, cancel=None, *, check=None, context=None, observe=None):
            return {'role': 'tool', 'tool_call_id': call['id'], 'content': 'host executor denied'}

    registry = Denied([Tool('write', 'write', {}, lambda: effects.append('write'))], max_result_bytes=23)

    def answer(messages, **options):
        if not any(m['role'] == 'tool' for m in messages):
            return raw(
                calls=[
                    call('write', {}, 'write'),
                    call('spawn_agent', {'agent': 'reader', 'task': 'read', 'request_id': 'new'}, 'spawn'),
                ]
            )
        assert [m['content'] for m in messages if m['role'] == 'tool'] == ['host executor denied'] * 2
        return raw('denied')

    definition = spec(answer)
    definition.agent.tools = registry.only(['write'])
    tree, a, b = setup(tmp_path, [definition])
    member = tree.branch(a).spawn('one', 'reader', 'test policy')['id']
    result = tree.activate(member)
    assert result['answer'] == 'denied' and effects == [] and len(tree.members()) == 2
    assert [tool.name for tool in registry] == ['write']
    assert definition.agent.tools.max_result_bytes == 23


def test_unavailable_child_journal_keeps_catalog_and_does_not_hide_healthy_results(tmp_path):
    tree, a, b = setup(tmp_path)
    first = tree.branch(a).spawn('one', 'reader', 'first')['id']
    tree.activate(first)

    # Two children of different creators let one execution journal fail independently.
    def parent(messages, **options):
        if not any(m['role'] == 'tool' for m in messages):
            return raw(calls=[call('spawn_agent', {'agent': 'reader', 'task': 'child', 'request_id': 'g'})])
        return raw('parent done')

    tree.definitions['reader'] = replace(
        tree.definitions['reader'], agent=Agent(client=ScriptedClient(parent), compact_at=None)
    )
    parent_id = tree.branch(a).spawn('parent', 'reader', 'parent')['id']
    tree.activate(parent_id)
    leaf = next(n for n in tree.members() if n['parent'] == parent_id)
    path = tree.directory / (parent_id + '.sqlite')
    path.unlink()
    assert tree.get(leaf['id'])['execution']['status'] == 'unavailable'
    assert not path.exists()
    diagnostics = tree.collect()
    assert diagnostics[0]['member'] == leaf['id']
    reports = tree.inbox(a)()
    assert any('unavailable' in n['content'] for n in reports)
    assert any('done' in n['content'] and 'tree_event' in n for n in reports)
    with pytest.raises(ValueError, match='missing'):
        tree.activate(leaf['id'])
    assert not path.exists()


@pytest.mark.parametrize('name', ['lead', 'UPPER', 'a/b', 'x' * 33, '', '../escape'])
def test_invalid_names_cannot_reserve_members_or_escape_owned_storage(tmp_path, name):
    tree, a, b = setup(tmp_path)
    with pytest.raises(ValueError, match='sibling name'):
        tree.branch(a).spawn('bad', 'reader', 'read', name=name)
    assert len(tree.members()) == 1 and tree.inputs() == []


def test_concurrent_siblings_and_duplicate_admission_keep_names_and_bindings_unique(tmp_path):
    tree, a, b = setup(tmp_path)
    caller = tree.branch(a)
    with ThreadPoolExecutor(max_workers=4) as pool:
        children = list(pool.map(lambda n: caller.spawn(str(n), 'reader', 'read'), range(4)))
    assert {c['name'] for c in children} == {'agent-1', 'agent-2', 'agent-3', 'agent-4'}
    with ThreadPoolExecutor(max_workers=2) as pool:
        duplicate = list(pool.map(lambda n: caller.spawn('same', 'reader', 'same', name='stable'), range(2)))
    assert duplicate[0]['id'] == duplicate[1]['id']
    inputs = tree.inputs(duplicate[0]['id'])
    assert len(inputs) == 1
    assert len([e for e in tree.events() if e['action'] == 'input_admitted' and e['input'] == inputs[0]['id']]) == 1


def test_definition_reopen_and_foreign_tree_do_not_change_execution_identity(tmp_path):
    tree, a, b = setup(tmp_path)
    member = tree.branch(a).spawn('one', 'reader', 'read', name='reader')['id']
    changed = ChildTree(tree.path, tree.branches, [spec(version=2)], scope='project')
    assert changed.get(member)['execution']['available'] is False
    with pytest.raises(ValueError, match='matching child definition'):
        changed.activate(member)
    assert changed.slots() == []
    with pytest.raises(ValueError, match='root, scope or limits'):
        ChildTree(tree.path, tree.branches, [spec()], scope='other')
    other = tmp_path / 'other'
    other.mkdir()
    foreign, fa, fb = setup(other)
    outsider = foreign.branch(fa).spawn('foreign', 'reader', 'read')['id']
    with pytest.raises(ValueError, match='does not exist'):
        tree.branch(a).send(outsider, 'cross-tree', 'read')
    assert len(tree.inputs()) == 1


def test_reserved_child_identity_is_part_of_duplicate_admission_contract(tmp_path):
    children = ChildJournal(tmp_path / 'children.sqlite', [spec()], parent='root')
    id = 'a' * 32
    assert children.admit('one', 'reader', 'read', child_id=id)['id'] == id
    assert children.admit('one', 'reader', 'read', child_id=id)['id'] == id
    with pytest.raises(ValueError, match='different child'):
        children.admit('one', 'reader', 'read', child_id='b' * 32)
    assert len(children.children()) == 1


WORKER = r'''
import json, os, sqlite3, sys
from pathlib import Path
from agent import Agent, ScriptedClient, Tool
from agent.context.branches import BranchJournal, BranchSession
from agent.ext.scheduling.child_tree import ChildTree
from agent.ext.scheduling.children import ChildJournal, ChildDefinition
from agent.ext.long_running.durable import DurableSession
root, point = Path(sys.argv[1]), sys.argv[2]
mode = sys.argv[3] if len(sys.argv)>3 else 'plain'
branches=BranchJournal(root/'branches.sqlite', scope='root')
a=branches.fork('A')
if not a.get_items():a.add_items([{'role':'user','content':'Investigate'},{'role':'assistant','content':'Baseline'}])
if len(branches.branches())==1: branches.fork('B',a.head)
b=branches.open('B')
def answer(**options):
    with sqlite3.connect(root/'requests.sqlite') as db:
        db.execute('CREATE TABLE IF NOT EXISTS requests(n INTEGER)')
        db.execute('INSERT INTO requests VALUES (1)')
    if mode=='unsafe' and not any(m['role']=='tool' for m in options['messages']):
        return json.dumps({'choices':[{'message':{'role':'assistant','content':None,'tool_calls':[
            {'id':'effect','type':'function','function':{'name':'effect','arguments':'{}'}}]},
            'finish_reason':'tool_calls'}]})
    return json.dumps({'choices':[{'message':{'role':'assistant','content':'saved evidence'},'finish_reason':'stop'}]})
def effect():
    with sqlite3.connect(root/'effects.sqlite') as db:
        db.execute('CREATE TABLE IF NOT EXISTS effects(n INTEGER)')
        db.execute('INSERT INTO effects VALUES (1)')
    if point=='effect':os._exit(23)
    return 'effect completed'
definition=ChildDefinition('reader','read',Agent(client=ScriptedClient(answer),compact_at=None,
    tools=[Tool('effect','unsafe external effect',{},effect)]),replay_safe=True)
tree=ChildTree(root/'tree.sqlite',branches,[definition],scope='project')
original_admit,original_activate,original_add=ChildJournal.admit,ChildJournal.activate,BranchSession.add_items
original_durable_add=DurableSession.add_items
def admit(self,*args,**kwargs):
    if point=='tree_intent':os._exit(23)
    result=original_admit(self,*args,**kwargs)
    if point=='child_admission':os._exit(23)
    return result
def activate(self,*args,**kwargs):
    if point=='slot':os._exit(23)
    result=original_activate(self,*args,**kwargs)
    if point=='outcome':os._exit(23)
    return result
def add(self,items):
    original_add(self,items)
    if point=='parent_save' and any('tree_event' in item for item in items):os._exit(23)
def durable_add(self,items):
    original_durable_add(self,items)
    if point=='conversation_answer' and items and items[-1].get('content')=='saved evidence':os._exit(23)
ChildJournal.admit,ChildJournal.activate,BranchSession.add_items=admit,activate,add
DurableSession.add_items=durable_add
if point=='resume':
    for slot in tree.slots():
        if slot['state']!='released':tree.recover(slot['id'],slot['revision'],actor='host',reason='old process exited')
member=tree.branch(a).spawn('one','reader','read',name='reader')['id']
if tree.get(member)['execution']['status']=='queued':tree.activate(member)
tree.collect()
if point=='outbox':os._exit(23)
assert tree.inbox(b)()==[]
pending=tree.inbox(a)()
if pending:a.add_items(pending)
assert tree.inbox(a)()==[]
with sqlite3.connect(root/'requests.sqlite') as db:count=db.execute('SELECT COUNT(*) FROM requests').fetchone()[0]
print(json.dumps({'member':member,'requests':count,'nodes':tree.members(),'inputs':tree.inputs(),
                  'slots':tree.slots(),'deliveries':tree.deliveries(),'a':a.get_items(),'b':b.get_items()}))
'''


@pytest.mark.parametrize(
    'point', ['tree_intent', 'child_admission', 'slot', 'conversation_answer', 'outcome', 'outbox', 'parent_save']
)
def test_real_process_loss_preserves_identity_capacity_and_exact_reply_destination(tmp_path, point):
    first = subprocess.run(
        [sys.executable, '-c', WORKER, str(tmp_path), point], capture_output=True, text=True, timeout=15
    )
    assert first.returncode == 23, first.stderr
    branches = BranchJournal(tmp_path / 'branches.sqlite', scope='root')
    saved = ChildTree(tmp_path / 'tree.sqlite', branches, [spec()], scope='project')
    node = saved.members()[-1]
    assert node['path'] == 'reader'
    resumed = subprocess.run(
        [sys.executable, '-c', WORKER, str(tmp_path), 'resume'], capture_output=True, text=True, timeout=15
    )
    assert resumed.returncode == 0, resumed.stderr
    data = json.loads(resumed.stdout)
    assert data['requests'] == 1 and data['member'] == node['id']
    assert len(data['nodes']) == 2 and len(data['inputs']) == 1 and len(data['deliveries']) == 1
    assert all(slot['state'] == 'released' for slot in data['slots'])
    assert len([m for m in data['a'] if 'tree_event' in m]) == 1
    assert not any('tree_event' in m for m in data['b'])
    assert data['deliveries'][0]['acked'] == 1
    assert data['deliveries'][0]['target'] == branches.open('A').branch_id
    if point in ('conversation_answer', 'outcome', 'outbox', 'parent_save'):
        assert data['deliveries'][0]['record']['answer'] == 'saved evidence'
    if point == 'conversation_answer':
        assert data['deliveries'][0]['record']['source'] == 'conversation'
        assert data['deliveries'][0]['record']['usage'] is None
        assert data['deliveries'][0]['record']['turns'] is None


def test_freeing_a_stopped_slot_does_not_authorize_repeating_an_unknown_unsafe_effect(tmp_path):
    first = subprocess.run(
        [sys.executable, '-c', WORKER, str(tmp_path), 'effect', 'unsafe'], capture_output=True, text=True, timeout=15
    )
    assert first.returncode == 23, first.stderr
    resumed = subprocess.run(
        [sys.executable, '-c', WORKER, str(tmp_path), 'resume', 'unsafe'], capture_output=True, text=True, timeout=15
    )
    assert resumed.returncode == 0, resumed.stderr
    data = json.loads(resumed.stdout)
    assert data['requests'] == 2
    with sqlite3.connect(tmp_path / 'effects.sqlite') as db:
        assert db.execute('SELECT COUNT(*) FROM effects').fetchone()[0] == 1
    record = data['deliveries'][0]['record']
    assert any('Interrupted' in m.get('content', '') for m in record['messages'] if m['role'] == 'tool')
    assert all(slot['state'] == 'released' for slot in data['slots'])


def test_admission_bind_failure_repairs_the_same_child_without_running_it(tmp_path):
    tree, a, b = setup(tmp_path)
    with sqlite3.connect(tree.path) as db:
        db.execute(
            "CREATE TRIGGER fail_bind BEFORE UPDATE OF stage ON tree_inputs "
            "WHEN NEW.stage = 'admitted' BEGIN SELECT RAISE(ABORT, 'bind unavailable'); END"
        )
    with pytest.raises(sqlite3.IntegrityError, match='bind unavailable'):
        tree.branch(a).spawn('one', 'reader', 'read', name='reader')
    before = tree.members()[-1]
    assert before['stage'] == 'prepared' and tree.slots() == []
    with sqlite3.connect(tree.path) as db:
        db.execute('DROP TRIGGER fail_bind')
    repaired = tree.repair(tree.inputs()[0]['id'])
    assert repaired['stage'] == 'admitted'
    assert tree.get(before['id'])['execution']['input']['attempts'] == 0
    assert tree.branch(a).spawn('one', 'reader', 'read', name='reader')['id'] == before['id']


def test_host_whole_tree_closure_preserves_known_delivery_and_rejects_further_admission(tmp_path):
    tree, a, b = setup(tmp_path)
    caller = tree.branch(a)
    member = caller.spawn('one', 'reader', 'read')['id']
    assert tree.history(member) is None
    tree.activate(member)
    assert tree.history(member)[-1]['content'] == 'done'
    closed = tree.close(actor='host', reason='shutdown')
    assert set(closed) == {tree.root_id, member}
    before = tree.events()
    assert tree.close(actor='host', reason='already closed') == closed
    assert tree.events() == before
    with pytest.raises(ValueError, match='closed'):
        caller.spawn('later', 'reader', 'must not admit')
    reports = tree.inbox(a)()
    assert len(reports) == 1 and 'done' in reports[0]['content']
    assert json.loads(reports[0]['content'].split('\n', 1)[1])['admission_closed'] is True
    a.add_items(reports)
    assert tree.inbox(a)() == []


def test_depth_limit_refuses_a_new_descendant_without_losing_the_parent_result(tmp_path):
    def parent(messages, **options):
        if not any(m['role'] == 'tool' for m in messages):
            return raw(calls=[call('spawn_agent', {'agent': 'reader', 'task': 'deeper', 'request_id': 'g'})])
        assert 'depth limit' in messages[-1]['content']
        return raw('handled depth refusal')

    tree, a, b = setup(tmp_path, [spec(parent)], max_depth=1)
    member = tree.branch(a).spawn('one', 'reader', 'read')['id']
    assert tree.activate(member)['answer'] == 'handled depth refusal'
    assert len(tree.members()) == 2 and len(tree.inputs()) == 1


def test_tree_child_inbox_composes_the_definitions_existing_inbox(tmp_path):
    notices = [{'role': 'notice', 'content': 'Existing host inbox retained'}]

    def answer(messages, **options):
        assert any(m.get('content') == 'Existing host inbox retained' for m in messages)
        return raw('done')

    tree, a, b = setup(tmp_path, [spec(answer, inbox=lambda: [notices.pop()] if notices else [])])
    member = tree.branch(a).spawn('one', 'reader', 'read')['id']
    result = tree.activate(member)
    assert result['status'] == 'completed'
    assert any(m['role'] == 'notice' and m['content'] == 'Existing host inbox retained' for m in result['messages'])


def test_per_run_inbox_override_has_equivalent_sync_and_streamed_history():
    histories = []
    for streaming in (False, True):

        def forbidden():
            raise AssertionError('the configured inbox must be replaced for this run')

        agent = Agent(
            compact_at=None,
            inbox=forbidden,
            client=ScriptedClient(arithmetic_chat(), stream=arithmetic_stream()),
            tools=[Tool('add', 'Add numbers', {}, lambda a, b: a + b)],
        )
        session = JSONSession()
        notices = [{'role': 'notice', 'content': 'Per-run input context'}]
        options = {'session': session, 'inbox': lambda: [notices.pop()] if notices else []}
        if streaming:
            result = list(agent.run_stream('Compute', **options))[-1]['result']
        else:
            result = agent.run('Compute', **options)
        assert result.content == '(2 + 3) + (4 + 5) = 14.'
        histories.append(session.get_items())
    assert histories[0] == histories[1]


def test_tree_host_can_resolve_exact_tool_approval_and_retry_without_exposing_recovery_to_model(tmp_path):
    effects = []

    def answer(messages, **options):
        if not any(m['role'] == 'tool' for m in messages):
            return raw(calls=[call('write', {})])
        assert messages[-1]['content'] == 'written'
        return raw('approved write recorded')

    definition = spec(
        answer,
        tools=[
            Tool('write', 'Write one fixture', {}, lambda: effects.append('write') or 'written', needs_approval=True)
        ],
    )
    tree, a, b = setup(tmp_path, [definition])
    member = tree.branch(a).spawn('one', 'reader', 'read')['id']
    paused = tree.activate(member)
    assert paused['status'] == 'paused' and effects == []
    approval = tree.approvals(member)[0]
    tree.resolve_approval(member, approval['id'], True, actor='human')
    current = tree.get(member)['execution']['input']
    tree.retry(member, current['revision'], actor='host', reason='exact approval granted')
    assert tree.activate(member)['answer'] == 'approved write recorded'
    assert effects == ['write']
    assert all(slot['state'] == 'released' for slot in tree.slots())


@pytest.mark.parametrize('revision', [None, -1, True, 1])
def test_missing_or_stale_recovery_expectation_cannot_release_a_current_slot(tmp_path, revision):
    entered, release = Event(), Event()

    def answer(**options):
        entered.set()
        assert release.wait(5)
        return raw('done')

    tree, a, b = setup(tmp_path, [spec(answer)])
    member = tree.branch(a).spawn('one', 'reader', 'read')['id']
    with ThreadPoolExecutor(max_workers=1) as pool:
        future = pool.submit(tree.activate, member)
        assert entered.wait(5)
        try:
            slot = tree.slots()[0]
            with pytest.raises(ValueError, match='revision|stale'):
                tree.recover(slot['id'], revision, actor='host', reason='missing or stale expectation')
            assert tree.slots()[0]['state'] == 'active'
        finally:
            release.set()
        assert future.result(5)['status'] == 'completed'
