"""Record actual Agent thresholds, owned foreground checkpoints and independently collected summary work."""

import argparse
from copy import deepcopy
from hashlib import sha256
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Event
from unittest.mock import patch

from agent import Agent, ScriptedClient, Tool
from agent.errors import APIConnectionError
from agent.ext.background import DurableSummaries
from agent.ext.budget import TokenLedger
from agent.ext.children import ChildDefinition, ChildJournal
from agent.ext.compaction_jobs import CompactionJobs
from agent.ext.durable import DurableSession
from agent.ext.model_control import ModelControlCheckpoint
from agent.ext.model_steps import ModelJournal
from agent.ext.responses import ResponseJournal
from examples._offline import control_recovery_chat

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / 'book/learn/automatic-summaries-fixture.json'


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=True, allow_nan=False).encode()).hexdigest()


def reply(message, prompt, completion=5):
    return json.dumps({'choices': [{'message': message,
        'finish_reason': 'tool_calls' if message.get('tool_calls') else 'stop'}],
        'usage': {'prompt_tokens': prompt, 'completion_tokens': completion, 'total_tokens': prompt + completion}})


NOTES = {
    'saved': ('The threshold saves a source-bound handle',
              'The next generation may continue. Its background handle commits before any summary worker starts.'),
    'overlap': ('Foreground generation and summary execution overlap',
                'The foreground has its own model step. The summary has a different child, input and response owner.'),
    'ready': ('A complete batch reaches the collection boundary',
              'The previous tool batch is whole. No prepared next generation can be moved by this collection.'),
    'reported': ('Save report consumption before publication',
                 'The foreground control retains the job handle and its reports-consumed flag before Source writes.'),
    'collected': ('The terminal job is collected before foreground control',
                  'The terminal job and collection record have committed. '
                  'Foreground control still retains the handle.'),
    'gap': ('The foreground checkpoint really failed',
            'A SQLite trigger rejected the new control row. The owned source receipt survives this separate commit.'),
    'decision': ('The unhelpful decision commits with descriptor clearing',
                 'The saved checkpoint contains gave_up for this window. A later failure cannot erase that decision.'),
    'cancelled': ('Cancellation keeps the ready result uncollected',
                  'The cancel arrived while reports were saved. '
                  'No Source marker or collection acknowledgement follows.'),
    'reopen': ('Reopening dispatches nothing',
               'Current clients and policy are reinstalled. '
               'Inspection grants no model retry, recovery or budget settlement.'),
    'recovered': ('The host explicitly reconciles the stopped input',
                  'The same accepted input retains its original five-generation budget and original summary handle.'),
    'prepared': ('The next request was already prepared',
                 'Its saved request owns this exact history point. Useful summary text cannot move that request.'),
    'external': ('An external host publishes at the wrong boundary',
                 'The source receipt is real, but the prepared foreground request still owns its earlier history.'),
    'held': ('The runtime holds instead of inventing new authority',
             'Inspect the recorded reason. '
             'A known source receipt, model retry and task replay are different permissions.'),
    'done': ('Continue with the original budget and physical evidence',
             'Collection keeps the original paid output. Current Run reports and settled model spend stay separate.'),
}


