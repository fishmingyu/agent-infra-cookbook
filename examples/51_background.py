"""Background runs, offline: start a run, read on from the last event seen, and cancel a run while a tool works."""
from pathlib import Path
import tempfile
import threading

from agent import Agent, ScriptedClient, Tool
from agent.ext.runs import BackgroundRuns
from examples._offline import as_stream, sequence_chat

logs = Tool('read_logs', 'Read the service logs', {'type': 'object', 'properties': {}}, lambda: '2,000 lines')
count = Tool('count_errors', 'Count the errors in the logs', {'type': 'object', 'properties': {}}, lambda: '14 errors')
# A tool that works until it is let go, so the run can be asked to stop while it works.
working, let_go = threading.Event(), threading.Event()
summary = Tool('write_summary', 'Write a summary', {'type': 'object', 'properties': {}},
               lambda: working.set() or let_go.wait(5) and 'summary written')

# A run reads its model as a stream; these replies come whole, in one piece each.
def scripted(steps):
    replies = sequence_chat(steps)
    return ScriptedClient(replies, stream=as_stream(replies))

def kinds(events):
    return ', '.join(f"{event['type']} {event.get('tool') or event.get('state') or ''}".strip() for event in events)

with tempfile.TemporaryDirectory() as folder:
    agent = Agent(model='offline', tools=[logs, count], compact_at=None,
                  client=scripted([[('read_logs', {})], [('count_errors', {})], 'Found 14 errors.']))
    runs = BackgroundRuns(agent, Path(folder) / 'runs.db')
    run = runs.start('Check the logs.')
    print('state:', runs.wait(run))
    print('events:', kinds(runs.events(run)))
    # A reader that saw two events comes back for the rest, from a store of its own on the same file.
    print('after 2:', kinds(BackgroundRuns(agent, Path(folder) / 'runs.db').events(run, after=2)))

    slow = Agent(model='offline', tools=[summary], compact_at=None,
                 client=scripted([[('write_summary', {})], 'Never asked for.']))
    runs = BackgroundRuns(slow, Path(folder) / 'runs.db')
    run = runs.start('Summarize the logs.')
    working.wait(5)
    print('cancel asked:', runs.cancel(run), runs.state(run))
    let_go.set()
    print('state:', runs.wait(run))
    print('events:', kinds(runs.events(run)))
