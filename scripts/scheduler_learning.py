"""Record actual phase reservations, task claims and wakeups; browser controls select evidence only."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from importlib import import_module
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Event, current_thread, main_thread
from unittest.mock import patch

from agent.ext.scheduler import PhaseScheduler
from agent.ext.tasks import Complete, Continue, DurableTasks, Workflow

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / 'book/learn/scheduler-fixture.json'


def snapshot(tasks, scheduler, *, title, note, now=100, requests=0, budget=None, observations=None):
    slots = scheduler.attempts()
    aliases = {row['id']: f'w{i}' for i, row in enumerate(slots, 1)}
    def point(value):
        return None if value is None else {**value, 'invocation': aliases.get(value['invocation'],
                                                                           'external' if value['invocation'] else None)}
    wake = scheduler.wake()
    return {'title': title, 'note': note, 'clock': now, 'requests': requests,
            'budget': {key: budget[key] for key in ('spent', 'held', 'uncertain')} if budget is not None else None,
            'workers': scheduler.workers,
            'tasks': [{**task, 'invocation': aliases.get(tasks.invocation(task['id'], task['revision']),
                        'external') if task['status'] == 'running' else None} for task in tasks.tasks()],
            'slots': [{'id': aliases[row['id']], 'task': row['task'], 'status': row['status'],
                       'revision': row['revision'], 'before': point(row['before']),
                       'checkpoint': point(row['checkpoint']),
                       'error': row['error'], 'actor': row['actor'], 'reason': row['reason']}
                      for row in slots],
            'wake': {**wake, 'recovery': [aliases[id] for id in wake['recovery']]},
            'local': [{**item, 'id': aliases[item['id']]} for item in scheduler.local()],
            'observations': observations or {}}


def record():
    cases = []
    with TemporaryDirectory() as directory:
        root, frames = Path(directory), []
        path = root / 'model'
        path.mkdir()
        notes = {
            'running': ('Two committed claims, two actual workers',
                        'Each source claim carries its worker token. Both handlers wait at a fixture gate.'),
            'failed': ('The answer survived; phase a did not checkpoint',
                       'a remains running; b is sleeping. The two actual workers have ended.'),
            'reopen': ('A new host only reads',
                       'No local Futures survived. The task and receipt records still explain what needs recovery.'),
            'recover': ('Recover only the matched stopped invocation',
                        'a is ready with its original attempt count. No model request or callback ran here.'),
            'sleep': ('Retry reuses the saved child answer',
                      'Both tasks sleep until 110. No worker slot is held and model dispatches remain two.'),
            'due': ('The injected clock reaches the saved deadline',
                    'Both finish phases are now eligible. Reading wake did not start either one.'),
            'complete': ('Finish from durable phase state',
                         'The finish handlers consume stored answers. No extra model dispatch or token spend.'),
        }
        def stage(key, tasks, scheduler, budget, counters):
            title, note = notes[key]
            frames.append(snapshot(tasks, scheduler, title=title, note=note, now=counters['clock'],
                                   requests=counters['requests'], budget=budget))
        import_module('examples.43_phase_scheduler').demo(path, on_stage=stage)
        cases.append({'key': 'model', 'title': 'A saved model answer outlives its phase checkpoint',
                      'question': 'After joining the worker, should recovery send that paid request again?',
                      'answer': 'reconcile',
                      'explanation': 'Reconcile the phase; its stable child input reuses the answer.',
                      'frames': frames})

        for key in ('receipt', 'unsafe', 'cancel', 'foreign', 'missing', 'reservation', 'early'):
            path = root / key
            path.mkdir()
            frames, effects, now = [], [], [100.0]
            entered, release, signalled = Event(), Event(), Event()
            def run(task, cancel):
                effects.append(task['id'])
                if key in ('cancel', 'foreign'):
                    entered.set()
                    if key == 'cancel':
                        if not cancel.wait(10): raise TimeoutError('cancellation was not signalled')
                        signalled.set()
                    if not release.wait(10): raise TimeoutError('teaching worker was not released')
                if key == 'unsafe':
                    raise OSError('fixture effect happened; phase result missing')
                if key == 'early':
                    return Continue('finish', task['state'], until=110)
                return Complete(42)
            definition = Workflow('lesson', 1, {'run': lambda task: None, 'finish': lambda task: Complete(42)},
                                  frozenset() if key == 'unsafe' else frozenset({'run', 'finish'}))
            def factory(cancel, missing=False):
                installed = Workflow(definition.name, definition.version,
                    {'run': lambda task: run(task, cancel), 'finish': definition.phases['finish']},
                    definition.replay_safe)
                return DurableTasks(path / 'tasks.sqlite', [] if missing else [installed], clock=lambda: now[0])
            with factory(Event()) as tasks:
                tasks.submit('a', 'lesson', 'run', {})
            scheduler = PhaseScheduler(path / 'scheduler.sqlite', factory, scope='lesson', workers=1)
            def capture(title, note, **observations):
                with factory(Event()) as tasks:
                    frames.append(snapshot(tasks, scheduler, title=title, note=note, now=now[0],
                                           observations={'effects': list(effects), **observations}))
            try:
                if key == 'missing':
                    scheduler.close()
                    scheduler = PhaseScheduler(path / 'scheduler.sqlite', lambda cancel: factory(cancel, True),
                                               scope='lesson', workers=1)
                    scheduler.poll()
                    capture('No matching workflow is installed',
                            'The task is blocked. No worker reservation is created.')
                    scheduler.close()
                    scheduler = PhaseScheduler(path / 'scheduler.sqlite', factory, scope='lesson', workers=1)
                    scheduler.poll()
                    scheduler.wait(10)
                    capture('The matching definition is installed', 'An explicit poll can now invoke that exact phase.')
                elif key == 'reservation':
                    with patch.object(ThreadPoolExecutor, 'submit',
                                      side_effect=OSError('fixture executor unavailable')):
                        try:
                            scheduler.poll()
                        except OSError:
                            pass
                        else:
                            raise RuntimeError('the executor failure did not interrupt dispatch')
                    capture('Reservation committed; executor submit failed',
                            'The task is still ready. This active reservation has no local Future.')
                    [slot] = scheduler.attempts()
                    scheduler.reconcile(slot['id'], slot['revision'], actor='host', reason='dispatch invocation ended')
                    scheduler.poll()
                    scheduler.wait(10)
                    capture('Reconcile before a new dispatch',
                            'Release the stopped reservation, then run the phase once.')
                elif key == 'foreign':
                    scheduler.close()
                    gate, waiting = Event(), Event()
                    def delayed(cancel):
                        if current_thread() is not main_thread():
                            waiting.set()
                            if not gate.wait(10): raise TimeoutError('scheduled worker did not start')
                        return factory(cancel)
                    scheduler = PhaseScheduler(path / 'scheduler.sqlite', delayed, scope='lesson', workers=1)
                    with ThreadPoolExecutor(max_workers=1) as external_pool:
                        try:
                            [slot] = scheduler.poll()
                            if not waiting.wait(10): raise TimeoutError('scheduled factory did not pause')
                            def external():
                                with factory(Event()) as tasks: return tasks.advance('a')
                            other = external_pool.submit(external)
                            if not entered.wait(10): raise TimeoutError('external phase did not start')
                            gate.set()
                            scheduler.wait(10)
                            capture('Another caller claimed the same phase first',
                                    'The scheduled worker failed its revision check. The source token is external.',
                                    external_live=not other.done())
                            scheduler.reconcile(slot['id'], 1, actor='host', reason='scheduled invocation joined')
                            capture('Settle only the stopped scheduled reservation',
                                    'The external invocation remains running. '
                                    'Matching revision+1 is no ownership proof.',
                                    external_live=not other.done())
                            release.set()
                            other.result(timeout=10)
                            capture('The external owner commits normally',
                                    'Reconciliation did not fence or replay the other caller’s phase.',
                                    external_live=False)
                        finally:
                            gate.set()
                            release.set()
                else:
                    if key == 'receipt':
                        with sqlite3.connect(scheduler.path) as db:
                            db.execute("CREATE TRIGGER fail BEFORE UPDATE ON scheduler_attempts "
                                       "WHEN NEW.status='finished' "
                                       "BEGIN SELECT RAISE(ABORT,'receipt failed'); END")
                    [slot] = scheduler.poll()
                    if key == 'cancel':
                        if not entered.wait(10): raise TimeoutError('phase did not start')
                        capture('The phase owns a live worker', 'The task-side token binds this source running claim.')
                        with factory(Event()) as tasks: revision = tasks.get('a')['revision']
                        scheduler.cancel('a', revision, actor='host', reason='withdraw work')
                        if not signalled.wait(10): raise TimeoutError('the cancellation signal was not observed')
                        capture('Cancellation committed before signalling',
                                'The task is cancelled, but the handler is still live and retains its worker slot.')
                        release.set()
                    scheduler.wait(10)
                    if key == 'receipt':
                        capture('Task completed; scheduler receipt failed',
                                'The phase result is durable. The active reservation still blocks new dispatch.')
                        scheduler.reconcile(slot['id'], 0, actor='host', reason='worker joined; task result durable')
                        capture('Collect the known terminal checkpoint',
                                'No callback replay. The task is completed and the stale slot is reconciled.')
                    elif key == 'unsafe':
                        capture('The worker ended after an unsafe effect',
                                'The local worker is finished; the task checkpoint still says running.')
                        scheduler.reconcile(slot['id'], 1, actor='host', reason='worker ended')
                        capture('Original replay consent was absent',
                                'The task becomes uncertain. No lease or free worker slot can authorize repetition.')
                    elif key == 'cancel':
                        capture('The actual worker has now ended',
                                'Its late checkpoint cannot overwrite cancellation. The physical slot is released.')
                    else:
                        capture('The deadline is still in the future',
                                'wake reports 110. The sleeping task consumes no active worker slot.')
                        scheduler.poll()
                        capture('An early poll does no work',
                                'Clock 100 is before the durable deadline. The phase stays asleep.')
            finally:
                release.set()
                scheduler.close()
            title, question, answer, explanation = {
                'receipt': ('Task checkpoint survived; receipt missing',
                             'Should an active slot make us rerun a completed phase?',
                            'reconcile',
                            'Read the task checkpoint, settle the stopped slot and preserve the known result.'),
                'unsafe': ('An effect happened without a phase result', 'Can a free worker slot grant replay consent?',
                           'hold', 'Worker capacity and effect/replay authority belong to different records.'),
                'cancel': ('A cancelled phase still has a live worker',
                            'Can cancellation alone release the occupied slot?',
                           'hold', 'Commit cancellation, signal, then retain capacity until the actual worker ends.'),
                'foreign': ('Another caller owns the running phase',
                             'Does revision+1 prove this reservation owns the phase?',
                            'hold', 'Only the task-side invocation token identifies this scheduler’s own claim.'),
                'missing': ('A workflow definition is missing',
                             'May poll run a phase without its installed definition?',
                            'hold', 'Report a blocked definition without reserving a worker.'),
                'reservation': ('Reserved before executor submission failed',
                                 'May a new host simply forget that reservation?',
                                'reconcile',
                                'Reconcile the stopped dispatch and its unchanged source checkpoint first.'),
                'early': ('An early wakeup arrives', 'Should a sleeping phase run before its persisted deadline?',
                          'wait', 'A poll checks the injected clock; an early wake does not move the deadline.'),
            }[key]
            cases.append({'key': key, 'title': title, 'question': question, 'answer': answer,
                          'explanation': explanation, 'frames': frames})
    return {'version': 1, 'source': 'public offline Python journals; invocation ids aliased, checkpoint bodies hashed',
            'cases': cases}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    options = parser.parse_args()
    data = json.dumps(record(), indent=2, ensure_ascii=False) + '\n'
    if options.check:
        if FIXTURE.read_text() != data: raise SystemExit('scheduler fixture is stale')
    else:
        FIXTURE.write_text(data)
    print('scheduler fixture checked' if options.check else 'scheduler fixture written')


if __name__ == '__main__':
    main()
