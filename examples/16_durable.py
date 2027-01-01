"""Phase 8, offline: kill a worker after its external effect, then reopen and recover its tool task."""

import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient, Tool
from agent.ext.long_running.durable import DurableSession
from examples._offline import durable_chat


def worker(database, ledger, crash, policy):
    def stop(point):
        if crash == point:
            os._exit(17)  # a real process exit: no exception handler, finally block or graceful close

    class WorkerSession(DurableSession):
        def begin(self, message, tools):
            super().begin(message, tools)
            stop('intent')

        def claim(self, call):
            result = super().claim(call)
            stop('attempt')
            return result

        def record(self, call, message):
            super().record(call, message)
            stop('result')

        def add_items(self, items):
            super().add_items(items)
            stop('batch' if items[0].get('tool_calls') else 'answer')

    def record_order(operation_id):
        # The toy backend deduplicates and commits the effect in its own transaction.
        with sqlite3.connect(ledger) as backend:
            backend.execute('CREATE TABLE IF NOT EXISTS effects (operation_id TEXT PRIMARY KEY)')
            backend.execute('INSERT OR IGNORE INTO effects VALUES (?)', (operation_id,))
        stop('effect')
        return {'operation_id': operation_id, 'recorded': True}

    tool = Tool('record_order', 'Record an order using a stable backend idempotency key', {
        'type': 'object', 'properties': {'operation_id': {'type': 'string'}}, 'required': ['operation_id'],
    }, record_order)
    with WorkerSession(database, replay_safe=['record_order'] if policy == 'safe' else []) as session:
        admitted = session.submit('job-41', 'Record order #41.')
        if admitted['status'] == 'pending':
            agent = Agent(model='offline', tools=[tool], client=ScriptedClient(durable_chat), compact_at=None)
            session.resume(agent)
        result = session.submit('job-41', 'Record order #41.')
        result['attempts'] = session.tasks[0]['attempts']
        result['inputs'] = sum(m['role'] == 'user' for m in session.get_items())
    print(json.dumps(result))


def main():
    with TemporaryDirectory() as folder:
        reports = []
        for policy in ['unsafe', 'safe']:
            database, ledger = [str(Path(folder) / (policy + suffix)) for suffix in ['.sqlite', '-backend.sqlite']]
            command = [sys.executable, '-m', 'examples.16_durable', '--worker', database, ledger]
            first = subprocess.run([*command, 'effect', policy], capture_output=True, text=True, timeout=15)
            if first.returncode != 17:
                raise RuntimeError(first.stderr or 'worker did not stop at the requested crash point')
            resumed = subprocess.run([*command, 'none', policy], capture_output=True, text=True, timeout=15, check=True)
            result = json.loads(resumed.stdout)
            with sqlite3.connect(ledger) as backend:
                effects = backend.execute('SELECT COUNT(*) FROM effects').fetchone()[0]
            print(f"{policy} recovery: {result['answer']} effects={effects}; attempts={result['attempts']}")
            reports.append(result)
        print(f"duplicate submission: inputs={reports[-1]['inputs']}; no new execution")


if __name__ == '__main__':
    if len(sys.argv) > 1 and sys.argv[1] == '--worker':
        worker(*sys.argv[2:])
    else:
        main()
