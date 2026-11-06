"""Record public offline response-capture boundaries; project identities and omit variable local timing."""

import argparse
from importlib import import_module
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory

from agent import Agent, Hook, JSONSession, ScriptedClient, Tool
from agent.errors import status_error
from agent.ext.budget import TokenLedger
from agent.ext.responses import ResponseJournal
from examples._offline import response_record_chat

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / 'book' / 'learn' / 'response-fixture.json'


def stream_lines():
    return [
        'data: ' + json.dumps({'choices': [{'index': 0, 'delta': {'content': '42 samples'}, 'finish_reason': 'stop'}]}),
        '',
        'data: ' + json.dumps({'choices': [], 'usage': {'total_tokens': 7}}),
        '',
        'data: [DONE]',
        '',
    ]


def snapshot(journal, *, title, note, calls, history=(), budget=None, effects=0, error=None):
    attempts = []
    for index, row in enumerate(journal.attempts(), 1):
        attempts.append(
            {
                'id': f'a{index}',
                'state': row['state'],
                'revision': row['revision'],
                'request': row['request'],
                'request_digest': row['request_digest'][:12],
                'payload_kind': row['payload_kind'],
                'payload': row['payload'],
                'chunks': [{'sequence': c['sequence'], 'text': c['text']} for c in row['chunks']],
                'bytes': row['bytes'],
                'complete': row['complete'],
                'overflow': bool(row['overflow']),
                'outcome': row['outcome'],
                'error_type': row['error_type'],
            }
        )
    return {
        'title': title,
        'note': note,
        'calls': calls,
        'effects': effects,
        'history': [item['role'] for item in history],
        'attempts': attempts,
        'budget': {key: budget[key] for key in ('spent', 'held', 'uncertain')} if budget is not None else None,
        'error': error,
    }