def record_case(path, kind):
    calls, frames = [], []
    entered, release, cancel = Event(), Event(), Event()
    ledger = TokenLedger(path / 'tokens.sqlite', 'lesson', 1_000_000)
    first_schedule, cancel_once, saw_reports = True, True, False
    resumed = False

    def capture(stage, source=None, observation=None, outcome=None):
        [task] = jobs.jobs()
        spec = task['state']['spec']
        if source is None:
            with DurableSession(spec['source']['path']) as actual:
                return capture(stage, actual, observation, outcome)
        history = source.get_items()
        receipt = source.compaction_receipt(jobs.journal_id, task['id'])
        controls = models.controls(children, child)
        latest = controls[-1] if controls else None
        state = latest['state'] if latest else None
        pending = state.get('background_job') if state else None
        reports = (task['result'] or task['state']).get('reports', [])
        budget = ledger.snapshot()
        title, note = NOTES[stage]
        frames.append({'stage': stage, 'title': title, 'note': note,
            'calls': {'foreground': calls.count('foreground'), 'summary': calls.count('summary')},
            'source': {'entries': len(history), 'roles': [item['role'] for item in history],
                       'markers': [{key: item[key] for key in ('keep', 'added') if key in item}
                                   for item in history if item['role'] == 'compaction'],
                       'receipt': None if receipt is None else receipt['status'],
                       'same_source': source.compaction_identity() == spec['source']},
            'control': None if state is None else {
                'version': state['version'], 'sequence': latest['sequence'], 'phase': state['phase'],
                'history_entries': len(latest['history']), 'logical_turn': state['logical_turn'],
                'matches_source': latest['history'] == history,
                'turn_open': state['turn_open'], 'original_limit': 5, 'handle_saved': pending is not None,
                'reports_consumed': bool(pending and pending['reported']), 'gave_up': state['gave_up'],
                'owner_matches_job': spec['options']['runtime_owner']['control']['owner'] == latest['owner']},
            'job': {'phase': task['phase'], 'status': task['status'], 'attempts': task['attempts'],
                    'artifact': task['state']['artifact'] is not None,
                    'result': task['result']['status'] if task['result'] else None,
                    'reports': [{'stage': row['stage'], 'usage': row['reported_usage']} for row in reports],
                    'pending_collection': driver.pending(source) is not None},
            'frozen': {'entries': len(spec['snapshot']), 'window': spec['window'], 'compact_at': .8, 'wait_at': .9,
                       'request_digests': {key: digest(body) for key, body in spec['bodies'].items()}},
            'model_steps': {'foreground': [step['state'] for step in models.steps(children, child)],
                'summary': [step['state'] for member in jobs.children.children()
                            for step in jobs.models.steps(jobs.children, member['id'])]},
            'budget': {key: budget[key] for key in ('spent', 'held', 'uncertain', 'in_flight')},
            'outcome': None if outcome is None else {'status': outcome['status'], 'answer': outcome['answer'],
                'current_summary_reports': len(outcome['compaction_usage'] or []), 'resumed': resumed},
            'observation': observation})

    class ObservedSummaries(DurableSummaries):
        def schedule(self, source, handle):
            nonlocal first_schedule
            if first_schedule:
                capture('saved', source)
                first_schedule = False
            return super().schedule(source, handle)

        def collect(self, source, handle, **options):
            nonlocal cancel_once
            capture('ready', source)
            original = options.get('before_publish')
            def reported(reports):
                nonlocal cancel_once
                if original is not None:
                    original(reports)
                capture('reported', source)
                if kind == 'cancel' and cancel_once:
                    cancel_once = False
                    cancel.set()
            result = super().collect(source, handle, **dict(options, before_publish=reported))
            capture('collected', source)
            return result

    def summarize(**body):
        calls.append('summary')
        entered.set()
        if not release.wait(10):
            raise TimeoutError('the teaching summary was not released')
        if kind == 'unknown':
            raise APIConnectionError('the paid summary lost its output')
        text = 'Unhelpful. ' * 10_000 if kind == 'unhelpful' else 'Read the three pages; preserve their evidence.'
        return reply({'role': 'assistant', 'content': text}, 300, 20)

    def foreground(**body):
        calls.append('foreground')
        if calls.count('foreground') <= 3:
            return control_recovery_chat(**body)
        if calls.count('foreground') == 4:
            if not entered.wait(10):
                raise TimeoutError('the teaching summary did not start')
            capture('overlap')
            release.set()
            observations = jobs.wait(10)
            if kind != 'unknown' and any(item['error'] is not None for item in observations):
                raise RuntimeError(str(observations))
            return reply({'role': 'assistant', 'content': None, 'tool_calls': [
                {'id': 'finish', 'type': 'function', 'function': {'name': 'finish', 'arguments': '{}'}}]},
                50_005 if kind in ('unhelpful', 'unknown') else 20_005)
        return reply({'role': 'assistant', 'content': 'All pages checked.'}, 100)

    def open_host():
        service = CompactionJobs(path / 'jobs', lambda spec, stage: ScriptedClient(
            summarize, on_attempt=ledger.observer('summary', estimate=lambda body: 1)),
            scope='summaries', target='fixture', policy_version='v1', workers=1)
        installed = ObservedSummaries(service)
        schema = {'type': 'object', 'properties': {'name': {'type': 'string'}}, 'required': ['name']}
        agent = Agent(model='fixture', client=ScriptedClient(
            foreground, on_attempt=ledger.observer('foreground', estimate=lambda body: 1)),
            tools=[Tool('read_page', 'Read a page', schema, lambda name: name + ': ' + 'w' * 30_000),
                   Tool('finish', 'Finish measuring', {}, lambda: 'Measured')], context_window=55_000,
            compact_at=.8, compact_while_running=True, summarize_with_prefix=True, summary_driver=installed)
        members = ChildJournal(path / 'children.sqlite', [ChildDefinition(
            'reader', 'Read evidence', agent, replay_safe=True)], parent='root', max_turns=5)
        responses = ResponseJournal(path / 'responses.sqlite', scope='root')
        journal = ModelJournal(path / 'models.sqlite', responses, scope='root', runtime_control=True)
        return service, installed, members, journal

    original_save = ModelControlCheckpoint.save
    def saved(checkpoint, history, state):
        nonlocal saw_reports
        original_save(checkpoint, history, state)
        pending = state.get('background_job')
        saw_reports = saw_reports or pending is not None and pending['reported']
        if kind == 'prepared' and state['phase'] == 'ready' and pending is not None:
            release.set()
            jobs.wait(10)
            capture('prepared')
            with sqlite3.connect(path / 'host-failure.sqlite') as db:
                db.execute('SELECT * FROM teaching_stop_after_preparation')
        if kind == 'unhelpful' and saw_reports and pending is None:
            capture('decision')
            with sqlite3.connect(path / 'host-failure.sqlite') as db:
                db.execute('SELECT * FROM teaching_stop_after_committed_decision')

    jobs, driver, children, models = open_host()
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    if kind == 'receipt':
        with sqlite3.connect(path / 'models.sqlite') as db:
            db.execute('''CREATE TRIGGER fail BEFORE INSERT ON model_controls
                WHEN instr(NEW.history, '"role": "compaction"') > 0
                AND instr(NEW.state, '"background_job": null') > 0
                BEGIN SELECT RAISE(ABORT, 'foreground checkpoint lost'); END''')
    try:
        with patch.object(ModelControlCheckpoint, 'save', saved):
            try:
                result = models.activate_child(children, child, target='fixture', policy_version='v1', cancel=cancel)
            except sqlite3.Error as error:
                if kind not in ('receipt', 'unhelpful', 'prepared'):
                    raise
                capture('gap' if kind == 'receipt' else 'decision' if kind == 'unhelpful' else 'prepared',
                        observation={'type': type(error).__name__, 'message': str(error)})
            else:
                capture('cancelled' if kind == 'cancel' else 'held' if kind == 'unknown' else 'done',
                        outcome=result, observation=result['error'])
    finally:
        release.set()
        jobs.close()
    if kind == 'overlap':
        return frames
    if kind == 'receipt':
        with sqlite3.connect(path / 'models.sqlite') as db:
            db.execute('DROP TRIGGER fail')
    jobs, driver, children, models = open_host()
    try:
        capture('reopen')
        if kind == 'unknown':
            [task] = jobs.jobs()
            jobs.recover(task['id'], task['revision'], actor='host', reason='old worker stopped and joined')
            capture('held', observation='The summary model remains held and its usage remains uncertain.')
            return frames
        if kind == 'prepared':
            [task] = jobs.jobs()
            with DurableSession(task['state']['spec']['source']['path']) as source:
                jobs.apply(task['id'], source)
                capture('external', source)
        item = children.get(child)['input']
        if kind == 'cancel':
            cancel.clear()
            children.retry(child, item['revision'], actor='host', reason='the cancelled wait stopped')
        else:
            models.recover_child(children, child, item['revision'], actor='host', reason='old activation stopped')
        capture('recovered')
        resumed = True
        result = models.activate_child(children, child, target='fixture', policy_version='v1', cancel=cancel)
        capture('held' if kind == 'prepared' else 'done', outcome=result, observation=result['error'])
        return frames
    finally:
        jobs.close()


