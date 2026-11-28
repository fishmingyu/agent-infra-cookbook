"""Run foreground work during a durable summary, then recover the source publication/checkpoint gap."""

from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Event

from agent import Agent, SQLiteSession, ScriptedClient
from agent.context.compaction import prefix_summary_request
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.recovery.compaction_jobs import CompactionJobs
from agent.messages import notice
from examples._offline import response_record_chat, summary_job_chat


def demo(directory, on_stage=None):
    path = Path(directory)
    ledger = TokenLedger(path / 'tokens.sqlite', 'experiment', 10000)
    calls, entered, release = [], Event(), Event()

    def client(spec, phase):
        def answer(**body):
            calls.append(phase)
            if phase == 'prefix':
                entered.set()
                if not release.wait(10):
                    raise TimeoutError('the teaching prefix was not released')
            return summary_job_chat(**body)
        return ScriptedClient(answer, on_attempt=ledger.observer('summary', estimate=lambda body: 1))

    def open_jobs():
        return CompactionJobs(path / 'jobs', client, scope='experiment', target='offline fixture',
                              policy_version='summary-v1', workers=1)

    def stage(name, jobs, session):
        if on_stage is not None:
            on_stage(name, jobs, session, ledger.snapshot(), list(calls))

    with SQLiteSession(path / 'source.sqlite') as session:
        session.add_items([{'role': 'user', 'content': 'Inspect the old experiment'},
                           {'role': 'assistant', 'content': 'Measured evidence. ' * 200},
                           {'role': 'user', 'content': 'Now explain the result'}])
        prefix = {'model': 'fixture', 'stream': False, 'max_tokens': 200,
                  'messages': prefix_summary_request(session.get_items())}
        with open_jobs() as jobs:
            jobs.prepare('summary-1', session, model='fixture', window=5000, prefix_body=prefix)
            stage('frozen', jobs, session)
            try:
                jobs.poll()
                if not entered.wait(10):
                    raise RuntimeError('the teaching worker did not start')
                stage('background', jobs, session)
                def foreground(**body):
                    calls.append('foreground')
                    return response_record_chat(**body)
                agent = Agent(model='fixture', compact_at=None, client=ScriptedClient(
                    foreground, on_attempt=ledger.observer('foreground', estimate=lambda body: 1)))
                ran = agent.resume(session, compact_after_run=False)
                session.add_items([notice('A fresh measurement arrived during the summary')])
                stage('foreground', jobs, session)
            finally:
                release.set()
            observed = jobs.wait(10)
            if not observed or observed[0]['error'] is not None:
                raise RuntimeError(str(observed))
            stage('fallback', jobs, session)
            jobs.poll()
            observed = jobs.wait(10)
            if not observed or any(item['error'] is not None for item in observed):
                raise RuntimeError(str(observed))
            stage('summary', jobs, session)
            with sqlite3.connect(path / 'jobs' / 'jobs.sqlite') as db:
                db.execute("CREATE TRIGGER fail BEFORE UPDATE OF status ON phase_tasks "
                           "WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT, 'final checkpoint lost'); END")
            try:
                jobs.apply('summary-1', session)
            except sqlite3.IntegrityError as error:
                if str(error) != 'final checkpoint lost':
                    raise
            else:
                raise RuntimeError('the teaching checkpoint unexpectedly committed')
            stage('published', jobs, session)
            running = jobs.get('summary-1')
        with sqlite3.connect(path / 'jobs' / 'jobs.sqlite') as db:
            db.execute('DROP TRIGGER fail')
        with open_jobs() as jobs:
            stage('reopen', jobs, session)
            jobs.recover('summary-1', running['revision'], actor='host', reason='old worker stopped and joined')
            stage('recovered', jobs, session)
            completed = jobs.apply('summary-1', session)
            stage('complete', jobs, session)
            return {'calls': calls, 'foreground': ran.content, 'foreground_usage': ran.usage,
                    'summary_usage': sum(row['reported_usage']['total_tokens']
                                         for row in completed['result']['reports']),
                    'spent': ledger.snapshot()['spent'],
                    'markers': sum(item['role'] == 'compaction' for item in session.get_items()),
                    'added': completed['result']['publication']['marker']['added']}


def main():
    with TemporaryDirectory() as directory:
        result = demo(directory)
    print('physical dispatch order:', ', '.join(result['calls']))
    print('foreground answer:', result['foreground'])
    print('summary usage:', result['summary_usage'])
    print('foreground usage:', sum(row['total_tokens'] for row in result['foreground_usage']))
    print('shared spent:', result['spent'])
    print('published markers:', result['markers'])
    print('retained later entries:', result['added'])


if __name__ == '__main__':
    main()
