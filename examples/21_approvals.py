"""Phase 13, offline: persist a pending decision, reopen, and approve the exact recorded call.

One response asks to record orders #41 and #99, and record_order needs a person's approval. The first worker pauses
at order 41 with its decision pending and spends no attempt. A second worker opens the journal again, as a second
process would, and resumes the same run: the decision is still pending, so it pauses again, asks nobody and spends no
attempt. Kim approves order 41, that worker resumes the run once more, and order 41 is recorded. Order 99 is another call, so the approval of order 41 does not reach it: the
run pauses again with order 99 waiting for a decision of its own. Given a database path and wait, approve or reject,
it runs one worker, which resumes, and after a pause records that decision and resumes again.
"""
import json
import sqlite3
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from agent import Agent, ScriptedClient, Tool
from agent.errors import Paused
from agent.ext.long_running.durable import DurableSession

ORDERS = ['order-41', 'order-99']
DECIDED = {'approve': 'approved', 'reject': 'rejected'}


def two_orders(messages, **kwargs):
    """Both orders in one response; once the batch has its results, the answer."""
    if not any(message['role'] == 'tool' for message in messages):
        calls = [{'id': f'call_{n}', 'type': 'function', 'function': {
            'name': 'record_order', 'arguments': json.dumps({'operation_id': name})}}
            for n, name in enumerate(ORDERS, 1)]
        message = {'role': 'assistant', 'content': None, 'tool_calls': calls}
    else:
        message = {'role': 'assistant', 'content': 'Recorded orders #41 and #99.'}
    return json.dumps({'model': 'offline', 'choices': [{'message': message,
        'finish_reason': 'tool_calls' if message.get('tool_calls') else 'stop'}]})


def order(call: dict) -> str:
    """The order a recorded call is for."""
    return json.loads(call['function']['arguments'])['operation_id']


def resume(session, agent) -> bool:
    """Resume the run: print its answer and return True, or, when it pauses for a decision, say what waits."""
    try:
        result = session.resume(agent, approve=session.approve)
    except Paused:
        waiting = ', '.join(order(request['call']) for request in session.pending_approvals)
        attempts = ', '.join(f"{ORDERS[n]} {task['attempts']}" for n, task in enumerate(session.tasks))
        print(f'paused: {waiting} waits for a decision; attempts: {attempts}')
        return False
    print('answer:', result.content)
    return True


def worker(path, decision='wait'):
    backend = Path(str(path) + '.backend')

    def record_order(operation_id):
        with sqlite3.connect(backend) as db:
            db.execute('CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY)')
            db.execute('INSERT OR IGNORE INTO orders VALUES (?)', (operation_id,))
        return {'recorded': True}
    tool = Tool('record_order', 'Record', {}, record_order, needs_approval=True)
    with DurableSession(path) as session:
        session.submit('job-41', 'Record orders #41 and #99.')
        agent = Agent(model='offline', tools=[tool], client=ScriptedClient(two_orders), compact_at=None)
        # Kim's decision arrives while the run is paused, and the same process resumes it again.
        if not resume(session, agent) and decision != 'wait':
            request = session.pending_approvals[0]
            session.resolve(request['id'], decision == 'approve', 'kim')
            print(f"{DECIDED[decision]}: {order(request['call'])}, by kim")
            resume(session, agent)
    if backend.exists():
        with sqlite3.connect(backend) as db:
            print('orders recorded:', ', '.join(row[0] for row in db.execute('SELECT id FROM orders ORDER BY id')))
    else:
        print('orders recorded: none')


if __name__ == '__main__':
    if len(sys.argv) > 1:
        worker(sys.argv[1], sys.argv[2])
    else:
        with TemporaryDirectory() as folder:
            path = Path(folder) / 'approval.sqlite'
            worker(path)
            worker(path, 'approve')
