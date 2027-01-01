"""Resume the last model step automatically after a real SQLite failure, without choosing response ids."""

from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient, Tool
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.recovery.model_steps import ModelJournal
from agent.ext.recovery.responses import ResponseJournal
from examples._offline import model_step_chat


def demo(path, on_stage=None):
    path = Path(path)
    calls, effects = [], []
    ledger = TokenLedger(path / 'tokens.sqlite', 'report', 1000)

    def dispatch(messages, **options):
        calls.append('model')
        return model_step_chat(messages, **options)

    def measure():
        effects.append('measured')
        return {'samples': 42}

    client = ScriptedClient(dispatch, on_attempt=ledger.observer('report', estimate=lambda body: 1))
    agent = Agent(client=client, model='offline-model-steps', compact_at=None,
                  tools=[Tool('measure', 'Measure samples', {}, measure)])

    def install():
        children = ChildJournal(path / 'children.sqlite', [ChildDefinition(
            'reader', 'Measure samples', agent, replay_safe=True)], parent='report')
        responses = ResponseJournal(path / 'responses.sqlite', scope='report')
        models = ModelJournal(path / 'models.sqlite', responses, scope='report')
        return children, responses, models

    children, responses, models = install()
    child = children.admit('measure-report', 'reader', 'Measure samples')['id']
    with sqlite3.connect(models.path) as db:
        db.execute(
            "CREATE TRIGGER fail_last_step BEFORE UPDATE OF state ON model_steps "
            "WHEN NEW.state = 'known' AND EXISTS (SELECT 1 FROM model_steps WHERE state = 'known') "
            "BEGIN SELECT RAISE(ABORT, 'last step publication failed'); END"
        )
    try:
        models.activate_child(children, child, target='offline fixture', policy_version='measure-v1')
    except sqlite3.IntegrityError:
        pass
    else:
        raise RuntimeError('the teaching failure did not interrupt model-step publication')

    def stage(name):
        if on_stage is not None:
            on_stage(name, children, responses, models, child, ledger.snapshot(),
                     {'requests': len(calls), 'effects': len(effects)})

    before = [item['role'] for item in models.steps(children, child)[-1]['history']]
    stage('capture')
    with sqlite3.connect(models.path) as db:
        db.execute('DROP TRIGGER fail_last_step')
    children, responses, models = install()
    member = children.get(child)
    models.recover_child(children, child, member['input']['revision'], actor='host', reason='invocation ended')
    stage('recover')
    result = models.activate_child(children, child, target='offline fixture', policy_version='measure-v1')
    stage('resume')
    return {'answer': result['answer'], 'before': before, 'after': [item['role'] for item in result['messages']],
            'requests': len(calls), 'effects': len(effects), 'spent': ledger.snapshot()['spent'],
            'model_states': [step['state'] for step in models.steps(children, child)]}


def main():
    with TemporaryDirectory() as directory:
        result = demo(directory)
    print('model requests:', result['requests'])
    print('tool effects:', result['effects'])
    print('history before recovery:', ', '.join(result['before']))
    print('restored answer:', result['answer'])
    print('history after recovery:', ', '.join(result['after']))
    print('model steps:', ', '.join(result['model_states']))
    print('shared spent:', result['spent'])


if __name__ == '__main__':
    main()
