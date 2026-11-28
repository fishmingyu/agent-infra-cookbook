"""Actual Agent thresholds, foreground overlap and source-bound durable summary collection."""

from contextlib import contextmanager
from dataclasses import replace
import json
from threading import Event

import pytest

from agent import Agent, Hook, SQLiteSession, ScriptedClient
from agent.errors import Cancelled
from agent.ext.recovery.background import DurableSummaries
from agent.ext.recovery.compaction_jobs import CompactionJobs
from agent.messages import notice
from test_background_compaction import (BUSY, FULL, SMALL, SUMMARY_USAGE, Model, add_call, make_agent,
                                        markers, reply, run, sent_text)


@contextmanager
def configured(path, model, function=lambda a, b: a + b, **options):
    with CompactionJobs(path / 'jobs', lambda spec, stage: ScriptedClient(model.chat), scope='lesson',
                        target='fixture', policy_version='v1', workers=1) as jobs:
        yield make_agent(function, client=model, summary_driver=DurableSummaries(jobs), **options), jobs


@pytest.mark.parametrize('streaming', [False, True])
def test_foreground_continues_and_only_a_complete_batch_precedes_publication(tmp_path, streaming):
    model = Model([reply('one ' * 200, usage=BUSY), reply(calls=[add_call('c1', 2, 3)], usage=SMALL),
                   reply('5', usage=SMALL)])
    def add(a, b):
        model.allow()
        assert all(item['error'] is None for item in jobs.wait(10))
        return a + b
    with SQLiteSession(tmp_path / 'source.sqlite') as source:
        with configured(tmp_path, model, add) as (agent, jobs):
            first = agent.run('old ' * 200, session=source)
            assert model.started.wait(10) and not first.compacted and first.compaction_usage == []
            assert agent.has_pending_compaction(source) and model.summary_threads == [False]
            result, _ = run(agent, 'add 2 and 3', source, model, streaming=streaming)
            before, after = model.requests[-2:]
            assert 'old ' * 200 in sent_text(before) and 'Short summary.' in sent_text(after)
            assert [item['role'] for item in after[1:]] == ['user', 'assistant', 'tool']
            assert result.content == '5' and result.compacted and result.compaction_usage == [SUMMARY_USAGE]
            marker = markers(source)[0]
            assert marker['keep'] == marker['added'] == 3
            assert source.get_items()[-2] == marker and not agent.has_pending_compaction(source)
            assert result.audit[-1]['type'] == 'background_summary_collected'
            assert model.summaries == 1


def test_a_fresh_agent_and_reopened_source_collect_the_original_ready_job(tmp_path):
    model = Model([reply('one ' * 200, usage=BUSY), reply('two', usage=SMALL)])
    with SQLiteSession(tmp_path / 'source.sqlite') as source, configured(tmp_path, model) as (agent, jobs):
        agent.run('old ' * 200, session=source)
        assert model.started.wait(10)
        model.allow()
        jobs.wait(10)
        assert not markers(source)
    with SQLiteSession(tmp_path / 'source.sqlite') as source, configured(tmp_path, model) as (agent, jobs):
        assert agent.has_pending_compaction(source) and model.summaries == 1
        result = agent.run('next', session=source)
        assert result.content == 'two' and result.compacted and result.compaction_usage == [SUMMARY_USAGE]
        assert len(jobs.jobs()) == model.summaries == len(markers(source)) == 1


def test_a_hard_window_wait_is_cancellable_and_retains_the_owned_late_result(tmp_path):
    model = Model([reply('one ' * 200, usage=BUSY), reply(calls=[add_call('c1', 1, 2)], usage=FULL)])
    cancel = Event()
    with SQLiteSession(tmp_path / 'source.sqlite') as source, configured(tmp_path, model) as (agent, jobs):
        agent.run('old ' * 200, session=source)
        assert model.started.wait(10)
        try:
            with pytest.raises(Cancelled) as caught:
                for event in agent.run_stream('add 1 and 2', session=source, cancel=cancel):
                    if event['type'] == 'compacting':
                        cancel.set()
            assert caught.value.run.compaction_usage == [] and agent.has_pending_compaction(source)
        finally:
            model.allow()
        jobs.wait(10)
        assert agent.apply_pending_compaction(source, wait=True)
        assert model.summaries == len(markers(source)) == 1


def test_the_driver_outlives_a_run_that_skips_after_run_compaction(tmp_path):
    entered = Event()
    class Overlap(Model):
        def answer(self, messages):
            if len(self.requests) == 1:
                assert self.started.wait(10)
                entered.set()
            return super().answer(messages)
    model = Overlap([reply(calls=[add_call('c1', 1, 2)], usage={'prompt_tokens': 790, 'completion_tokens': 10}),
                     reply('3', usage=SMALL)])
    with SQLiteSession(tmp_path / 'source.sqlite') as source, configured(tmp_path, model) as (agent, jobs):
        source.add_items([{'role': 'user', 'content': 'old ' * 200},
                          {'role': 'assistant', 'content': 'done ' * 200}])
        result = agent.run('add 1 and 2', session=source, compact_after_run=False)
        assert result.content == '3' and entered.is_set() and not result.compacted
        assert agent.has_pending_compaction(source) and model.summary_threads == [False]
        model.allow()
        jobs.wait(10)
        assert agent.apply_pending_compaction(source, wait=True) and model.summaries == 1


def test_actual_hook_selected_prefix_and_transcript_models_keep_the_original_freeze(tmp_path):
    calls, entered, release = [], Event(), Event()
    class Route(Hook):
        def before_request(self, request):
            return replace(request, model='routed-prefix')
    class Arriving(DurableSummaries):
        def start(self, source, **options):
            source.add_items([notice('Arrived after the runtime prepared its summary')])
            return super().start(source, **options)
    def summarize(messages, model, **params):
        calls.append({'messages': messages, 'model': model, **params})
        if model == 'routed-prefix':
            entered.set()
            assert release.wait(10)
            return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': 'No summary.',
                                                        'refusal': 'Fixture refusal'}, 'finish_reason': 'stop'}],
                               'usage': SUMMARY_USAGE})
        return reply('Short summary.', usage=SUMMARY_USAGE)
    foreground = iter([reply('one ' * 200, usage={'prompt_tokens': 2000, 'completion_tokens': 50}),
                       reply('Continued.', usage=SMALL)])
    with SQLiteSession(tmp_path / 'source.sqlite') as source:
        with CompactionJobs(tmp_path / 'jobs', lambda spec, stage: ScriptedClient(summarize),
                            scope='lesson', target='fixture', policy_version='v1', workers=1) as jobs:
            agent = Agent(model='transcript', client=ScriptedClient(lambda **body: next(foreground)),
                          context_window=4000, compact_at=0.5, compact_while_running=True,
                          summarize_with_prefix=True, summary_driver=Arriving(jobs), hooks=[Route()])
            try:
                agent.run('old ' * 1500, session=source)
                assert entered.wait(10)
            finally:
                release.set()
            jobs.wait(10)
            jobs.poll()
            jobs.wait(10)
            result = agent.run('Next question.', session=source, compact_after_run=False)
            assert result.compacted and result.compaction_usage == [SUMMARY_USAGE, SUMMARY_USAGE]
            assert [body['model'] for body in calls] == ['routed-prefix', 'transcript']
            assert all('Arrived after' not in json.dumps(body['messages']) for body in calls)
            assert markers(source)[0]['added'] == 2
            assert any(item['role'] == 'notice' and item['content'].startswith('Arrived after')
                       for item in source.get_items())
