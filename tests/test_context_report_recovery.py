"""What sizes a request survives a cold owner, and a summary job can check the plan it was judged with."""

from dataclasses import asdict
import json

import pytest

from agent import Agent, JSONSession, SQLiteSession
from agent.context.compaction import SUMMARY_PROMPT, estimate_tokens, plan_compaction, summary_output_limit
from agent.context.control import check_control_state
from agent.errors import ContextLimitExceeded
from agent.ext.background import DurableSummaries
from agent.ext.compaction_jobs import CompactionJobs
from agent.model.client import ScriptedClient

WINDOW = 200_000


def reply(content, **usage):
    return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': content}, 'finish_reason': 'stop'}],
                       'usage': usage})


class Records:
    """A control checkpoint in memory: what a journal commits, read back by a later owner."""

    def __init__(self, *, legacy=False):
        self.saved, self.legacy = None, legacy

    def identity(self):
        return {'id': 'fixture'}

    def load(self, history, *, validate_background=None):
        if self.saved is None:
            return None
        state = json.loads(json.dumps(self.saved))
        if self.legacy:
            del state['sizing']  # as a record written before sizes were part of it
        pending = ({'view': state['sent'], 'request': state['ready_request']} if state['phase'] == 'ready' else None)
        return {'state': state, 'pending_generation': pending, 'pending_tool': False, 'sequence': 1}

    def save(self, history, state):
        self.saved = json.loads(json.dumps(state))


class Checkpointed(ScriptedClient):
    def __init__(self, respond, records):
        super().__init__(respond)
        self.records = records

    def control_checkpoint(self, session, config):
        return self.records


def agent_with(respond, records, **options):
    return Agent(model='m', client=Checkpointed(respond, records), context_window=WINDOW, compact_at=0.8, **options)


def reopened(session):
    """The conversation as a later owner opens it: this kind of Session keeps no report across objects."""
    fresh = JSONSession()
    fresh.add_items(session.get_items())
    return fresh


