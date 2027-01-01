"""Let Agent thresholds admit and collect a durable summary while foreground work continues; always offline."""

from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event

from agent import Agent, SQLiteSession, ScriptedClient, Tool
from agent.ext.recovery.background import DurableSummaries
from agent.ext.recovery.compaction_jobs import CompactionJobs
from examples._offline import automatic_summary_chat


def demo(directory):
    path = Path(directory)
    calls, entered, release = [], Event(), Event()
    overlap = False
    def summary(**body):
        calls.append('summary')
        entered.set()
        if not release.wait(10):
            raise TimeoutError('the teaching summary was not released')
        return automatic_summary_chat(**body)
    def foreground(**body):
        nonlocal overlap
        calls.append('foreground')
        if calls.count('foreground') == 2:
            if not entered.wait(10):
                raise RuntimeError('the automatic summary did not start')
            overlap = not release.is_set()
        return automatic_summary_chat(**body)
    def measure():
        release.set()
        if any(item['error'] is not None for item in jobs.wait(10)):
            raise RuntimeError('the teaching summary failed')
        return 5
    def open_jobs():
        return CompactionJobs(path / 'jobs', lambda spec, stage: ScriptedClient(summary),
                              scope='lesson', target='offline fixture', policy_version='v1', workers=1)
    with SQLiteSession(path / 'source.sqlite') as source, open_jobs() as jobs:
        agent = Agent(model='fixture', client=ScriptedClient(foreground),
                      tools=[Tool('measure', 'Measure samples', {}, measure)], context_window=1000,
                      compact_while_running=True, summary_driver=DurableSummaries(jobs))
        try:
            agent.run('old ' * 200, session=source)
            admitted = len(jobs.jobs())
            result = agent.run('Measure the current result.', session=source)
            marker = [item for item in source.get_items() if item['role'] == 'compaction']
        finally:
            release.set()
    with SQLiteSession(path / 'source.sqlite') as source, open_jobs() as jobs:
        pending = DurableSummaries(jobs).pending(source)
    return {'admitted': admitted, 'overlap': overlap, 'reports': len(result.compaction_usage),
            'markers': len(marker), 'added': marker[0]['added'], 'calls': calls, 'pending': pending,
            'answer': result.content}


def main():
    with TemporaryDirectory() as directory:
        result = demo(directory)
    print('automatically admitted jobs:', result['admitted'])
    print('foreground overlapped summary:', str(result['overlap']).lower())
    print('collected summary reports:', result['reports'])
    print('published markers:', result['markers'])
    print('retained later entries:', result['added'])
    print('physical calls: foreground=' + str(result['calls'].count('foreground'))
          + ', summary=' + str(result['calls'].count('summary')))
    print('pending after reopen:', str(result['pending'] is not None).lower())
    print('answer:', result['answer'])


if __name__ == '__main__':
    main()
