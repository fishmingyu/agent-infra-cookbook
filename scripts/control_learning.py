"""Record public foreground recovery boundaries; project large text explicitly, without simulating storage."""

import argparse
from hashlib import sha256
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
from agent.messages import notice
from examples._offline import control_recovery_chat

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / 'book/learn/control-fixture.json'


def digest(value):
    return sha256(json.dumps(value, sort_keys=True, ensure_ascii=True).encode()).hexdigest()


def messages(items):
    """Keep roles, excerpt, size and digest; these projections cannot be used as runtime history."""
    projected = []
    for item in items:
        text = item.get('content', item.get('summary', ''))
        projected.append({'role': item['role'], 'content': text[:110] if isinstance(text, str) else text,
                          'text_bytes': len(text.encode()) if isinstance(text, str) else None,
                          'sha256': digest(item),
                          **{key: item[key] for key in ('tool_calls', 'tool_call_id', 'keep', 'added') if key in item}})
    return projected


def request(body):
    return None if body is None else {**body, 'messages': messages(body['messages']), 'sha256': digest(body)}


def snapshot(children, responses, models, child, *, title, note, calls, reads, budget=None, error=None,
             observations=None):
    steps, receipts = models.steps(children, child), responses.attempts()
    names = {step['id']: f'm{i}' for i, step in enumerate(steps, 1)}
    response_names = {row['id']: f'r{i}' for i, row in enumerate(receipts, 1)}
    controls = models.controls(children, child)
    frame = controls[-1] if controls else None
    state = frame['state'] if frame is not None else None
    summary = state['summary'] if state is not None else None
    outcomes = children.outcomes(child)
    latest = outcomes[-1] if outcomes else None
    return {'title': title, 'note': note, 'calls': list(calls), 'reads': list(reads),
            'child_state': children.get(child)['status'], 'error': error,
            'observations': observations or {},
            'budget': {k: budget[k] for k in ('spent', 'held', 'uncertain')} if budget is not None else None,
            'control': None if state is None else {
                'sequence': frame['sequence'], 'step': names.get(frame['step']),
                'history': messages(frame['history']),
                **{key: state[key] for key in ('phase', 'logical_turn', 'turn_open', 'definitions', 'windows',
                                              'gave_up', 'checked', 'reported', 'has_response', 'answered_model',
                                              'overflow_used')},
                'last_prefix': None if state['last'] is None else request(state['last']['request']),
                'ready_request': request(state['ready_request']),
                'summary': None if summary is None else {
                    **{key: summary[key] for key in ('source', 'stage', 'window', 'past_usage', 'overflow')},
                    'history': messages(summary['items']), 'prefix': request(summary['prefix']),
                    'plan': {**summary['plan'], 'view': messages(summary['plan']['view'])}},
                'counters': frame['counters']},
            'steps': [{'id': names[step['id']], 'purpose': step['purpose'], 'point': step['point'],
                       'ordinal': step['ordinal'], 'state': step['state'], 'request': request(step['request']),
                       'response': response_names.get(step['response_id']),
                       'history': messages(step['history'])} for step in steps],
            'responses': [{'id': response_names[row['id']], 'state': row['state'], 'complete': row['complete']}
                          for row in receipts],
            'outcome': None if latest is None else {
                key: latest.get(key) for key in ('status', 'answer', 'turns', 'usage', 'compaction_usage')}}