def test_a_cold_owner_sizes_from_the_reported_tokens_of_the_record_and_keeps_the_ratio():
    prompt, records = 'old ' * 3000, Records()
    estimate = estimate_tokens([{'role': 'user', 'content': prompt}])
    session = JSONSession()
    first = agent_with(lambda **body: reply('ok', prompt_tokens=estimate * 3 // 2, completion_tokens=10), records)
    first.run(prompt, session=session)
    assert records.saved['has_response'] and records.saved['reported']['prompt_tokens'] == estimate * 3 // 2
    assert records.saved['sizing']['request_tokens'] >= estimate  # what that reply is measured against

    seen = []
    def later(**body):
        seen.append(body['messages'])
        return reply('next', prompt_tokens=1, completion_tokens=1)
    later_session = reopened(session)
    result = agent_with(later, records).run('next', session=later_session)
    assert result.content == 'next'
    assert result.context_ratio == pytest.approx(1.5, rel=0.01)
    # Nothing was reported to this Run: the size comes from the record, not a whole new estimate.
    assert result.context_offset != 0


def test_a_record_from_before_sizes_were_saved_still_loads_and_resumes():
    prompt, records = 'old ' * 3000, Records(legacy=True)
    estimate = estimate_tokens([{'role': 'user', 'content': prompt}])
    session = JSONSession()
    class Lost(BaseException):
        pass
    def lost(**body):
        raise Lost()
    with pytest.raises(Lost):
        agent_with(lost, records).run(prompt, session=session)
    assert records.saved['phase'] == 'ready' and 'sizing' in records.saved

    later_session = reopened(session)
    answered = agent_with(lambda **body: reply('done', prompt_tokens=estimate * 3 // 2, completion_tokens=10), records)
    result = answered.resume(later_session)
    assert result.content == 'done'
    # The prepared request was admitted again, so its reply is measured against it.
    assert later_session.get_context_report()['ratios']['m'] == pytest.approx(1.5, rel=0.01)


def test_a_window_a_refusal_stated_holds_for_a_cold_owner():
    records, summaries, stated = Records(), [], 6000
    refusals = iter([None, ContextLimitExceeded('too long', requested=9000, window=stated)])
    def respond(messages, **body):
        if messages[0] == {'role': 'system', 'content': SUMMARY_PROMPT}:
            summaries.append(messages)
            return reply('Short summary.', prompt_tokens=5, completion_tokens=5)
        refusal = next(refusals, None)
        if refusal is not None:
            raise refusal
        return reply('ok', prompt_tokens=10, completion_tokens=2)
    session = JSONSession()
    agent = agent_with(respond, records)
    agent.run('first ' * 2000, session=session)
    agent.run('second ' * 2000, session=session)
    assert records.saved['sizing']['stated'] == stated and len(summaries) == 1

    # Fits the listed window easily and the stated one not at all.
    agent_with(respond, records).run('third ' * 3000, session=reopened(session))
    assert len(summaries) == 2


@pytest.mark.parametrize('broken', [
    {'ratios': {'m': 9.0}}, {'ratios': 'many'}, {'stated': 0}, {'hooked': 1.5}, {'request_model': None},
    {'request_tokens': -1}, {'measured_at': 'wide'}, {'last_tokens': 0}, {'extra': 1}])
def test_a_stored_sizing_record_is_checked_where_it_is_read(broken):
    records, session = Records(), JSONSession()
    agent_with(lambda **body: reply('ok', prompt_tokens=10, completion_tokens=2), records).run('hi', session=session)
    assert check_control_state(records.saved)
    damaged = {**records.saved, 'sizing': {**records.saved['sizing'], **broken}}
    with pytest.raises(ValueError, match='invalid stored runtime control state'):
        check_control_state(damaged)
    legacy = dict(records.saved)
    del legacy['sizing']
    assert check_control_state(legacy) is legacy


def test_a_summary_job_freezes_the_ratio_its_plan_was_judged_with(tmp_path):
    """A calibrated plan differs from an uncalibrated one, so a job that ignored the ratio refused its own freeze."""
    history = [{'role': 'user', 'content': 'old ' * 3000}, {'role': 'assistant', 'content': 'noted'}]
    estimate = estimate_tokens(history)
    window = estimate * 3
    def job_client(spec, stage):
        return ScriptedClient(lambda **body: reply('Short summary.', prompt_tokens=5, completion_tokens=5))
    foreground = ScriptedClient(lambda **body: reply('one', prompt_tokens=estimate * 5 // 2, completion_tokens=10))
    with SQLiteSession(tmp_path / 'source.sqlite') as source:
        source.add_items(history)
        with CompactionJobs(tmp_path / 'jobs', job_client, scope='lesson', target='fixture',
                            policy_version='v1', workers=1) as jobs:
            agent = Agent(model='m', client=foreground, context_window=window, compact_at=0.8,
                          compact_while_running=True, summary_driver=DurableSummaries(jobs))
            agent.run('next', session=source)
            assert agent.has_pending_compaction(source)
            jobs.wait(10)
            jobs.poll()
            jobs.wait(10)
            spec = jobs.jobs()[0]['state']['spec']
            options = spec['options']
            assert options['ratio'] == 2.0
            unscaled = plan_compaction(spec['snapshot'], window, reserve_tokens=options['reserve_tokens'],
                                       max_tokens=summary_output_limit(options['params']))
            assert spec['plan'] != asdict(unscaled)
            assert agent.apply_pending_compaction(source, wait=True)
            assert [item['role'] for item in source.get_items()].count('compaction') == 1
        with CompactionJobs(tmp_path / 'jobs', job_client, scope='lesson', target='fixture',
                            policy_version='v1', workers=1) as later:  # reading a job checks its plan again
            assert later.jobs()[0]['state']['spec']['options']['ratio'] == 2.0


def test_a_job_with_no_ratio_keeps_its_shape_and_digest_for_older_records(tmp_path):
    with SQLiteSession(tmp_path / 'source.sqlite') as source:
        source.add_items([{'role': 'user', 'content': 'old ' * 400}, {'role': 'assistant', 'content': 'done ' * 400},
                          {'role': 'user', 'content': 'next'}, {'role': 'assistant', 'content': 'ok'}])
        with CompactionJobs(tmp_path / 'jobs', lambda spec, stage: ScriptedClient(lambda **body: reply('s')),
                            scope='lesson', target='fixture', policy_version='v1', workers=1) as jobs:
            task = jobs.prepare('one', source, model='m', window=2000)
            assert 'ratio' not in task['state']['spec']['options']
