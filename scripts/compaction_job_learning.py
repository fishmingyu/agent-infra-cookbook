"""Record actual summary jobs, source receipts and paid-output ownership; browser controls select records."""

import argparse
from contextlib import closing
from hashlib import sha256
from importlib import import_module
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Event

from agent import SQLiteSession, ScriptedClient
from agent.errors import APIConnectionError, ConfigError
from agent.ext.budget import TokenLedger
from agent.ext.compaction_jobs import CompactionJobs
from examples._offline import response_record_chat

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / 'book/learn/compaction-jobs-fixture.json'
HISTORY = [{'role': 'user', 'content': 'Inspect the old experiment'},
           {'role': 'assistant', 'content': 'Measured evidence. ' * 200},
           {'role': 'user', 'content': 'Now explain the result'}]


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=True, allow_nan=False).encode()).hexdigest()


def snapshot(jobs, source, calls, *, title, note, budget=None, observation=None, job='one'):
    task, history = jobs.get(job), source.get_items()
    spec = task['state']['spec']
    receipt = source.compaction_receipt(jobs.journal_id, job)
    children = []
    for child in jobs.children.children():
        phase = json.loads(child['request'])[1]
        if json.loads(child['request'])[0] != job:
            continue
        children.append({'stage': phase, 'status': child['status'], 'input_attempts': child['input']['attempts'],
                         'steps': [{'state': step['state'], 'revision': step['revision'],
                                    'physical_attempts': len(step['attempts']),
                                    'known_response': jobs.models.known_response(step['id']) is not None}
                                   for step in jobs.models.steps(jobs.children, child['id'])]})
    return {'title': title, 'note': note, 'calls': list(calls),
            'job': {**{key: task[key] for key in ('phase', 'status', 'revision', 'attempts')},
                    'result': task['result']['status'] if task['result'] is not None else None,
                    'artifact': task['state']['artifact'] is not None,
                    'reports': (task['result'] or task['state']).get('reports', [])},
            'source': {'same_identity': source.compaction_identity() == spec['source'],
                       'extends_snapshot': history[:len(spec['snapshot'])] == spec['snapshot'],
                       'messages': len(history), 'roles': [item['role'] for item in history],
                       'markers': [{key: item[key] for key in ('summary', 'keep', 'added') if key in item}
                                   for item in history if item['role'] == 'compaction'],
                       'publication': None if receipt is None else receipt['status']},
            'frozen': {'messages': len(spec['snapshot']), 'source_digest': digest(spec['snapshot']),
                       'model': spec['model'], 'window': spec['window'], 'attempt_limit': spec['attempt_limit'],
                       'requests': {stage: {'digest': digest(body), 'roles': [m['role'] for m in body['messages']],
                                            'output_cap': body.get('max_tokens', body.get('max_completion_tokens'))}
                                    for stage, body in spec['bodies'].items()}},
            'children': children,
            'responses': [{'state': item['state'], 'complete': item['complete'],
                           'kind': item['payload_kind'], 'payload': item['payload'],
                           'request_digest': digest(item['request'])} for item in jobs.responses.attempts()],
            'scheduler': {'active_slots': sum(item['status'] == 'active' for item in jobs.scheduler.attempts()),
                          'local_live': sum(not item['done'] for item in jobs.scheduler.local())},
            'budget': None if budget is None else {key: budget[key] for key in ('spent', 'held', 'uncertain')},
            'observation': observation}


def finish_stage(jobs):
    admitted = jobs.poll()
    if len(admitted) != 1:
        raise RuntimeError('the teaching stage was not admitted exactly once')
    result = jobs.wait(10)
    if not all(item['done'] for item in result):
        raise RuntimeError('the teaching stage did not finish')
    return result[-1]['error']


