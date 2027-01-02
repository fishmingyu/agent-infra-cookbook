import json
import sqlite3
import subprocess
import sys
import threading
import pytest
from agent import Agent, ScriptedClient, Tool
from agent.errors import Paused
from agent.ext.long_running.durable import DurableSession
from examples._offline import durable_chat


def test_pending_approval_survives_process_restart_and_rejection_cannot_execute(tmp_path):
    path = tmp_path / 'db'
    command = [sys.executable, '-m', 'examples.21_approvals', str(path)]
    first = subprocess.run([*command, 'wait'], capture_output=True, text=True, check=True)
    assert 'paused: order-41 waits for a decision; attempts: order-41 0, order-99 0' in first.stdout
    assert not (tmp_path / 'db.backend').exists()
    # Another process still pauses without spending an attempt.
    again = subprocess.run([*command, 'wait'], capture_output=True, text=True, check=True)
    assert again.stdout == first.stdout
    # The worker that rejects resumes first and pauses as the others did; after Kim's decision it resumes again. A
    # rejection is order 41's result, and reaches no other call: order 99 waits for a decision of its own.
    rejected = subprocess.run([*command, 'reject'], capture_output=True, text=True, check=True)
    assert rejected.stdout.startswith(first.stdout.splitlines()[0] + '\nrejected: order-41, by kim\n')
    assert 'rejected: order-41, by kim\npaused: order-99 waits for a decision' in rejected.stdout
    assert not (tmp_path / 'db.backend').exists()
    with DurableSession(path) as session:
        assert json.loads(session.tasks[0]['result']['content'])['error']['type'] == 'Rejected'
        assert session.tasks[1]['result'] is None


def test_exact_call_decisions_are_immutable(tmp_path):
    effects = []
    tool = Tool('record_order', 'Record', {}, lambda **kw: effects.append(kw) or {'recorded': True},
                needs_approval=True)
    agent = Agent(model='offline', tools=[tool], client=ScriptedClient(durable_chat), compact_at=None)
    with DurableSession(tmp_path / 'db') as session:
        session.submit('one', 'Record')
        with pytest.raises(Paused) as stop:
            session.resume(agent, approve=session.approve)
        assert stop.value.run.messages == session.get_items() and effects == []
        request = session.pending_approvals[0]
        assert request['call']['function']['arguments'] == '{"operation_id": "order-41"}'
        assert session.resolve(request['id'], True, 'reviewer')['decision'] == 'approved'
        with pytest.raises(ValueError, match='differently'):
            session.resolve(request['id'], False, 'other')
        assert session.resume(agent, approve=session.approve).content.startswith('Recorded')
        assert len(effects) == 1 and session.tasks[0]['attempts'] == 1
        assert session.pending_approvals == []



def test_a_decision_from_another_thread_waits_for_the_transaction_the_run_has_open(tmp_path):
    # Both threads use one connection, which has one open transaction: the decision's commit must not end the run's.
    tool = Tool('record_order', 'Record', {}, lambda **kw: {'recorded': True}, needs_approval=True)
    agent = Agent(model='offline', tools=[tool], client=ScriptedClient(durable_chat), compact_at=None)
    with DurableSession(tmp_path / 'db') as session:
        session.submit('one', 'Record')
        with pytest.raises(Paused):
            session.resume(agent, approve=session.approve)
        stored, id = session.get_items(), session.pending_approvals[0]['id']
        reviewer = threading.Thread(target=session.resolve, args=(id, True, 'reviewer'), daemon=True)
        with pytest.raises(RuntimeError, match='cut short'), session._db:
            session._append([{'role': 'user', 'content': 'half a batch'}])
            reviewer.start()
            reviewer.join(0.2)
            assert reviewer.is_alive()
            raise RuntimeError('the run is cut short')
        reviewer.join(5)
        assert session.get_items() == stored  # the run's half batch is undone
        assert session.pending_approvals == [] and session.resolve(id, True, 'reviewer')['decision'] == 'approved'


def test_a_rejection_holds_whichever_entry_point_resumes(tmp_path):
    effects = []
    tool = Tool('record_order', 'Record', {}, lambda **kw: effects.append(kw) or {'recorded': True},
                needs_approval=True)
    agent = Agent(model='offline', tools=[tool], client=ScriptedClient(durable_chat), compact_at=None)
    with DurableSession(tmp_path / 'db') as session:
        session.submit('one', 'Record')
        with pytest.raises(Paused):
            session.resume(agent, approve=session.approve)
        session.resolve(session.pending_approvals[0]['id'], False, 'reviewer')
        agent.resume(session, approve=lambda call: True)  # the generic API, with an approver that says yes
        assert effects == []
        assert json.loads(session.get_items()[2]['content'])['error']['type'] == 'Rejected'


def test_an_approved_call_still_passes_the_current_guards(tmp_path):
    from agent import Hook
    class Freeze(Hook):
        def before_tool(self, name, arguments, request):
            return 'orders are frozen'
    effects = []
    tool = Tool('record_order', 'Record', {}, lambda **kw: effects.append(kw) or {'recorded': True},
                needs_approval=True)
    agent = Agent(model='offline', tools=[tool], client=ScriptedClient(durable_chat), compact_at=None)
    with DurableSession(tmp_path / 'db') as session:
        session.submit('one', 'Record')
        with pytest.raises(Paused):
            session.resume(agent, approve=session.approve)
        session.resolve(session.pending_approvals[0]['id'], True, 'reviewer')
        session.resume(agent, approve=session.approve, hooks=[Freeze()])
        assert effects == []
        assert json.loads(session.get_items()[2]['content'])['error']['type'] == 'Refused'


def test_cancelling_while_waiting_retires_the_actionable_approval(tmp_path):
    import threading
    from agent.errors import Cancelled
    tool = Tool('record_order', 'Record', {}, lambda **kw: pytest.fail('cancelled'), needs_approval=True)
    agent = Agent(model='offline', tools=[tool], client=ScriptedClient(durable_chat), compact_at=None)
    with DurableSession(tmp_path / 'db') as session:
        session.submit('one', 'Record')
        with pytest.raises(Paused):
            session.resume(agent, approve=session.approve)
        id = session.pending_approvals[0]['id']
        cancel = threading.Event(); cancel.set()
        with pytest.raises(Cancelled):
            session.resume(agent, approve=session.approve, cancel=cancel)
        assert session.pending() is None and session.pending_approvals == []
        with pytest.raises(ValueError, match='no longer active'):
            session.resolve(id, True, 'late reviewer')


def test_a_schema_written_with_tuples_still_resumes(tmp_path):
    effects = []
    schema = {'type': 'object', 'properties': {'operation_id': {'type': 'string'}}, 'required': ('operation_id',)}
    tool = Tool('record_order', 'Record', schema, lambda **kw: effects.append(kw) or {'recorded': True},
                needs_approval=True)
    agent = Agent(model='offline', tools=[tool], client=ScriptedClient(durable_chat), compact_at=None)
    with DurableSession(tmp_path / 'db') as session:
        session.submit('one', 'Record')
        with pytest.raises(Paused):
            session.resume(agent, approve=session.approve)
        session.resolve(session.pending_approvals[0]['id'], True, 'reviewer')
        session.resume(agent, approve=session.approve)
        assert effects == [{'operation_id': 'order-41'}]
