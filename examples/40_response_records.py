"""Recover a saved response after an actual SQLite conversation write failure, with no second model call."""

from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory

from agent import Agent, SQLiteSession, ScriptedClient
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.recovery.requests import RequestJournal
from agent.ext.recovery.responses import ResponseJournal
from examples._offline import response_record_chat


def demo(path, on_stage=None):
    path = Path(path)
    responses = ResponseJournal(path / 'responses.sqlite', scope='report')
    requests = RequestJournal(path / 'requests.sqlite')
    ledger = TokenLedger(path / 'tokens.sqlite', 'report', 1000)
    observed = requests.observer(
        'report',
        protocol='chat-completions',
        target='offline fixture',
        policy_version='report-v1',
        admit=ledger.observer('report', estimate=lambda body: 1),
    )
    calls = []

    def dispatch(**kwargs):
        calls.append('model')
        return response_record_chat(**kwargs)

    client = ScriptedClient(
        dispatch,
        on_attempt=responses.observer('report', target='offline fixture', policy_version='report-v1', admit=observed),
    )
    with SQLiteSession(path / 'history.sqlite') as session:
        with sqlite3.connect(path / 'history.sqlite') as db:
            db.execute(
                "CREATE TRIGGER fail_answer BEFORE INSERT ON messages "
                "WHEN json_extract(NEW.message, '$.role') = 'assistant' "
                "BEGIN SELECT RAISE(ABORT, 'history write failed'); END"
            )
        try:
            Agent(client=client, model='offline-response', compact_at=None).run('Count the samples', session=session)
        except sqlite3.IntegrityError:
            pass
        else:
            raise RuntimeError('the teaching failure did not interrupt the history write')
        before = session.get_items()
        if on_stage is not None:
            on_stage('capture', responses, before, len(calls), ledger.snapshot())
        with sqlite3.connect(path / 'history.sqlite') as db:
            db.execute('DROP TRIGGER fail_answer')
        [record] = responses.attempts()
        replay = responses.replay_client([record['id']])
        result = Agent(client=replay, model='offline-response', compact_at=None).resume(session)
        after = session.get_items()
        if on_stage is not None:
            on_stage('resume', responses, after, len(calls), ledger.snapshot())
    return {
        'before': before,
        'after': after,
        'answer': result.content,
        'requests': len(calls),
        'complete': record['complete'],
        'spent': ledger.snapshot()['spent'],
    }


def main():
    with TemporaryDirectory() as directory:
        result = demo(directory)
    print('model requests:', result['requests'])
    print('history before recovery:', ', '.join(item['role'] for item in result['before']))
    print('complete response captured:', str(bool(result['complete'])).lower())
    print('restored answer:', result['answer'])
    print('history after recovery:', ', '.join(item['role'] for item in result['after']))
    print('shared spent:', result['spent'])


if __name__ == '__main__':
    main()