def record():
    cases = []
    with TemporaryDirectory() as directory:
        root = Path(directory)
        path = root / 'composed'
        path.mkdir()
        frames = []
        notes = {
            'frozen': ('Both summary requests are frozen', 'No summary client or worker has been dispatched.'),
            'background': ('The prefix runs in a separate child',
                           'The source Session stays on its coordinating thread. Its summary input is frozen.'),
            'foreground': ('The foreground answer finishes first',
                           'The source has an answer and a fresh notice. Neither changes the worker snapshot.'),
            'fallback': ('A known prefix refusal selects the transcript',
                         'The prefix receipt remains evidence. The next durable phase uses its frozen transcript.'),
            'summary': ('The useful summary is ready for publication',
                        'The coordinator has not applied it. Workers cannot append to the source Session.'),
            'published': ('The source committed; the task checkpoint failed',
                          'One transaction saved the marker and receipt. The task still says running.'),
            'reopen': ('Reopening starts no work',
                       'The same source receipt and model evidence remain. The old local workers were joined.'),
            'recovered': ('Explicit recovery permits coordinator continuation',
                          'This changed the task claim, without a fourth physical request.'),
            'complete': ('Collect the existing source disposition',
                         'One marker retains the two later entries. Summary children own 14 fixture tokens; '
                         'the foreground Run owns 7. The shared ledger records 21.'),
        }
        def on_stage(name, jobs, source, budget, calls):
            title, note = notes[name]
            frames.append(snapshot(jobs, source, calls, title=title, note=note, budget=budget, job='summary-1'))
        import_module('examples.44_compaction_jobs').demo(path, on_stage=on_stage)
        cases.append({'key': 'composed', 'title': 'The source committed before task completion',
                      'question': 'After the old owner stops, should this job generate another summary?',
                      'answer': 'collect', 'explanation': 'Collect its atomic source receipt. The paid summary '
                      'and the published marker already have their own owners.', 'frames': frames})
        cases.append({'key': 'fallback', 'title': 'A complete prefix refusal is known',
                      'question': 'The prefix was refused. Which summary work may run next?',
                      'answer': 'fallback', 'explanation': 'Continue at the frozen transcript phase. '
                      'The known refusal does not require repeating the prefix.', 'frames': frames[3:5]})

        for key in ('known', 'unknown', 'cancel', 'target', 'superseded', 'stale', 'archive', 'guard', 'cap'):
            path = root / key
            path.mkdir()
            frames, calls = [], []
            entered, release, allowed = Event(), Event(), [True]
            ledger = TokenLedger(path / 'tokens.sqlite', 'lesson', 10000)
            def answer(**body):
                calls.append('transcript')
                if key == 'unknown':
                    raise APIConnectionError('the physical request lost its output')
                if key == 'cancel':
                    entered.set()
                    if not release.wait(10):
                        raise TimeoutError('the teaching request was not released')
                return response_record_chat(**body)
            def guard(event):
                if key == 'guard' and event['operation'] == 'request' and not allowed[0]:
                    return 'the current host policy denied this frozen request'
            def open_jobs():
                return CompactionJobs(path / 'jobs', lambda spec, stage: ScriptedClient(
                    answer, on_attempt=ledger.observer('summary', estimate=lambda body: 1)),
                    scope='lesson', target='offline fixture', policy_version='v1', workers=1,
                    max_attempts=1 if key == 'cap' else 3, guard=guard)
            with SQLiteSession(path / 'source.sqlite') as source:
                source.add_items(HISTORY)
                jobs = open_jobs()
                def capture(title, note, observation=None, current_source=None):
                    frames.append(snapshot(jobs, current_source or source, calls, title=title, note=note,
                                           budget=ledger.snapshot(), observation=observation))
                try:
                    jobs.prepare('one', source, model='fixture', window=4000)
                    if key == 'archive':
                        with closing(sqlite3.connect(jobs.children.path)) as db, closing(
                                sqlite3.connect(path / 'old-child.sqlite')) as backup:
                            db.backup(backup)
                        with sqlite3.connect(path / 'jobs' / 'jobs.sqlite') as db:
                            db.execute("CREATE TRIGGER fail BEFORE UPDATE OF phase ON phase_tasks "
                                       "WHEN NEW.phase='publish' BEGIN SELECT RAISE(ABORT,'task checkpoint lost'); END")
                    if key == 'known':
                        with sqlite3.connect(jobs.models.path) as db:
                            db.execute("CREATE TRIGGER fail BEFORE UPDATE OF state ON model_steps "
                                       "WHEN NEW.state='known' BEGIN SELECT RAISE(ABORT,'model checkpoint lost'); END")
                    if key == 'guard':
                        allowed[0] = False
                    if key == 'cancel':
                        jobs.poll()
                        if not entered.wait(10):
                            raise TimeoutError('the teaching request did not start')
                        capture('A summary request is in flight',
                                'Its worker still owns a slot and its output is unknown.')
                        task = jobs.get('one')
                        jobs.cancel('one', task['revision'], actor='host', reason='this question was cancelled')
                        capture('Cancellation commits before the signal',
                                'The task is cancelled. The still-live invocation retains its worker slot.')
                        release.set()
                        jobs.wait(10)
                        jobs.apply('one', source)
                        capture('Late raw output remains evidence',
                                'A complete captured response does not authorize publication '
                                'over cancelled task state.')
                    else:
                        error = finish_stage(jobs)
                        capture('Inspect the first summary boundary',
                                'Compare the task phase, captured output and actual source publication.', error)
                    if key in ('known', 'unknown', 'archive', 'guard'):
                        running = jobs.get('one')
                        jobs.close()
                        if key == 'known':
                            with sqlite3.connect(path / 'jobs' / 'models.sqlite') as db:
                                db.execute('DROP TRIGGER fail')
                        if key == 'archive':
                            with closing(sqlite3.connect(path / 'old-child.sqlite')) as old, closing(
                                    sqlite3.connect(path / 'jobs' / 'children.sqlite')) as db:
                                old.backup(db)
                        jobs = open_jobs()
                        capture('Reopen without dispatching',
                                'Opening the service neither recovers nor invokes a model.')
                        allowed[0] = True
                        try:
                            jobs.recover('one', running['revision'], actor='host',
                                         reason='old worker stopped and joined')
                        except (ValueError, ConfigError) as failure:
                            if key != 'archive':
                                raise
                            capture('The promised child input is missing',
                                    'The UUID still matches. Its old archive cannot erase the job store child binding.',
                                    {'type': type(failure).__name__, 'message': str(failure)})
                        else:
                            capture('Reconcile the actual owner records',
                                    'Known output or a provably unstarted request can continue; '
                                    'missing paid output stays held.')
                            if jobs.get('one')['status'] == 'ready':
                                finish_stage(jobs)
                                jobs.apply('one', source)
                                capture('Publish from reconciled evidence',
                                        'Check the physical dispatch count: '
                                        'collecting known raw output added no model call.')
                    elif key == 'target':
                        with SQLiteSession(path / 'other.sqlite') as other:
                            other.add_items(HISTORY)
                            try:
                                jobs.apply('one', other)
                            except ValueError as failure:
                                capture('The text matches, but the source does not',
                                        'A source storage identity is authority; '
                                        'matching conversation text is insufficient.',
                                        {'type': type(failure).__name__, 'message': str(failure)}, other)
                    elif key in ('superseded', 'stale'):
                        if key == 'superseded':
                            source.add_items([{'role': 'compaction', 'summary': 'A newer host summary.', 'keep': 1}])
                        else:
                            source.clear()
                            source.add_items([HISTORY[0], {'role': 'assistant', 'content': 'Changed evidence.'},
                                              HISTORY[2]])
                        jobs.apply('one', source)
                        capture('Record a permanent discarded disposition',
                                'A newer marker supersedes the summary; changed frozen history makes it stale.')
                        if key == 'superseded':
                            source.pop_item()
                        else:
                            source.clear()
                            source.add_items(HISTORY)
                        jobs.apply('one', source)
                        capture('Rewinding does not resurrect the discarded summary',
                                'Its immutable source receipt still owns the outcome, '
                                'even if the original history returns.')
                    elif key == 'cap':
                        with sqlite3.connect(path / 'jobs' / 'jobs.sqlite') as db:
                            db.execute("CREATE TRIGGER fail BEFORE UPDATE OF status ON phase_tasks "
                                       "WHEN NEW.status='completed' "
                                       "BEGIN SELECT RAISE(ABORT,'final checkpoint lost'); END")
                        try:
                            jobs.apply('one', source)
                        except sqlite3.IntegrityError:
                            pass
                        capture('The source committed at the last phase attempt',
                                'The result exists even though the job did not commit its completion.')
                        with sqlite3.connect(path / 'jobs' / 'jobs.sqlite') as db:
                            db.execute('DROP TRIGGER fail')
                        task = jobs.get('one')
                        jobs.recover('one', task['revision'], actor='host', reason='old owner stopped and joined')
                        capture('The attempt cap holds another invocation',
                                'Recovery leaves the task uncertain. A known source receipt still exists.')
                        jobs.apply('one', source)
                        capture('Collect without invoking a phase',
                                'The checked source disposition completes the task; '
                                'no attempt counter or model call advances.')
                finally:
                    release.set()
                    jobs.close()
            title, question, answer_key, explanation = {
                'known': ('Raw output survived a lost logical checkpoint', 'Must the paid summary be sent again?',
                          'collect', 'Recover the exact model/child ownership, '
                          'then consume the complete captured response.'),
                'unknown': ('The paid request lost its output', 'Does task replay consent authorize another paid call?',
                            'hold', 'Hold the model step and uncertain usage. A job retry is not a model retry grant.'),
                'cancel': ('Cancellation wins before publication', 'May a late complete response publish this summary?',
                           'hold', 'Keep the output as evidence. The cancelled task cannot publish a source marker.'),
                'target': ('Another Session contains identical text', 'May the summary be applied to that Session?',
                           'hold', 'The frozen source identity differs, even though its text and ancestry match.'),
                'superseded': ('A newer summary already owns the view', 'May rewinding later revive this old summary?',
                               'hold', 'The superseded source receipt remains the permanent disposition.'),
                'stale': ('The frozen source history changed',
                          'May restoring the original text revive this old summary?',
                          'hold', 'A stale receipt is permanent too. '
                          'Restoring matching text is not new job authority.'),
                'archive': ('An old child-only archive hides the paid input',
                            'Should the missing child be admitted as new?',
                            'hold', 'The job store promised a concrete child/input before dispatch. '
                            'Reconcile the archives.'),
                'guard': ('Current policy rejects a frozen request', 'May recovery bypass the current host guard?',
                          'hold', 'Refuse dispatch. The later example continues only '
                          'after the host reinstalls permission.'),
                'cap': ('The phase cap is reached after source publication',
                        'Can the known source outcome still complete?',
                        'collect', 'Collect the existing source receipt without '
                        'another phase invocation or paid request.'),
            }[key]
            cases.append({'key': key, 'title': title, 'question': question, 'answer': answer_key,
                          'explanation': explanation, 'frames': frames})
    # The receipt id is useful in the real journal; aliases keep authored browser records reproducible.
    for case in cases:
        for frame in case['frames']:
            for i, report in enumerate(frame['job']['reports'], 1):
                report['response_id'] = f'response-{i}'
    return {'version': 1, 'source': 'Actual offline public Python journals; '
            'response ids aliased; no browser execution.',
            'cases': cases}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    options = parser.parse_args()
    data = json.dumps(record(), indent=2, ensure_ascii=False) + '\n'
    if options.check:
        if FIXTURE.read_text() != data:
            raise SystemExit('compaction jobs fixture is stale')
    else:
        FIXTURE.write_text(data)
    print('compaction jobs fixture checked' if options.check else 'compaction jobs fixture written')


if __name__ == '__main__':
    main()