def record():
    cases = []
    with TemporaryDirectory() as directory:
        root = Path(directory)
        path = root / 'fallback'
        path.mkdir()
        frames = []

        def stage(key, children, responses, models, child, budget, counters):
            title, note = {
                'dispatch': (f"Dispatch {len(counters['calls'])}: {counters['calls'][-1]}",
                             'Model and control admission committed together. The physical output is still unknown.'),
                'capture': ('Transcript captured; model-step write failed',
                            'Prefix refusal is known. Transcript output survived in the response store.'),
                'recover': ('Reconcile after the old invocation ended',
                            'The known transcript is associated with summary occurrence two. No new dispatch.'),
                'resume': ('Finish from the frozen transcript stage',
                           'No repeated prefix, transcript or page read. Only the final generation dispatches.'),
            }[key]
            frames.append(snapshot(children, responses, models, child, title=title, note=note,
                                   calls=counters['calls'], reads=counters['reads'], budget=budget))
        import_module('examples.42_context_recovery').demo(path, on_stage=stage)
        cases.append({'key': 'fallback', 'title': 'The transcript survived a failed model-step write',
                      'question': 'After stopping the owner, which summary stage should recovery continue?',
                      'answer': 'continue',
                      'explanation': 'Reuse transcript occurrence two; the prefix refusal is known.',
                      'frames': frames})

        for key in ('prefix', 'window', 'notice', 'prepared', 'turns', 'late'):
            path = root / key
            path.mkdir()
            calls, reads, frames, selections = [], [], [], []
            changed = False
            ledger = TokenLedger(path / 'tokens.sqlite', 'lesson', 1_000_000)

            class Policy(Hook):
                def before_request(self, current):
                    current.system = 'Actor: ' + ('Bob' if changed and key in ('prefix', 'prepared') else 'Alice')
                    return current

            def dispatch(messages, **options):
                if key == 'late':
                    calls.append('generation')
                    raise APIConnectionError('fixture response missing after ordinary child dispatch')
                if key == 'turns':
                    calls.append('generation')
                    return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': None,
                        'tool_calls': [{'id': str(len(calls)), 'type': 'function',
                                        'function': {'name': 'read_page', 'arguments': '{"name":"a"}'}}]},
                        'finish_reason': 'tool_calls'}], 'usage': {'total_tokens': 7}})
                raw = control_recovery_chat(messages, **options)
                calls.append(json.loads(raw)['fixture_kind'])
                return raw

            def read_page(name):
                reads.append(name)
                return name + ': ' + 'w' * 30_000

            def install(window=55_000):
                client = ScriptedClient(dispatch, windows={'fixture': window, 'offline-control': window},
                                        on_attempt=ledger.observer('lesson', estimate=lambda body: 1))
                tool = Tool('read_page', 'Read a page', {'type': 'object',
                            'properties': {'name': {'type': 'string'}}, 'required': ['name']}, read_page)
                agent = Agent(client=client, model='fixture', tools=[tool], hooks=[Policy()],
                              context_window=None if key == 'window' else 55_000,
                              compact_at=None if key in ('turns', 'late') else 0.8, summarize_with_prefix=True)
                children = ChildJournal(path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                                        replay_safe=True)], parent='lesson', max_turns=2 if key == 'turns' else 12)
                responses = ResponseJournal(path / 'responses.sqlite', scope='lesson')
                models = ModelJournal(path / 'models.sqlite', responses, scope='lesson', runtime_control=True)
                return children, responses, models

            children, responses, models = install()
            child = children.admit('one', 'reader', 'Read pages a, b and c')['id']

            def activate(**options):
                return models.activate_child(children, child, target='offline fixture', policy_version='v1', **options)

            def capture(title, note, result=None):
                frames.append(snapshot(children, responses, models, child, title=title, note=note, calls=calls,
                    reads=reads, budget=ledger.snapshot(), error=result.get('error') if result else None,
                    observations={'selections': list(selections)}))

            if key == 'late':
                first = children.activate(child)
                capture('Ordinary child already dispatched',
                        'No control mode intent or model-step binding preceded this ordinary invocation.', first)
                children.retry(child, children.get(child)['input']['revision'], actor='host', reason='owner ended')
            else:
                condition = ("NEW.purpose='generation'" if key == 'prepared' else
                             "NEW.purpose='summary' AND NEW.ordinal=" + ('1' if key in ('prefix', 'window') else '2'))
                with sqlite3.connect(models.path) as db:
                    if key == 'turns':
                        db.execute("CREATE TRIGGER stop BEFORE INSERT ON model_controls "
                                   "WHEN json_extract(NEW.state,'$.phase')='idle' "
                                   "AND json_array_length(NEW.history)=3 "
                                   "BEGIN SELECT RAISE(ABORT,'history control write failed'); END")
                    else:
                        db.execute("CREATE TRIGGER stop BEFORE UPDATE OF state ON model_steps "
                                   "WHEN NEW.state='known' AND " + condition +
                                   " BEGIN SELECT RAISE(ABORT,'model step write failed'); END")
                try:
                    activate()
                except sqlite3.IntegrityError:
                    pass
                else:
                    raise RuntimeError('the teaching storage failure did not interrupt this invocation')
                capture('The original invocation ended', 'Inspect the actual saved phase, turn and response binding.')
                with sqlite3.connect(models.path) as db:
                    db.execute('DROP TRIGGER stop')
                models.recover_child(children, child, children.get(child)['input']['revision'],
                                     actor='host', reason='old invocation ended')

            changed = True
            children, responses, models = install(45_000 if key == 'window' else 55_000)
            if key == 'notice':
                queued = [notice('Fresh evidence arrived while the old summary was pending')]
                children.definitions['reader'].agent.inbox = lambda: [queued.pop()] if queued else []
            if key == 'prepared':
                children.definitions['reader'].agent.inbox = lambda: selections.append('inbox drained') or []
            result = activate()
            capture('Current runtime decides', {
                'prefix': 'The frozen prefix keeps its recorded body. Its known refusal is reused; nothing old is resent.',
                'window': 'Provider window metadata changed. Restore holds before another dispatch.',
                'notice': 'The frozen transcript is reused; its marker retains the later notice through added.',
                'prepared': 'The complete prepared request changed. Refuse before compaction or inbox selection.',
                'turns': 'Only the second original generation turn remains. Its tool proposal cannot execute.',
                'late': 'Capture cannot be enabled after ordinary work; the lost prefix and budget are unknown.',
            }[key], result)
            if key == 'turns':
                children.retry(child, children.get(child)['input']['revision'], actor='host', reason='owner ended')
                result = activate()
                capture('Host retry keeps the original turn budget',
                        'No extra model dispatch or page read after the two-turn allowance is spent.', result)
            title, question, answer, explanation = {
                'prefix': ('Current hooks changed after the prefix was frozen',
                           'Must the frozen prefix be rebuilt for the new actor?',
                           'continue', 'A frozen summary step keeps its recorded body; its known reply is reused.'),
                'window': ('The provider now advertises a smaller window', 'May restore trust the old window estimate?',
                           'hold', 'The saved provider window must match current metadata.'),
                'notice': ('A notice arrives during transcript fallback',
                           'Can the frozen summary retain this later notice?',
                           'continue', 'Keep the frozen source and add the notice to the marker’s retained tail.'),
                'prepared': ('Known generation, changed current request',
                             'May recheck compact first to evade the old body?',
                             'hold', 'Compare the complete prepared body before recheck can move the model point.'),
                'turns': ('A history commit outlives its control write', 'Does restart grant a fresh two-turn budget?',
                          'budget', 'Reconcile assistant batches and retain the original remaining turns.'),
                'late': ('Capture is enabled after ordinary work started',
                         'Can a new checkpoint recover the missing old decisions?',
                         'hold', 'Mode intent precedes first activation; late capture cannot establish old state.'),
            }[key]
            cases.append({'key': key, 'title': title, 'question': question, 'answer': answer,
                          'explanation': explanation, 'frames': frames})
    return {'version': 1, 'source': 'public offline journals; text excerpts and identity aliases are projections',
            'cases': cases}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    options = parser.parse_args()
    text = json.dumps(record(), indent=2, ensure_ascii=False) + '\n'
    if options.check:
        if FIXTURE.read_text() != text:
            raise SystemExit('control fixture is stale')
    else:
        FIXTURE.write_text(text)
    print('control fixture checked' if options.check else 'control fixture written')


if __name__ == '__main__':
    main()
