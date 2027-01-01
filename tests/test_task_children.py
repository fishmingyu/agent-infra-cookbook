"""Owned phases retain actual child-input identity across paid outcomes, later follow-ups and journal gaps."""

from contextlib import closing
import sqlite3

import pytest

from agent import Agent, ScriptedClient
from agent.errors import ConfigError
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.recovery.model_steps import ModelJournal, ModelRecoveryRequired
from agent.ext.recovery.responses import ResponseJournal
from agent.ext.scheduling.task_children import ChildTask
from agent.ext.scheduling.tasks import Complete, DurableTasks, Workflow
from examples._offline import response_record_chat


def services(path, calls, *, controlled=True):
    ledger = TokenLedger(path / 'tokens.sqlite', 'root', 10000)
    def answer(**body):
        calls.append('model')
        return response_record_chat(**body)
    agent = Agent(model='fixture', compact_at=None, client=ScriptedClient(
        answer, on_attempt=ledger.observer('counter', estimate=lambda body: 1)))
    children = ChildJournal(path / 'children.sqlite', [ChildDefinition(
        'counter', 'Count samples', agent, replay_safe=True)], parent='root', max_turns=1)
    responses = ResponseJournal(path / 'responses.sqlite', scope='root')
    models = ModelJournal(path / 'models.sqlite', responses, scope='root', runtime_control=controlled)
    return children, models, ledger


def phase_store(path, bridge):
    def execute(task):
        return bridge.run(tasks, task)
    tasks = DurableTasks(path / 'tasks.sqlite', [
        Workflow('parent', 1, {'work': lambda task: Complete('parent')}),
        Workflow('child', 1, {'run': execute}, frozenset({'run'}))])
    return tasks


def admit(tasks, bridge):
    tasks.submit('parent', 'parent', 'work', {})
    return bridge.admit(tasks, 'one', 'child', owner='parent', request_id='original',
                        agent='counter', prompt='Count the original samples')


def test_a_child_outcome_surviving_phase_checkpoint_failure_does_not_run_a_later_followup(tmp_path):
    calls = []
    children, models, ledger = services(tmp_path, calls)
    bridge = ChildTask(children, models, target='fixture', policy_version='v1')
    with phase_store(tmp_path, bridge) as tasks:
        task = admit(tasks, bridge)
        identity = task['state']['child']
        with sqlite3.connect(tmp_path / 'tasks.sqlite') as db:
            db.execute("CREATE TRIGGER fail BEFORE UPDATE OF status ON phase_tasks "
                       "WHEN NEW.id='one' AND NEW.status='completed' "
                       "BEGIN SELECT RAISE(ABORT,'phase checkpoint lost'); END")
        with pytest.raises(sqlite3.IntegrityError, match='phase checkpoint lost'):
            tasks.advance('one')
        assert children.get(identity)['status'] == 'completed' and calls == ['model']
        children.send(identity, 'later', 'A new input must stay queued')
        later = children.get(identity)['input']['id']
        with sqlite3.connect(tmp_path / 'tasks.sqlite') as db:
            db.execute('DROP TRIGGER fail')
        current = tasks.get('one')
        tasks.recover('one', current['revision'], actor='host', reason='old phase stopped and joined')
        done = tasks.advance('one')
        assert done['result']['answer'] == '42 samples' and done['result']['input_id'] != later
        assert children.get(identity)['input']['id'] == later and children.get(identity)['status'] == 'queued'
        assert calls == ['model'] and ledger.snapshot()['spent'] == 7


def test_lost_child_outcome_is_reconciled_separately_and_unknown_usage_stays_unknown(tmp_path):
    calls = []
    children, models, ledger = services(tmp_path, calls)
    bridge = ChildTask(children, models, target='fixture', policy_version='v1')
    with phase_store(tmp_path, bridge) as tasks:
        task = admit(tasks, bridge)
        identity = task['state']['child']
        with sqlite3.connect(children.path) as db:
            db.execute("CREATE TRIGGER fail BEFORE UPDATE OF status ON child_inputs "
                       "WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT,'child outcome lost'); END")
        with pytest.raises(sqlite3.IntegrityError, match='child outcome lost'):
            tasks.advance('one')
        with sqlite3.connect(children.path) as db:
            db.execute('DROP TRIGGER fail')
        current = tasks.get('one')
        tasks.recover('one', current['revision'], actor='host', reason='old phase stopped')
        # Task replay consent alone does not resume the active child input or dispatch another model.
        with pytest.raises(ModelRecoveryRequired, match='reconcile the original child input'):
            tasks.advance('one')
        member = children.get(identity)
        models.recover_child(children, identity, member['input']['revision'],
                             actor='host', reason='old child invocation stopped and joined')
        current = tasks.get('one')
        tasks.recover('one', current['revision'], actor='host', reason='component recovery completed')
        done = tasks.advance('one')
        assert done['result']['source'] == 'conversation' and done['result']['usage'] is None
        assert calls == ['model'] and ledger.snapshot()['spent'] == 7


def test_an_old_child_archive_cannot_turn_a_promised_input_into_fresh_admission(tmp_path):
    calls = []
    children, models, ledger = services(tmp_path, calls)
    with closing(sqlite3.connect(children.path)) as original, closing(sqlite3.connect(tmp_path / 'old.sqlite')) as old:
        original.backup(old)
    bridge = ChildTask(children, models, target='fixture', policy_version='v1')
    with phase_store(tmp_path, bridge) as tasks:
        admit(tasks, bridge)
        old_path = tmp_path / 'old.sqlite'
        with closing(sqlite3.connect(old_path)) as old, closing(sqlite3.connect(children.path)) as target:
            old.backup(target)
        with pytest.raises(ValueError, match='unknown child id'):
            admit(tasks, bridge)
        assert children.children() == [] and calls == [] and ledger.snapshot()['spent'] == 0


def test_replaced_model_component_is_rejected_before_paid_work(tmp_path):
    calls = []
    children, models, ledger = services(tmp_path, calls)
    bridge = ChildTask(children, models, target='fixture', policy_version='v1')
    with phase_store(tmp_path, bridge) as tasks:
        admit(tasks, bridge)
        bridge.models = ModelJournal(tmp_path / 'other-models.sqlite', models.responses,
                                     scope='root', runtime_control=True)
        with pytest.raises(ConfigError, match='current service configuration'):
            tasks.advance('one')
        assert calls == [] and ledger.snapshot()['spent'] == 0


def test_new_owned_model_work_requires_foreground_control_capture(tmp_path):
    calls = []
    children, models, _ = services(tmp_path, calls, controlled=False)
    with pytest.raises(ConfigError, match='runtime_control=True'):
        ChildTask(children, models, target='fixture', policy_version='v1')
    assert calls == []
