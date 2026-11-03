"""Phase 13, offline: persist a pending decision, reopen, and approve the exact recorded call."""
import sqlite3
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
from agent import Agent, ScriptedClient, Tool
from agent.errors import Paused
from agent.ext.durable import DurableSession
from examples._offline import durable_chat


def worker(path, decision='wait'):
    def record_order(operation_id):
        with sqlite3.connect(str(path) + '.backend') as db:
            db.execute('CREATE TABLE IF NOT EXISTS orders (id TEXT PRIMARY KEY)')
            db.execute('INSERT OR IGNORE INTO orders VALUES (?)', (operation_id,))
        return {'recorded': True}
    tool = Tool('record_order', 'Record', {}, record_order, needs_approval=True)
    with DurableSession(path) as session:
        session.submit('job-41', 'Record order #41.')
        if decision != 'wait':
            session.resolve(session.pending_approvals[0]['id'], decision == 'approve', 'reviewer')
        agent = Agent(model='offline', tools=[tool], client=ScriptedClient(durable_chat), compact_at=None)
        try:
            result = session.resume(agent, approve=session.approve)
            print('answer:', result.content)
        except Paused:
            print('paused: pending decision; attempts=' + str(session.tasks[0]['attempts']))


if __name__ == '__main__':
    if len(sys.argv) > 1:
        worker(sys.argv[1], sys.argv[2])
    else:
        with TemporaryDirectory() as folder:
            path = Path(folder) / 'approval.sqlite'
            worker(path)
            worker(path, 'approve')
