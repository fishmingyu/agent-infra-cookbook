"""A parent and two child runs share one 800-token allowance, offline: child b is refused while child a's tokens
are held, and a stream that loses its connection stops every request until the host settles its cost.

Each request reserves about 20 tokens of input and its output cap. The token
counts are authored teaching fixtures; no provider billing or live model
quality is measured. Gate events hold child a's request in flight, so child b
is refused on every run.
"""

from pathlib import Path
from tempfile import TemporaryDirectory
import threading

from agent import Agent, ScriptedClient
from agent.errors import APIConnectionError, ConfigError
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.agents.subagents import Subagent, Subagents
from examples._offline import budget_chat, budget_stream


with TemporaryDirectory() as directory:
    ledger = TokenLedger(Path(directory) / 'tokens.db', 'one-job', 800)
    started, release = threading.Event(), threading.Event()

    def client(label, respond, stream=None):
        return ScriptedClient(respond, stream=stream, on_attempt=ledger.observer(label, estimate=lambda body: 20))

    parent = Agent(model='offline', client=client('parent', budget_chat(20, 'Ready.'), stream=budget_stream))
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

    # The parent's next request streams, and the connection drops after the stream reports 30 tokens.
    try:
        for event in parent.run_stream('Summarize the sources.', max_tokens=100):
            pass
    except APIConnectionError:
        print('stream usage:', ledger.attempts()[-1]['state'] + ',', ledger.attempts()[-1]['reported'], 'known')
    try:
        parent.run('Continue.', max_tokens=100)
    except ConfigError:
        print('unknown cost blocks otherwise affordable requests: True')
    row = ledger.attempts()[-1]
    ledger.resolve(row['id'], row['revision'], 40, actor='host', reason='authored provider accounting receipt')
    state = ledger.snapshot()
    print('after reconciliation:', state['spent'], 'spent;', state['available'], 'available')
    for row in ledger.attempts():
        print(f"ledger: {row['label']} reserved {row['reserved']}, {row['state']} at {row['reported']}")
