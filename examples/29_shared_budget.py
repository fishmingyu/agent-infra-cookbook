"""Shared model allowance, offline: parent and real child loops reserve one persistent scope.

The token counts are authored teaching fixtures. No provider billing or live
model quality is measured. Gate events make the concurrent admission reproducible.
"""

from pathlib import Path
from tempfile import TemporaryDirectory
import threading

from agent import Agent, ScriptedClient, iter_sse_data
from agent.errors import APIConnectionError, ConfigError
from agent.ext.budget import TokenLedger
from agent.ext.subagents import Subagent, Subagents
from examples._offline import budget_chat, budget_stream


with TemporaryDirectory() as directory:
    ledger = TokenLedger(Path(directory) / 'tokens.db', 'one-job', 800)
    started, release = threading.Event(), threading.Event()

    def client(label, respond):
        return ScriptedClient(respond, on_attempt=ledger.observer(label, estimate=lambda body: 0))

    parent = Agent(model='offline', client=client('parent', budget_chat(20, 'Ready.')))
    parent.run('Prepare the task.', max_tokens=100)
    a = Agent(model='offline', client=client('child a', budget_chat(80, 'Source A.', gate=(started, release))))
    b = Agent(model='offline', client=client('child b', budget_chat(220, 'Source B.')))
    team = Subagents([Subagent('a', 'Read source A', a), Subagent('b', 'Read source B', b)], max_tokens=500)
    team.spawn('a', 'Read source A.')
    if not started.wait(5):
        raise RuntimeError('child a did not reach its model request')
    try:
        team.spawn('b', 'Read source B.')
        failed = team.wait('agent-2', timeout=5)
        print('child b blocked before dispatch:', failed['status'] == 'failed'
              and failed.get('error', '').startswith('TokenBudgetExceeded'))
    finally:
        release.set()
        team.wait('agent-1', timeout=5)
    print('after child a:', ledger.snapshot()['spent'], 'spent;', ledger.snapshot()['held'], 'held')
    team.spawn('b', 'Read source B.')
    print('new child b attempt:', team.wait('agent-3', timeout=5)['status'])

    interrupted = ScriptedClient(budget_stream, on_attempt=ledger.observer('stream', estimate=lambda body: 0))
    try:
        list(iter_sse_data(interrupted.chat_stream([], 'offline', max_tokens=100)))
    except APIConnectionError:
        print('stream usage:', ledger.attempts()[-1]['state'])
    try:
        parent.run('Continue.', max_tokens=100)
    except ConfigError:
        print('unknown cost blocks otherwise affordable requests: True')
    row = ledger.attempts()[-1]
    ledger.resolve(row['id'], row['revision'], 40, actor='host', reason='authored provider accounting receipt')
    state = ledger.snapshot()
    print('after reconciliation:', state['spent'], 'spent;', state['available'], 'available')
