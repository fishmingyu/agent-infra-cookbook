"""Generate canonical input-delivery snapshots from public Python APIs and authored replies."""

import argparse
from copy import deepcopy
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
import threading

from agent import Agent, ScriptedClient, Tool
from agent.errors import Cancelled
from agent.ext.durable import DurableSession
from agent.ext.inputs import InputJournal
from examples._offline import interactive_chat

DESTINATION = Path(__file__).resolve().parents[1] / 'book/learn/input-fixture.json'
CASES = [
    ('normal', 'Steer during two tool calls', 'Both tools finish before steering. The follow-up waits for an answer.',
     'follow_up', 'The steering input follows the complete tool batch; the follow-up follows the valid answer.'),
    ('budget', 'Only two requests remain', 'One tool request and one steered answer exhaust this activation.',
     'queued', 'The follow-up stays queued. Selecting it requires another explicit activation and budget.'),
    ('cancel_queued', 'Cancel the waiting follow-up', 'The host closes the follow-up before it is selected.',
     'cancelled', 'Only queued input can be cancelled; the current input and steering retain their receipts.'),
    ('cancel_run', 'Cancel after the first tool', 'The active run stops cooperatively while both later inputs are queued.',
     'queued', 'The remaining tool gets cancellation feedback. Queued inputs survive for explicit later work.'),
    ('reopen', 'Pause after history save', 'The initial input is saved, while its queue acknowledgment is still pending.',
     'follow_up', 'Reopen preserves the same input receipt. The first request runs before another input is selected.'),
    ('save_failure', 'Selection commits; history save fails', 'A real SQLite trigger rejects the initial history insert.',
     'follow_up', 'The selection is retained. Restoring storage reuses it against its exact unchanged prefix.'),
]


def scenario(key, title, intro, outcome, feedback):
    with TemporaryDirectory() as directory:
        queue = InputJournal(Path(directory) / 'inputs.sqlite', scope='learning')
        frames, requests, effects = [], [], []
        stop = threading.Event()

        def snapshot(action, explanation):
            history = queue.history()
            for item in history:
                if item['role'] == 'input':
                    item['journal_id'] = 'learning-journal'
            entries = [{field: item[field] for field in
                        ('id', 'request', 'mode', 'prompt', 'state', 'before_count')}
                       for item in queue.entries()]
            with DurableSession(queue.conversation_path) as session:
                pending = session.pending()
            frames.append(deepcopy({'case_title': title, 'action': action, 'explanation': explanation, 'inputs': entries,
                                   'history': history, 'requests': requests, 'effects': effects,
                                   'active_epoch': queue.activation()['active'],
                                   'pending_tools': [c['function']['name'] for c in pending['message']['tool_calls']]
                                   if pending else []}))

        queue.enqueue('root', 'Read both sources')
        snapshot('Admission commits', 'The accepted input is queued. No request or tool has started.')
        answer = interactive_chat(requests)

        def respond(messages, **options):
            body = answer(messages, **options)
            snapshot('Model request starts', 'This is an observed scripted invocation, not a live provider call.')
            return body

        def read_a():
            effects.append('A')
            queue.enqueue('steer', 'Keep the answer brief', mode='steering')
            queue.enqueue('follow', 'Summarize the answer')
            if key == 'cancel_queued':
                queue.cancel('follow', actor='user', reason='summary no longer needed')
            if key == 'cancel_run':
                stop.set()
            snapshot('Input arrives during a tool', 'The running batch stays intact. Admission does not inject input yet.')
            return 'A'

        def read_b():
            effects.append('B')
            snapshot('Second tool runs', 'Both tools belong to one assistant batch. No user input splits it.')
            return 'B'

        agent = Agent(model='offline', compact_at=None, client=ScriptedClient(respond), tools=[
            Tool('read_a', 'Read source A', {}, read_a), Tool('read_b', 'Read source B', {}, read_b)])
        if key == 'reopen':
            stream = queue.stream(agent)
            next(stream)
            snapshot('History saved; acknowledgment pending',
                     'The input is selected in the queue and already present exactly once in durable history.')
            stream.close()
            queue = InputJournal(queue.path, scope='learning')
            snapshot('Reopen after a clean pause', 'Opening dispatches nothing. The saved receipt remains authoritative.')
        elif key == 'save_failure':
            with sqlite3.connect(queue.conversation_path) as db:
                db.execute("CREATE TRIGGER fail_input BEFORE INSERT ON durable_messages "
                           "WHEN json_extract(NEW.message, '$.role') = 'input' "
                           "BEGIN SELECT RAISE(ABORT, 'fixture storage failure'); END")
            try:
                queue.run(agent)
            except sqlite3.IntegrityError:
                snapshot('History save rejected', 'Selection committed, but history is empty. No model was requested.')
            with sqlite3.connect(queue.conversation_path) as db:
                db.execute('DROP TRIGGER fail_input')
            queue = InputJournal(queue.path, scope='learning')
            snapshot('Storage restored', 'An explicit activation may reuse the original unpublished selection.')
        try:
            result = queue.run(agent, max_turns=2 if key == 'budget' else 10, cancel=stop)
        except Cancelled:
            snapshot('Run cancelled', 'A complete batch records finished A and cancellation feedback for B. Later inputs stay queued.')
        else:
            snapshot('Activation ends', 'Final answer: ' + result.content + '. The queue retains exact delivery receipts.')
        return {'key': key, 'title': title, 'intro': intro, 'outcome': outcome,
                'feedback': feedback, 'frames': frames}


def build_fixture():
    return {'version': 1, 'scope': 'Public offline runtime; authored model replies; real SQLite history and fixture tools.',
            'cases': [scenario(*case) for case in CASES]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    data = build_fixture()
    text = json.dumps(data, ensure_ascii=False, indent=2) + '\n'
    if args.check:
        if DESTINATION.read_text() != text:
            raise SystemExit('Input fixture is stale; regenerate it.')
    else:
        DESTINATION.write_text(text)
    print(f"Input replay: {len(data['cases'])} conditions, {sum(len(c['frames']) for c in data['cases'])} runtime snapshots")


if __name__ == '__main__':
    main()