def record():
    descriptions = {
        'overlap': ('The soft threshold starts a summary',
                    'A summary worker is waiting below wait_at. Can the next foreground generation proceed?',
                    'continue', 'Yes. Save the job handle first, then continue with the current view until a safe '
                    'collection boundary or the hard threshold.'),
        'receipt': ('Source publication survived a lost foreground checkpoint',
                    'After the stopped input is reconciled, what summary work should run?',
                    'collect', 'Validate the exact source receipt and collect the original job. Do not generate '
                    'another summary or invent new Run usage.'),
        'unhelpful': ('The paid summary cannot shrink this window',
                      'A later failure restarts the input. Should the same window buy another summary?',
                      'continue', 'Continue with the saved prepared request and gave_up decision. Clearing the '
                      'handle and saving that decision belong to the same control checkpoint.'),
        'cancel': ('Cancel arrives while foreground reports are saved',
                   'The host later retries the same input. Must a new summary be generated?',
                   'collect', 'No. Cancelling the wait leaves a ready, uncollected job. An explicit host retry '
                   'can collect it after cancellation is cleared.'),
        'unknown': ('The paid summary lost its output',
                    'Can task replay permission silently authorize a replacement paid summary?',
                    'hold', 'Hold the model and uncertain usage. Input recovery, task replay and model retry '
                    'are separate grants.'),
        'prepared': ('An external publication moves a prepared request',
                     'A real source receipt exists. May this prepared foreground request move to that new history?',
                     'hold', 'No. The saved generation still owns its original request/history point. The '
                     'runtime refuses the changed history before another foreground dispatch.'),
    }
    cases = []
    with TemporaryDirectory() as directory:
        for key, (title, question, answer, explanation) in descriptions.items():
            path = Path(directory) / key
            path.mkdir()
            cases.append({'key': key, 'title': title, 'question': question, 'answer': answer,
                          'explanation': explanation, 'frames': record_case(path, key)})
    return {'version': 1, 'source': 'Actual offline Agent and public model/control/job/session journals. '
            'Storage ids are checked as bindings and displayed as aliases. Browser controls select records.',
            'cases': deepcopy(cases)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    options = parser.parse_args()
    data = json.dumps(record(), indent=2, ensure_ascii=False) + '\n'
    if options.check:
        if FIXTURE.read_text() != data:
            raise SystemExit('automatic summaries fixture is stale')
    else:
        FIXTURE.write_text(data)
    print('automatic summaries fixture checked' if options.check else 'automatic summaries fixture written')


if __name__ == '__main__':
    main()
