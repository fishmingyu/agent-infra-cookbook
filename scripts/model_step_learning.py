"""Project public durable model/input records into a deterministic teaching fixture; no browser simulation."""

import argparse
from dataclasses import replace
from importlib import import_module
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory

from agent import Agent, Hook, ScriptedClient, Tool
from agent.errors import APIConnectionError
from agent.ext.budget import TokenLedger
from agent.ext.children import ChildDefinition, ChildJournal
from agent.ext.model_steps import ModelJournal
from agent.ext.responses import ResponseJournal
from examples._offline import model_step_chat, response_record_chat

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / 'book' / 'learn' / 'model-step-fixture.json'


def snapshot(children, responses, models, child, *, title, note, calls, effects=0, ledger=None, error=None):
    sources = responses.attempts()
    receipts = {row['id']: f'r{i}' for i, row in enumerate(sources, 1)}
    steps = models.steps(children, child)
    member = children.get(child)
    outcomes = children.outcomes(child)
    # The last model origin is a saved point, not a claim that it is today's whole conversation.
    return {'title': title, 'note': note, 'calls': calls, 'effects': effects,
            'child_state': member['status'], 'error': error,
            'history_point': [item['role'] for item in steps[-1]['history']] if steps else [],
            'outcome_history': [item['role'] for item in outcomes[-1]['messages']] if outcomes else None,
            'budget': {key: ledger[key] for key in ('spent', 'held', 'uncertain')} if ledger is not None else None,
            'steps': [{'id': f's{i}', 'input': json.loads(row['owner'])[2], 'purpose': row['purpose'],
                       'point': row['point'][:12], 'history': [m['role'] for m in row['history']],
                       'ordinal': row['ordinal'], 'state': row['state'], 'revision': row['revision'],
                       'retry_kind': row['retry_kind'], 'response': receipts.get(row['response_id']),
                       'request': row['request'], 'target': row['target'], 'policy': row['policy_version'],
                       'attempts': [{'id': f's{i}.a{j}', 'state': attempt['state'],
                                     'response': receipts.get(attempt['response_id'])}
                                    for j, attempt in enumerate(row['attempts'], 1)]}
                      for i, row in enumerate(steps, 1)],
            'responses': [{'id': receipts[row['id']], 'state': row['state'], 'complete': row['complete'],
                           'kind': row['payload_kind'], 'payload': row['payload']}
                          for row in sources]}


