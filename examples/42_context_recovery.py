"""Reopen a saved summary fallback at the same model occurrence, without paying for its prefix again."""

from pathlib import Path
import json
import sqlite3
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient, Tool
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.recovery.model_steps import ModelJournal
from agent.ext.recovery.responses import ResponseJournal
from examples._offline import control_recovery_chat


def demo(path, on_stage=None):
    path = Path(path)
    calls, reads = [], []
    ledger = TokenLedger(path / 'tokens.sqlite', 'report', 1_000_000)

    def stage(name):
        if on_stage is not None:
            on_stage(name, children, responses, models, child, ledger.snapshot(),
                     {'calls': list(calls), 'reads': list(reads)})

    def dispatch(messages, **options):
        raw = control_recovery_chat(messages, **options)
        calls.append(json.loads(raw)['fixture_kind'])
        stage('dispatch')
        return raw

    def read_page(name):
        reads.append(name)
        return name + ': ' + 'w' * 30_000

    def install():
        client = ScriptedClient(dispatch, on_attempt=ledger.observer('report', estimate=lambda body: 1))
        page = Tool('read_page', 'Read a page', {'type': 'object', 'properties': {'name': {'type': 'string'}},
                    'required': ['name']}, read_page)
        agent = Agent(client=client, model='fixture', tools=[page], context_window=55_000,
                      compact_at=0.8, summarize_with_prefix=True)
        children = ChildJournal(path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                                replay_safe=True)], parent='report')
        responses = ResponseJournal(path / 'responses.sqlite', scope='report')
        models = ModelJournal(path / 'models.sqlite', responses, scope='report', runtime_control=True)
        return children, responses, models

    children, responses, models = install()
    child = children.admit('read-report', 'reader', 'Read pages a, b and c')['id']
    with sqlite3.connect(models.path) as db:
        db.execute("CREATE TRIGGER fail_transcript BEFORE UPDATE OF state ON model_steps "
                   "WHEN NEW.state='known' AND NEW.purpose='summary' AND NEW.ordinal=2 "
                   "BEGIN SELECT RAISE(ABORT,'transcript step write failed'); END")
    try:
        models.activate_child(children, child, target='offline fixture', policy_version='report-v1')
    except sqlite3.IntegrityError:
        pass
    else:
        raise RuntimeError('the teaching failure did not interrupt transcript step publication')

    stage('capture')
    with sqlite3.connect(models.path) as db:
        db.execute('DROP TRIGGER fail_transcript')
    children, responses, models = install()
    models.recover_child(children, child, children.get(child)['input']['revision'],
                         actor='host', reason='old invocation ended')
    stage('recover')
    result = models.activate_child(children, child, target='offline fixture', policy_version='report-v1')
    stage('resume')
    return {'answer': result['answer'], 'calls': calls, 'reads': reads, 'spent': ledger.snapshot()['spent'],
            'summary_usage': sum(item['total_tokens'] for item in result['compaction_usage']),
            'generation_usage': sum(item['total_tokens'] for item in result['usage'])}


def main():
    with TemporaryDirectory() as directory:
        result = demo(directory)
    print('model dispatches:', len(result['calls']))
    print('prefix dispatches:', result['calls'].count('prefix'))
    print('transcript dispatches:', result['calls'].count('transcript'))
    print('page reads:', ', '.join(result['reads']))
    print('resumed summary usage:', result['summary_usage'])
    print('resumed generation usage:', result['generation_usage'])
    print('shared spent:', result['spent'])
    print('answer:', result['answer'])


if __name__ == '__main__':
    main()