def record():
    cases = []
    with TemporaryDirectory() as directory:
        root = Path(directory)
        path = root / 'history'
        path.mkdir()
        frames = []

        def stage(key, journal, history, calls, budget):
            frames.append(
                snapshot(
                    journal,
                    title='History save failed' if key == 'capture' else 'Resume from saved output',
                    note='The body is complete. The user entry survived; the assistant entry did not.'
                    if key == 'capture'
                    else 'Exact-request replay lets Agent.resume save the answer without another dispatch.',
                    calls=calls,
                    history=history,
                    budget=budget,
                )
            )

        import_module('examples.40_response_records').demo(path, on_stage=stage)
        cases.append(
            {
                'key': 'history',
                'title': 'Answer known, history missing',
                'answer': 'reuse',
                'question': 'The original invocation has ended. What can the host reuse?',
                'frames': frames,
            }
        )

        for key in ('partial', 'done', 'accounting', 'changed', 'overflow', 'http_error', 'guard', 'admission'):
            path = root / key
            path.mkdir()
            journal = ResponseJournal(
                path / 'responses.sqlite', scope='lesson', max_response_bytes=20 if key == 'overflow' else 4_000_000
            )
            ledger = TokenLedger(path / 'tokens.sqlite', 'lesson', 1000)
            calls, effects, frames = [], [], []
            budget_observer = ledger.observer('lesson', estimate=lambda body: 1)

            class Account:
                def __call__(self, body):
                    if key == 'admission':
                        raise RuntimeError('admission refused')
                    self.receipt = budget_observer(body)
                    return self

                def record(self, *args, **kwargs):
                    if key == 'accounting':
                        raise RuntimeError('accounting write failed')
                    self.receipt.record(*args, **kwargs)

                def observe(self, *args):
                    self.receipt.observe(*args)

                def finish(self, **kwargs):
                    self.receipt.finish(**kwargs)

            def capture(title, note, history=(), error=None):
                frames.append(
                    snapshot(
                        journal,
                        title=title,
                        note=note,
                        calls=len(calls),
                        history=history,
                        budget=None if key == 'guard' else ledger.snapshot(),
                        effects=len(effects),
                        error=error,
                    )
                )

            def dispatch(**kwargs):
                calls.append('model')
                if key == 'http_error':
                    raise status_error(503, '{"error":{"message":"busy"}}')
                return response_record_chat(**kwargs)

            client = ScriptedClient(
                dispatch,
                stream=lambda **kwargs: calls.append('model') or iter(stream_lines()),
                on_attempt=journal.observer(
                    'lesson', target='offline fixture', policy_version='lesson-v1', admit=Account()
                ),
            )
            if key in ('partial', 'done'):
                iterator = client.chat_stream([], 'offline-response')
                for line in iterator:
                    if key == 'partial' and line == '' or key == 'done' and line == 'data: [DONE]':
                        break
                capture('Owner still active', 'Stored lines alone do not authorize concurrent recovery.')
                if key == 'done':
                    with sqlite3.connect(journal.path) as db:
                        db.execute(
                            "CREATE TRIGGER fail_close BEFORE UPDATE OF state ON response_attempts "
                            "WHEN NEW.state = 'closed' BEGIN SELECT RAISE(ABORT, 'close failed'); END"
                        )
                try:
                    iterator.close()
                except sqlite3.IntegrityError:
                    pass
                capture(
                    'Invocation stopped',
                    'A missing terminator stays incomplete.'
                    if key == 'partial'
                    else 'The terminator survived, but the terminal receipt write failed.',
                )
                [row] = journal.attempts()
                if key == 'done':
                    journal.recover(row['id'], row['revision'], actor='host', reason='iterator closed')
                    capture(
                        'Explicit stopped-owner recovery', 'The exact revision is fenced; token spend remains separate.'
                    )
                try:
                    list(journal.replay_client([row['id']]).chat_stream([], 'offline-response'))
                except ValueError as error:
                    capture(
                        'Replay held',
                        'Partial lines remain inspectable; no new model request is dispatched.',
                        error=str(error),
                    )
                else:
                    capture(
                        'Known stream replayed', 'Replay preserves all captured lines and does not settle held usage.'
                    )
                cases.append(
                    {
                        'key': key,
                        'title': 'Cut before DONE' if key == 'partial' else 'DONE saved, close failed',
                        'question': 'After stopping the old owner and reconciling its receipt, which action is valid?',
                        'answer': 'hold' if key == 'partial' else 'reuse',
                        'frames': frames,
                    }
                )
                continue
            if key == 'guard':
                tool = Tool('save', 'Save a fixture', {}, lambda: effects.append('saved') or 'saved')

                def tools_reply(messages, **kwargs):
                    calls.append('model')
                    if messages[-1]['role'] == 'tool':
                        return response_record_chat()
                    return json.dumps(
                        {
                            'choices': [
                                {
                                    'message': {
                                        'role': 'assistant',
                                        'content': None,
                                        'tool_calls': [
                                            {
                                                'id': 'save-1',
                                                'type': 'function',
                                                'function': {'name': 'save', 'arguments': '{}'},
                                            }
                                        ],
                                    },
                                    'finish_reason': 'tool_calls',
                                }
                            ]
                        }
                    )

                agent = Agent(
                    client=ScriptedClient(
                        tools_reply,
                        on_attempt=journal.observer('lesson', target='offline fixture', policy_version='lesson-v1'),
                    ),
                    tools=[tool],
                    model='offline-response',
                    compact_at=None,
                )
                session = JSONSession()
                agent.run('Save the fixture', session=session)
                capture(
                    'Original allowed call',
                    'The original run saved one fixture and both complete model responses.',
                    session.get_items(),
                )

                class Deny(Hook):
                    def before_tool(self, name, arguments, request):
                        return 'Current policy refuses this write'

                restored = JSONSession()
                replay = Agent(
                    client=journal.replay_client([row['id'] for row in journal.attempts()]),
                    tools=[tool],
                    hooks=[Deny()],
                    model='offline-response',
                    compact_at=None,
                )
                try:
                    replay.run('Save the fixture', session=restored)
                except ValueError as error:
                    capture(
                        'Current guard refuses the call',
                        'The handler did not run again. Changed tool feedback also blocks '
                        'the next historical response.',
                        restored.get_items(),
                        str(error),
                    )
                cases.append(
                    {
                        'key': key,
                        'title': 'Replay meets current tool policy',
                        'answer': 'refuse',
                        'question': 'Does a recorded tool call authorize the same effect under a new policy?',
                        'frames': frames,
                    }
                )
                continue
            try:
                client.chat([], 'offline-response')
            except Exception as error:
                capture(
                    'Observed failure',
                    'Captured response, receipt closure and budget settlement are separate facts.',
                    error=type(error).__name__,
                )
            else:
                capture('Response captured', 'The original body remains associated with its exact request.')
            [row] = journal.attempts()
            if key not in ('overflow', 'admission'):
                try:
                    journal.replay_client([row['id']]).chat(
                        [{'role': 'user', 'content': 'Changed task'}] if key == 'changed' else [], 'offline-response'
                    )
                except Exception as error:
                    capture(
                        'Replay preserves the boundary',
                        'A changed request is rejected; a recorded HTTP error remains that error.',
                        error=type(error).__name__,
                    )
                else:
                    capture('Known body reused', 'No transport or accounting callback runs during offline replay.')
            titles = {
                'accounting': 'Known answer, unsettled allowance',
                'changed': 'The request changed',
                'overflow': 'Capture storage limit',
                'http_error': 'A known HTTP error',
                'admission': 'Admission denied',
            }
            questions = {
                'accounting': 'Can the host read the answer without treating the allowance as settled?',
                'changed': 'May a different prompt reuse this historical response?',
                'overflow': 'May an overflowed capture be treated as a complete answer?',
                'http_error': 'Can offline replay preserve this error without sending another request?',
                'admission': 'Does denied admission establish a reusable model response?',
            }
            cases.append(
                {
                    'key': key,
                    'title': titles[key],
                    'question': questions[key],
                    'frames': frames,
                    'answer': 'reuse'
                    if key in ('accounting', 'http_error')
                    else 'refuse'
                    if key == 'changed'
                    else 'hold',
                }
            )
    return {
        'version': 1,
        'scope': 'Public offline APIs; authored replies; identities projected; local timing omitted.',
        'cases': cases,
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    text = json.dumps(record(), indent=2, ensure_ascii=False) + '\n'
    if args.check:
        if FIXTURE.read_text() != text:
            raise SystemExit('response fixture differs from public runtime record')
    else:
        FIXTURE.write_text(text)
    print('Response fixture matches public offline runtime.' if args.check else 'Wrote response fixture.')


if __name__ == '__main__':
    main()