def record():
    cases = []
    with TemporaryDirectory() as directory:
        root = Path(directory)
        path = root / 'automatic'
        path.mkdir()
        frames = []
        notes = {
            'capture': ('Last model-step write failed',
                        'The tool batch survived. The final body is complete, but its logical step is still active.'),
            'recover': ('The stopped input is reconciled',
                        'The reserved physical identity selects the final response; no host-selected response id.'),
            'resume': ('Continue at the last history point',
                       'The answer is saved. Physical requests, tool effects and settled spend have not increased.'),
        }

        def stage(key, children, responses, models, child, budget, counters):
            title, note = notes[key]
            frames.append(snapshot(children, responses, models, child, title=title, note=note,
                                   calls=counters['requests'], effects=counters['effects'], ledger=budget))

        import_module('examples.41_model_steps').demo(path, on_stage=stage)
        cases.append({'key': 'automatic', 'title': 'Find the last answer automatically', 'answer': 'reuse',
                      'question': 'The tool batch is committed and the old invocation ended. What should resume reuse?',
                      'frames': frames})

        for key in ('unknown', 'changed', 'guard', 'accounting', 'admission', 'consent', 'inputs', 'effect', 'answer'):
            path = root / key
            path.mkdir()
            calls, effects, frames = [], [], []
            ledger = TokenLedger(path / 'tokens.sqlite', 'lesson', 1000)
            denied, fail_usage = key == 'admission', key == 'accounting'
            current_guard = False

            class Account:
                def __call__(self, body):
                    self.receipt = ledger.observer('lesson', estimate=lambda body: 1001 if denied else 1)(body)
                    return self

                def record(self, *args, **options):
                    if fail_usage:
                        raise RuntimeError('fixture accounting write failed')
                    return self.receipt.record(*args, **options)

                def observe(self, *args):
                    return self.receipt.observe(*args)

                def finish(self, **options):
                    return self.receipt.finish(**options)

            class CurrentPolicy(Hook):
                def before_request(self, request):
                    if key == 'inputs':
                        return replace(request, messages=[{'role': 'user', 'content': 'Same wire prompt'}])
                    if key == 'changed' and current_guard:
                        return replace(request, params={'temperature': 0.1})
                    return request

                def before_tool(self, name, arguments, request):
                    if current_guard:
                        return 'Denied by the current tool policy'

            def dispatch(messages, **options):
                calls.append('model')
                if key in ('unknown', 'consent') and len(calls) == 1:
                    raise APIConnectionError('fixture response lost after dispatch')
                return (model_step_chat(messages, **options) if key in ('guard', 'effect')
                        else response_record_chat())

            class Stop(BaseException):
                pass

            def measure():
                effects.append('measured')
                if key == 'effect' and len(effects) == 1:
                    raise Stop('fixture owner stopped before result capture')
                return {'samples': 42}

            client = ScriptedClient(dispatch, on_attempt=None if key == 'consent' else Account())
            agent = Agent(client=client, model='fixture', compact_at=None, hooks=[CurrentPolicy()],
                          tools=[Tool('measure', 'Measure samples', {}, measure)] if key in ('guard', 'effect') else [])
            children = ChildJournal(path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                                    replay_safe=True)], parent='lesson')
            responses = ResponseJournal(path / 'responses.sqlite', scope='lesson')
            models = ModelJournal(path / 'models.sqlite', responses, scope='lesson')
            child = children.admit('one', 'reader', 'Count the samples')['id']

            def activate(**options):
                return models.activate_child(children, child, target='offline fixture', policy_version='v1', **options)

            def capture(title, note, error=None):
                frames.append(snapshot(children, responses, models, child, title=title, note=note,
                                       calls=len(calls), effects=len(effects),
                                       ledger=None if key == 'consent' else ledger.snapshot(), error=error))

            def retry_child():
                children.retry(child, children.get(child)['input']['revision'], actor='host', reason='invocation ended')

            if key in ('changed', 'guard'):
                with sqlite3.connect(models.path) as db:
                    db.execute("CREATE TRIGGER stop BEFORE UPDATE OF state ON model_steps "
                               "WHEN NEW.state='known' BEGIN SELECT RAISE(ABORT, 'step write failed'); END")
            if key == 'answer':
                with sqlite3.connect(children.path) as db:
                    db.execute("CREATE TRIGGER stop BEFORE UPDATE OF status ON child_inputs "
                               "WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT, 'outcome write failed'); END")
            try:
                result = activate(replay_safe_models=key == 'consent')
            except (sqlite3.Error, Stop) as error:
                result = {'status': 'stopped', 'error': type(error).__name__}
            capture('The first invocation ended', 'Inspect the model point, physical receipt and independent journals.',
                    result.get('error'))

            if key in ('changed', 'guard', 'effect', 'answer'):
                if key in ('changed', 'guard'):
                    with sqlite3.connect(models.path) as db:
                        db.execute('DROP TRIGGER stop')
                if key == 'answer':
                    with sqlite3.connect(children.path) as db:
                        db.execute('DROP TRIGGER stop')
                models.recover_child(children, child, children.get(child)['input']['revision'],
                                     actor='host', reason='old invocation ended')
                capture('Explicit stopped-owner recovery',
                        'Reconcile known output and the actual child input before attempting another activation.')
                current_guard = key in ('changed', 'guard')
                if key != 'answer':
                    result = activate()
                    capture('Current runtime decides',
                            {'changed': 'The changed request is refused without another dispatch.',
                             'guard': 'Known proposal, current denial: the handler does not run.',
                             'effect': ('An unsafe tool effect has no result: '
                                        'Interrupted feedback replaces repetition.')}[key],
                            result.get('error'))
            elif key in ('unknown', 'consent'):
                [step] = models.steps(children, child)
                models.recover(step['id'], step['revision'], actor='host', reason='invocation ended',
                               replay_safe_models=key == 'consent')
                capture('Inspect the model recovery decision',
                        'A missing body stays held, or awaits both original and current '
                        'automatic model replay consent.')
                retry_child()
                result = activate(replay_safe_models=False)
                capture('No unsupported repetition',
                        'A child retry grant cannot override a held model step or revoked current model consent.',
                        result.get('error'))
            elif key in ('accounting', 'admission'):
                denied, fail_usage = False, False
                retry_child()
                result = activate()
                capture('Continue with current admission',
                        'A known answer needs no new dispatch; its old token reservation remains independent.'
                        if key == 'accounting' else ('The denied physical admission had no I/O permission; '
                                                   'a new admission runs once.'),
                        result.get('error'))
            else:
                children.send(child, 'two', 'A different accepted input')
                activate()
                capture('Identical wire body, different accepted input',
                        'The input namespace and full history keep two logical steps distinct; '
                        'neither steals the other’s answer.')

            title, answer, question = {
                'unknown': ('The model body is missing', 'hold',
                            'Can a child retry grant fill in an unknown model response?'),
                'changed': ('The effective request changed', 'refuse',
                            'May the old body replace today’s changed request?'),
                'guard': ('Today’s tool policy denies the proposal', 'refuse',
                          'Does a known model proposal grant tool authority?'),
                'accounting': ('Known answer, unsettled allowance', 'reuse',
                               'Can known output be reused without settling its old reservation?'),
                'admission': ('Denied before I/O permission', 'dispatch',
                              'Once current admission allows it, may an unstarted request run?'),
                'consent': ('Current model retry consent revoked', 'hold',
                            'Is the original replay-safe declaration enough to repeat a lost call?'),
                'inputs': ('Two inputs send the same prompt', 'dispatch',
                           'Should the second accepted input dispatch its own model step?'),
                'effect': ('The tool effect happened, result missing', 'hold',
                           'Should recovery blindly repeat this originally unsafe tool effect?'),
                'answer': ('Answer committed, activation write failed', 'reuse',
                           'Can recovery collect a saved answer with unknown old Run metrics?'),
            }[key]
            cases.append({'key': key, 'title': title, 'answer': answer, 'question': question, 'frames': frames})
    return {'version': 1, 'source': 'public offline Python journals; authored replies and failure points',
            'cases': cases}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    data = json.dumps(record(), indent=2, ensure_ascii=False) + '\n'
    if args.check:
        if FIXTURE.read_text() != data:
            raise SystemExit('model-step fixture is stale')
    else:
        FIXTURE.write_text(data)
    print('model-step fixture checked' if args.check else 'model-step fixture written')


if __name__ == '__main__':
    main()
