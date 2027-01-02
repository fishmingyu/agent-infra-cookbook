"""What sizes a request survives a cold owner, and a summary job can check the plan it was judged with."""

from dataclasses import asdict, replace
import json
import sqlite3

import pytest

from agent import Agent, Hook, JSONSession, SQLiteSession, Tool
from agent.context.compaction import (PREFIX_INSTRUCTION, SUMMARY_PROMPT, estimate_tokens, plan_compaction,
                                      summary_output_limit)
from agent.context.branches import BranchJournal
from agent.context.control import check_control_state
from agent.errors import ConfigError, ContextLimitExceeded, TokenBudgetExceeded, status_error
from agent.ext.recovery.background import DurableSummaries
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.recovery.compaction_jobs import CompactionJobs
from agent.ext.long_running.durable import DurableSession
from agent.ext.recovery.model_steps import ModelJournal
from agent.ext.evaluation.observability import Budget
from agent.ext.recovery.responses import ResponseJournal
from agent.messages import notice
from agent.model.client import ModelLimits, ScriptedClient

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
    def __init__(self, respond, records, **options):
        super().__init__(respond, **options)
        self.records = records

    def control_checkpoint(self, session, config):
        return self.records


def agent_with(respond, records, **options):
    return Agent(model='m', client=Checkpointed(respond, records), context_window=WINDOW, compact_at=0.8, **options)


def reopened(session):
    """The conversation as a later owner opens it, from a kind of Session that keeps no report across objects."""
    fresh = JSONSession()
    for item in session.get_log():
        if item['role'] == 'context':
            for name in ('tools', 'prompt'):
                fresh.put_snapshot(session.get_snapshot(item[name]))
    fresh.add_items(session.get_log())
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
    {'request_tokens': -1}, {'measured_at': 'wide'}, {'last_tokens': 0}, {'last_prompt': 0}, {'extra': 1}])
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


def test_a_job_judged_at_ratio_one_records_no_ratio(tmp_path):
    with SQLiteSession(tmp_path / 'source.sqlite') as source:
        source.add_items([{'role': 'user', 'content': 'old ' * 400}, {'role': 'assistant', 'content': 'done ' * 400},
                          {'role': 'user', 'content': 'next'}, {'role': 'assistant', 'content': 'ok'}])
        with CompactionJobs(tmp_path / 'jobs', lambda spec, stage: ScriptedClient(lambda **body: reply('s')),
                            scope='lesson', target='fixture', policy_version='v1', workers=1) as jobs:
            task = jobs.prepare('one', source, model='m', window=2000)
            assert 'ratio' not in task['state']['spec']['options']


def test_a_ratio_later_reads_would_refuse_is_refused_at_admission(tmp_path):
    with SQLiteSession(tmp_path / 'source.sqlite') as source:
        source.add_items([{'role': 'user', 'content': 'old ' * 400}, {'role': 'assistant', 'content': 'done ' * 400},
                          {'role': 'user', 'content': 'next'}, {'role': 'assistant', 'content': 'ok'}])
        with CompactionJobs(tmp_path / 'jobs', lambda spec, stage: ScriptedClient(lambda **body: reply('s')),
                            scope='lesson', target='fixture', policy_version='v1', workers=1) as jobs:
            with pytest.raises(ValueError, match='summary ratio'):
                jobs.prepare('one', source, model='m', window=2000, ratio=3.0)
            assert jobs.jobs() == []


def test_the_reserve_a_job_freezes_is_calibrated_like_its_plan(tmp_path):
    tool = Tool('read', 'Read a page', {'type': 'object', 'properties': {}}, lambda: 'text')
    history = [{'role': 'user', 'content': 'old ' * 3000}, {'role': 'assistant', 'content': 'noted'}]
    estimate = estimate_tokens(history)
    foreground = ScriptedClient(lambda **body: reply('one', prompt_tokens=estimate * 5 // 2, completion_tokens=10))
    with SQLiteSession(tmp_path / 'source.sqlite') as source:
        source.add_items(history)
        with CompactionJobs(tmp_path / 'jobs', lambda spec, stage: ScriptedClient(lambda **body: reply('s')),
                            scope='lesson', target='fixture', policy_version='v1', workers=1) as jobs:
            agent = Agent(model='m', client=foreground, tools=[tool], context_window=estimate * 3, compact_at=0.8,
                          compact_while_running=True, summary_driver=DurableSummaries(jobs))
            agent.run('next', session=source)
            options = jobs.jobs()[0]['state']['spec']['options']
            base = estimate_tokens(agent._messages([], estimate * 3)) + estimate_tokens(agent.tools.definitions())
            assert options['ratio'] == 2.0 and options['reserve_tokens'] == round(base * 2.0)


# On the real journal: what a process leaves, and what the next one does with it.

class Seen(Hook):
    """The size a session run knows for each request, as `Budget` reads it."""

    def __init__(self):
        self.sizes = []

    def before_request(self, request):
        estimate = estimate_tokens(request.chat_messages()) + estimate_tokens(request.tools.definitions())
        self.sizes.append((request.run.context_ratio,
                           round(estimate * request.run.context_ratio) + request.run.context_offset))
        return request


def answer(content='ok', *, calls=None, finish=None, **usage):
    message = {'role': 'assistant', 'content': content, **({'tool_calls': calls} if calls else {})}
    return json.dumps({'model': 'm', 'usage': usage, 'choices': [
        {'message': message, 'finish_reason': finish or ('tool_calls' if calls else 'stop')}]})


def read_call(name='c1'):
    return {'id': name, 'type': 'function', 'function': {'name': 'read', 'arguments': '{}'}}


def is_summary_request(messages):
    return messages[0] == {'role': 'system', 'content': SUMMARY_PROMPT}


class Journal:
    """One child on the real journals, and the means to stop its process at a model step's commit."""

    def __init__(self, path, respond, *, window, hooks=(), compact_at=0.8, limits=None, tools=None):
        read = Tool('read', 'Read', {'type': 'object', 'properties': {}}, lambda: 'short')
        self.agent = Agent(client=ScriptedClient(respond, limits=limits), model='m', tools=tools or [read],
                           hooks=list(hooks),
                           context_window=window, compact_at=compact_at)
        self.children = ChildJournal(path / 'children.sqlite',
                                     [ChildDefinition('reader', 'Read', self.agent, replay_safe=True)], parent='root')
        self.responses = ResponseJournal(path / 'responses.sqlite', scope='root')
        self.models = ModelJournal(path / 'models.sqlite', self.responses, scope='root', runtime_control=True)

    def admit(self, prompt):
        self.child = self.children.admit('one', 'reader', prompt)['id']

    def activate(self):
        return self.models.activate_child(self.children, self.child, target='offline', policy_version='v1')

    def activate_until_stopped(self, condition):
        with sqlite3.connect(self.models.path) as db:
            db.execute('CREATE TRIGGER stop BEFORE UPDATE OF state ON model_steps '
                       f"WHEN NEW.state='known' AND {condition} BEGIN SELECT RAISE(ABORT,'stopped'); END")
        with pytest.raises(sqlite3.IntegrityError, match='stopped'):
            self.activate()
        with sqlite3.connect(self.models.path) as db:
            db.execute('DROP TRIGGER stop')
        self.models.recover_child(self.children, self.child, self.children.get(self.child)['input']['revision'],
                                  actor='host', reason='invocation ended')

    def last_ready(self):
        return [record['state'] for record in self.models.controls(self.children, self.child)
                if record['state']['phase'] == 'ready'][-1]


class Note(Hook):
    """Adds so much that the reported tokens of the request are mostly its own."""

    def before_request(self, request):
        return replace(request, messages=[{'role': 'user', 'content': 'n' * 90_000}, *request.messages])


@pytest.mark.parametrize('usage_of', [
    lambda estimate: {'prompt_tokens': estimate * 42 // 100, 'completion_tokens': 5},  # believed, ratio held at 0.5
    lambda estimate: {'prompt_tokens': 0, 'completion_tokens': 0, 'total_tokens': estimate},
], ids=['reported-less-than-the-hook-added', 'zero-parts-beside-a-total'])
def test_a_record_holds_only_what_its_loader_accepts(tmp_path, usage_of):
    turns = []
    def respond(messages, **options):
        turns.append(1)
        estimate = estimate_tokens(messages) + estimate_tokens(options.get('tools') or [])
        calls = [read_call(f'c{len(turns)}')] if len(turns) < 3 else None
        return answer(None if calls else 'done', calls=calls, **usage_of(estimate))
    journal = Journal(tmp_path, respond, window=400_000, hooks=[Note()])
    journal.admit('go')
    journal.activate_until_stopped("NEW.purpose='generation' AND "
                                   "json_extract(NEW.request,'$.messages[#-1].tool_call_id')='c1'")
    assert journal.models.controls(journal.children, journal.child)  # reading them checks every record
    result = journal.activate()
    assert result['status'] == 'completed' and result['answer'] == 'done'


@pytest.mark.parametrize('kind', ['durable', 'branch'])
def test_the_durable_sessions_keep_the_report_across_objects(tmp_path, kind):
    prompt = 'old ' * 3000
    estimate = estimate_tokens([{'role': 'user', 'content': prompt}])
    agent = Agent(model='m', client=ScriptedClient(
        lambda **body: reply('ok', prompt_tokens=estimate * 3 // 2, completion_tokens=10)), context_window=WINDOW)
    def opened():
        if kind == 'durable':
            return DurableSession(tmp_path / 'chat.sqlite')
        journal = BranchJournal(tmp_path / 'branches.sqlite', scope='fixture')
        return journal.open('main') if any(row['name'] == 'main' for row in journal.branches()) \
            else journal.fork('main')
    first = opened()
    if kind == 'durable':
        first.submit('one', prompt)
        first.resume(agent, compact_after_run=False)
    else:
        agent.run(prompt, session=first, compact_after_run=False)
    report = first.get_context_report()
    assert report['ratios']['m'] == pytest.approx(1.5, rel=0.01)
    if kind == 'durable':
        first.close()
    later = opened()
    assert later.get_context_report() == report


def test_a_childs_next_input_starts_from_what_its_last_one_measured(tmp_path):
    """A child opens a new Session for each activation, and a new input has no control record to restore."""
    summaries, seen = [], Seen()
    def respond(messages, **options):
        if is_summary_request(messages):
            summaries.append(messages)
            return answer('Short.', prompt_tokens=10, completion_tokens=1)
        estimate = estimate_tokens(messages) + estimate_tokens(options.get('tools') or [])
        return answer('ok', prompt_tokens=estimate * 2, completion_tokens=1)
    journal = Journal(tmp_path, respond, window=100_000, hooks=[seen])
    journal.admit('w' * 90_000)
    assert journal.activate()['status'] == 'completed'
    journal.children.send(journal.child, 'two', 'w' * 45_000)
    assert journal.activate()['status'] == 'completed'
    # 45,000 estimated tokens, which the provider counts as 90,000: too large for the 80% threshold.
    assert len(summaries) == 1 and seen.sizes[-1][0] == pytest.approx(2.0, rel=0.01)


def hot_and_cold(tmp_path, scenario, stop):
    """How one scenario sizes its last two requests and what its last prepared frame holds: run through, and
    stopped at `stop` and resumed. A request replayed after the stop is one of the two."""
    results = []
    for die in (False, True):
        path = tmp_path / ('cold' if die else 'hot')
        path.mkdir()
        seen = Seen()
        journal = scenario(path, seen)
        if die:
            journal.activate_until_stopped(stop)
        result = journal.activate()
        frame = journal.last_ready()
        results.append((result['status'], seen.sizes[-1], frame['checked'], result.get('error'), seen.sizes[-2:],
                        frame['sizing']['measured_at']))
    return results


def test_after_a_failed_summary_a_cold_owner_sizes_requests_as_a_hot_one_does(tmp_path):
    """Reported at half the estimate: judged by the estimate alone, the request does not fit Budget's window."""
    def scenario(path, seen):
        turns = []
        def respond(messages, **options):
            if is_summary_request(messages):
                return answer('cut', finish='length', prompt_tokens=10, completion_tokens=1)
            turns.append(1)
            if len(turns) == 1:
                return answer('r' * 210_000, calls=[read_call()], prompt_tokens=45_000, completion_tokens=35_000)
            return answer('done', prompt_tokens=80_100, completion_tokens=1)
        journal = Journal(path, respond, window=100_000,
                          hooks=[seen, Budget(10 ** 9, reserve_output=16, windows={'m': 100_000})])
        journal.admit('w' * 270_000)
        return journal
    hot, cold = hot_and_cold(tmp_path, scenario, "NEW.purpose='summary'")
    assert hot[0] == 'completed' and hot[1][0] == 0.5
    assert cold == hot


@pytest.mark.parametrize('factor', [0.5, 2.0])
def test_after_an_overflow_summary_a_cold_owner_retries_from_the_size_a_hot_one_does(tmp_path, factor):
    def scenario(path, seen):
        turns = []
        def respond(messages, **options):
            if is_summary_request(messages):
                return answer('Short.', prompt_tokens=10, completion_tokens=1)
            turns.append(1)
            estimate = estimate_tokens(messages)
            if len(turns) == 1:
                return answer(None, calls=[read_call()], prompt_tokens=int(estimate * factor), completion_tokens=1)
            if len(turns) == 2:
                raise status_error(400, 'maximum context length is 60000 tokens. '
                                        'However, you requested about 70000 tokens')
            return answer('done', prompt_tokens=int(estimate * factor), completion_tokens=1)
        journal = Journal(path, respond, window=200_000, hooks=[seen])
        journal.admit('w' * 210_000)
        return journal
    hot, cold = hot_and_cold(tmp_path, scenario, "NEW.purpose='summary'")
    assert hot[0] == 'completed' and hot[2][0] == 60_000
    assert cold == hot


def test_a_prepared_request_replayed_by_a_cold_owner_is_sized_as_it_was_prepared(tmp_path):
    def scenario(path, seen):
        turns = []
        def respond(messages, **options):
            turns.append(1)
            estimate = estimate_tokens(messages) + estimate_tokens(options.get('tools') or [])
            calls = [read_call(f'c{len(turns)}')] if len(turns) < 3 else None
            return answer(None if calls else 'done', calls=calls, prompt_tokens=estimate * 2, completion_tokens=5)
        journal = Journal(path, respond, window=400_000, hooks=[seen])
        journal.admit('w' * 12_000)
        return journal
    stop = "NEW.purpose='generation' AND json_extract(NEW.request,'$.messages[#-1].tool_call_id')='c1'"
    hot, cold = hot_and_cold(tmp_path, scenario, stop)
    assert hot[0] == 'completed' and hot[1][0] == pytest.approx(2.0, rel=0.05)
    assert cold == hot


def test_a_refusal_with_no_window_anywhere_leaves_a_record_the_loader_accepts(tmp_path):
    """With neither a listed nor a stated window, the summary it pays for is still resumed."""
    turns = []
    def respond(messages, **options):
        if is_summary_request(messages):
            return answer('Short.', prompt_tokens=10, completion_tokens=1)
        turns.append(1)
        if len(turns) == 1:
            return answer(None, calls=[read_call()], prompt_tokens=10, completion_tokens=1)
        if len(turns) == 2:
            raise status_error(400, 'maximum context length exceeded')
        return answer('done', prompt_tokens=10, completion_tokens=1)
    journal = Journal(tmp_path, respond, window=None)
    journal.admit('w' * 150_000)
    journal.activate_until_stopped("NEW.purpose='summary'")
    assert journal.activate()['status'] == 'completed'


def test_a_failed_summary_from_the_running_thresholds_resumes_from_its_frozen_size():
    """Compaction while running, with no driver, waits at `wait_at` and summarizes on the foreground thread."""
    class Lost(BaseException):
        pass
    records, session, turns, summaries = Records(), JSONSession(), [], []
    read = Tool('read', 'Read', {'type': 'object', 'properties': {}}, lambda: 'short')
    def respond(messages, **options):
        if is_summary_request(messages):
            summaries.append(1)
            if len(summaries) == 1:
                raise Lost()
            return answer('cut', finish='length', prompt_tokens=10, completion_tokens=1)
        turns.append(1)
        if len(turns) == 1:
            return answer('r' * 200, calls=[read_call()], prompt_tokens=190_000, completion_tokens=5)
        return answer('done', prompt_tokens=190_100, completion_tokens=1)
    def make():
        return agent_with(respond, records, tools=[read], compact_while_running=True)
    with pytest.raises(Lost):
        make().run('w' * 300_000, session=session)
    assert records.saved['phase'] == 'summary' and records.saved['summary']['size'] >= 190_000
    assert make().resume(reopened(session)).content == 'done'


def test_a_notice_beside_a_failed_summary_is_sized_by_the_ratio_of_the_frozen_size(tmp_path):
    """The frozen size is calibrated, so what reached the session after it has to be as well."""
    turns = []
    def respond(messages, **options):
        if is_summary_request(messages):
            return answer('cut', finish='length', prompt_tokens=10, completion_tokens=1)
        turns.append(1)
        if len(turns) == 1:
            return answer('r' * 210_000, calls=[read_call()], prompt_tokens=45_000, completion_tokens=35_000)
        return answer('done', prompt_tokens=80_100, completion_tokens=1)
    journal = Journal(tmp_path, respond, window=100_000)
    journal.admit('w' * 270_000)
    journal.activate_until_stopped("NEW.purpose='summary'")
    frozen = [record['state'] for record in journal.models.controls(journal.children, journal.child)
              if record['state']['phase'] == 'summary'][-1]
    ratio = frozen['sizing']['ratios']['m']
    assert ratio == pytest.approx(0.5, rel=0.05)
    note = notice('n' * 6000)
    queued = [note]
    journal.agent.inbox = lambda: [queued.pop()] if queued else []
    assert journal.activate()['status'] == 'completed'
    expected = frozen['summary']['size'] + round(estimate_tokens([note]) * ratio)
    assert journal.last_ready()['checked'] == [100_000, expected]


class AfterTheFirstTool(Hook):
    """Changes the request once history holds a tool result or the summary of one, so a replay changes it alike."""

    def __init__(self, change):
        self.change = change

    def before_request(self, request):
        later = any(item['role'] == 'tool' or 'Short.' in str(item.get('content')) for item in request.messages)
        return self.change(request) if later else request


def scripted_turns():
    """One tool call, then an answer, each reported at twice the estimate; every summary succeeds."""
    turns = []
    def respond(messages, **options):
        if is_summary_request(messages):
            return answer('Short.', prompt_tokens=10, completion_tokens=1)
        turns.append(1)
        calls = [read_call()] if len(turns) == 1 else None
        return answer(None if calls else 'done', calls=calls, prompt_tokens=estimate_tokens(messages) * 2,
                      completion_tokens=1)
    return respond


def test_a_summary_for_what_hooks_added_resumes_at_the_size_a_hot_one_measures(tmp_path):
    def scenario(path, seen):
        added = AfterTheFirstTool(lambda request: replace(request, messages=[{'role': 'user', 'content': 'n' * 120_000},
                                                                            *request.messages]))
        journal = Journal(path, scripted_turns(), window=200_000, hooks=[added, seen])
        journal.admit('w' * 150_000)
        return journal
    hot, cold = hot_and_cold(tmp_path, scenario, "NEW.purpose='summary'")
    assert hot[0] == 'completed' and hot[2][1] < 80_000
    assert cold == hot


def test_a_summary_for_a_routed_request_resumes_against_the_window_it_was_made_for(tmp_path):
    """The agent's model lists no window, so the record holds a check without one until the route narrows it."""
    def scenario(path, seen):
        routed = AfterTheFirstTool(lambda request: replace(request, model='small'))
        journal = Journal(path, scripted_turns(), window=None, hooks=[routed, seen],
                          limits={'small': {'context_window': 40_000}})
        journal.admit('w' * 150_000)
        return journal
    hot, cold = hot_and_cold(tmp_path, scenario, "NEW.purpose='summary'")
    assert hot[0] == 'completed' and hot[2][0] == 40_000 and hot[5] == 40_000
    assert cold == hot


def test_a_failed_summary_for_a_routed_request_sends_what_a_hot_owner_sends(tmp_path):
    """The request stays as built, at its view's own window, once history holds a marker that window reads."""
    def scenario(path, seen, sent):
        turns, summaries, results = [], [], iter(['r' * 500_000, 'x' * 90_000])
        def respond(messages, model, **options):
            if is_summary_request(messages):
                summaries.append(1)
                if len(summaries) == 1:
                    return answer('Short.', prompt_tokens=10, completion_tokens=1)
                return answer('cut', finish='length', prompt_tokens=10, completion_tokens=1)
            turns.append(1)
            sent.append((model, messages))
            calls = [read_call(f'c{len(turns)}')] if len(turns) <= 2 else None
            return answer(None if calls else 'done', calls=calls, prompt_tokens=estimate_tokens(messages) * 3 // 2,
                          completion_tokens=1)
        class Late(Hook):
            def before_request(self, request):
                tools = sum(item['role'] == 'tool' for item in request.messages)
                return replace(request, model='small') if tools >= 2 else request
        read = Tool('read', 'Read', {'type': 'object', 'properties': {}}, lambda: next(results, 'short'),
                    max_result_bytes=2_000_000)
        journal = Journal(path, respond, window=None, hooks=[Late(), seen], tools=[read],
                          limits={'m': {'context_window': 200_000}, 'small': {'context_window': 40_000}})
        journal.admit('start ' * 100)
        return journal
    results = []
    for die in (False, True):
        path = tmp_path / ('cold' if die else 'hot')
        path.mkdir()
        seen, sent = Seen(), []
        journal = scenario(path, seen, sent)
        if die:
            with sqlite3.connect(journal.models.path) as db:  # the second summary, the one that is not kept
                db.execute("CREATE TABLE stops(n INTEGER)")
                db.execute("CREATE TRIGGER stop BEFORE UPDATE OF state ON model_steps WHEN NEW.state='known' AND "
                           "NEW.purpose='summary' AND (SELECT COUNT(*) FROM model_steps WHERE purpose='summary') = 2 "
                           "BEGIN SELECT RAISE(ABORT,'stopped'); END")
            with pytest.raises(sqlite3.IntegrityError, match='stopped'):
                journal.activate()
            with sqlite3.connect(journal.models.path) as db:
                db.execute('DROP TRIGGER stop')
            journal.models.recover_child(journal.children, journal.child,
                                         journal.children.get(journal.child)['input']['revision'],
                                         actor='host', reason='invocation ended')
        result = journal.activate()
        frame = journal.last_ready()
        results.append((result['status'], sent[-1], frame['checked'], frame['sizing']['measured_at'], seen.sizes[-1]))
    hot, cold = results
    assert hot[0] == 'completed' and hot[1][0] == 'small' and hot[3] == 200_000
    assert cold == hot


def test_a_failed_summary_for_what_hooks_added_resumes_at_the_size_a_hot_owner_knows(tmp_path):
    def scenario(path, seen):
        turns = []
        def respond(messages, **options):
            if is_summary_request(messages):
                return answer('cut', finish='length', prompt_tokens=10, completion_tokens=1)
            turns.append(1)
            calls = [read_call()] if len(turns) == 1 else None
            return answer(None if calls else 'done', calls=calls, prompt_tokens=estimate_tokens(messages) * 2,
                          completion_tokens=1)
        added = AfterTheFirstTool(lambda request: replace(request, messages=[{'role': 'user', 'content': 'n' * 120_000},
                                                                            *request.messages]))
        journal = Journal(path, respond, window=200_000, hooks=[added, seen])
        journal.admit('w' * 150_000)
        return journal
    hot, cold = hot_and_cold(tmp_path, scenario, "NEW.purpose='summary'")
    assert hot[0] == 'completed'
    # A cold owner builds that request once more; what it then knows is what a hot one knew all along.
    assert cold[:4] == hot[:4] and cold[5] == hot[5]


class Streaming(Agent):
    """A child that resumes through the streaming path, as an interactive host can."""

    def resume(self, session, **options):
        for event in self.resume_stream(session, **options):
            if event['type'] == 'done':
                return event['result']


def sse(*chunks):
    return iter([line for chunk in chunks for line in ('data: ' + json.dumps(chunk), '')] + ['data: [DONE]', ''])


def stream_answer(content=None, *, calls=None, **usage):
    delta = {'content': content, **({'tool_calls': [{'index': i, **c} for i, c in enumerate(calls)]} if calls else {})}
    finish = 'tool_calls' if calls else 'stop'
    return sse({'model': 'm', 'choices': [{'index': 0, 'delta': delta, 'finish_reason': finish}]},
               {'choices': [], 'usage': usage})


@pytest.mark.parametrize('error', [{'message': 'should not exceed max_num_tokens (60000)'},
                                   {'code': 400, 'message': 'maximum context length is 60000 tokens. '
                                                            'However, you requested about 70000 tokens'}],
                         ids=['no-code', 'code'])
def test_a_refusal_in_a_stream_is_known_and_summarized_as_the_same_body_sent_whole_is(tmp_path, error):
    def scenario(path, streaming):
        turns = []
        def whole(messages, **options):
            if is_summary_request(messages):
                return answer('Short.', prompt_tokens=10, completion_tokens=1)
            turns.append(1)
            if len(turns) == 1:
                return answer(None, calls=[read_call()], prompt_tokens=10, completion_tokens=1)
            if len(turns) == 2:
                return json.dumps({'error': error})
            return answer('done', prompt_tokens=10, completion_tokens=1)
        def streamed(messages, **options):
            turns.append(1)
            if len(turns) == 1:
                return stream_answer(calls=[read_call()], prompt_tokens=10, completion_tokens=1)
            if len(turns) == 2:
                return sse({'error': error})
            return stream_answer('done', prompt_tokens=10, completion_tokens=1)
        journal = Journal(path, whole, window=200_000)
        if streaming:
            journal.agent.__class__ = Streaming
            journal.agent.client = ScriptedClient(whole, stream=streamed)
        journal.admit('w' * 210_000)
        return journal
    outcomes = []
    for streaming in (False, True):
        path = tmp_path / str(streaming)
        path.mkdir()
        journal = scenario(path, streaming)
        result = journal.activate()
        outcomes.append((result['status'], [(step['purpose'], step['state'])
                                            for step in journal.models.steps(journal.children, journal.child)]))
    assert outcomes[0] == outcomes[1] == ('completed', [('generation', 'known'), ('generation', 'known'),
                                                        ('summary', 'known'), ('generation', 'known')])


def test_a_stream_that_stops_at_any_other_error_still_needs_recovery(tmp_path):
    """What happened to a dropped stream stays for the host to decide, so a transient failure is not made final."""
    def streamed(messages, **options):
        return sse({'error': {'message': 'upstream provider disconnected'}})
    journal = Journal(tmp_path, lambda **options: answer('unused'), window=200_000)
    journal.agent.__class__ = Streaming
    journal.agent.client = ScriptedClient(lambda **options: answer('unused'), stream=streamed)
    journal.admit('hello')
    assert journal.activate()['status'] == 'failed'
    assert [step['state'] for step in journal.models.steps(journal.children, journal.child)] == ['held']


def test_a_refusal_with_no_window_anywhere_is_summarized_without_the_prefix(tmp_path):
    """Nothing can say a prefix fits, and the request it would repeat was just refused."""
    turns, summaries = [], []
    def respond(messages, **options):
        if is_summary_request(messages):
            summaries.append(messages)
            return answer('Short.', prompt_tokens=10, completion_tokens=1)
        turns.append(1)
        if len(turns) == 1:
            return answer(None, calls=[read_call()], prompt_tokens=10, completion_tokens=1)
        if len(turns) == 2:
            raise status_error(400, 'maximum context length exceeded')
        return answer('done', prompt_tokens=10, completion_tokens=1)
    journal = Journal(tmp_path, respond, window=None)
    journal.agent.summarize_with_prefix = True
    journal.admit('w' * 150_000)
    assert journal.activate()['status'] == 'completed'
    assert len(summaries) == 1


@pytest.mark.parametrize('written', [None, 16_000, 8192, 8191, 4096])
def test_a_model_that_writes_little_keeps_the_prefix_form(written):
    """The floor keeps room for a summary in the window; what the model can write is another matter."""
    asked, turns = [], []
    def respond(messages, **options):
        last = messages[-1].get('content')
        if is_summary_request(messages) or last == PREFIX_INSTRUCTION:
            asked.append(('prefix' if last == PREFIX_INSTRUCTION else 'transcript', options.get('max_tokens')))
            return answer('Short.', prompt_tokens=10, completion_tokens=1)
        turns.append(1)
        calls = [read_call(f'c{len(turns)}')] if len(turns) <= 3 else None
        return answer(None if calls else 'ok', calls=calls, prompt_tokens=estimate_tokens(messages),
                      completion_tokens=1)
    read = Tool('read', 'Read', {'type': 'object', 'properties': {}}, lambda: 'r' * 300_000)
    limits = {'m': {'context_window': 200_000, **({'max_output': written} if written else {})}}
    agent = Agent(model='m', client=ScriptedClient(respond, limits=limits), tools=[read], system_prompt='',
                  compact_at=0.5, summarize_with_prefix=True)
    agent.run('first ' * 30_000, session=JSONSession(), max_turns=8)
    assert asked and asked[0] == ('prefix', min(written or 8192, 8192))


def test_a_cold_owner_tells_an_outage_from_a_window_that_changed():
    records, session = Records(), JSONSession()
    listed = [True]
    class Listed(Checkpointed):
        def limits(self, model):
            if not listed[0]:
                return ModelLimits(output=300)  # as a client with only `max_output` overridden answers an outage
            return ModelLimits(window=50_000, output=300)
    def make():
        answered = Listed(lambda **body: reply('ok', prompt_tokens=5, completion_tokens=1), records)
        return Agent(model='m', client=answered, compact_at=0.8)
    make().run('hello', session=session)
    listed[0] = False
    with pytest.raises(ConfigError, match='cannot revalidate'):
        make().run('again', session=reopened(session))


def test_a_refusal_inside_a_response_body_leaves_a_record_the_loader_accepts(tmp_path):
    """Its API error has no status, and a resumed overflow summary can raise that error again."""
    turns = []
    def respond(messages, **options):
        if is_summary_request(messages):
            return answer('Short.', prompt_tokens=10, completion_tokens=1)
        turns.append(1)
        if len(turns) == 1:
            return answer(None, calls=[read_call()], prompt_tokens=10, completion_tokens=1)
        if len(turns) == 2:
            return json.dumps({'error': {'message': 'should not exceed max_num_tokens (60000)'}})
        return answer('done', prompt_tokens=10, completion_tokens=1)
    journal = Journal(tmp_path, respond, window=200_000)
    journal.admit('w' * 210_000)
    journal.activate_until_stopped("NEW.purpose='summary'")
    frozen = [record['state'] for record in journal.models.controls(journal.children, journal.child)
              if record['state']['phase'] == 'summary'][-1]
    assert frozen['summary']['overflow']['cause']['status'] == 0
    assert journal.activate()['status'] == 'completed'


def test_a_summary_on_the_journals_asks_for_no_more_than_the_model_writes(tmp_path):
    """The journal's client stands in for the host's, so it has to report all of what that one knows."""
    asked = []
    turns = []
    def respond(messages, **options):
        if is_summary_request(messages):
            asked.append(options.get('max_tokens'))
            return answer('Short.', prompt_tokens=10, completion_tokens=1)
        turns.append(1)
        calls = [read_call()] if len(turns) == 1 else None
        return answer(None if calls else 'done', calls=calls, prompt_tokens=18_000, completion_tokens=1)
    journal = Journal(tmp_path, respond, window=None, limits={'m': {'context_window': 20_000, 'max_output': 700}})
    journal.admit('w' * 60_000)
    assert journal.activate()['status'] == 'completed'
    assert asked == [700]


def test_a_cold_owner_refuses_a_saved_window_that_changed():
    records, session = Records(), JSONSession()
    def make(window):
        client = Checkpointed(lambda **body: reply('ok', prompt_tokens=5, completion_tokens=1), records,
                              limits={'m': {'context_window': window, 'max_output': 300}})
        return Agent(model='m', client=client, compact_at=0.8)
    make(50_000).run('hello', session=session)
    assert records.saved['windows'] == {'m': 50_000}
    make(50_000).run('again', session=reopened(session))
    with pytest.raises(ConfigError, match='window changed'):
        make(40_000).run('again', session=reopened(session))


@pytest.mark.parametrize('checked', [[0, 5], [None, -1], [None], 'wide'])
def test_a_stored_check_is_refused_when_it_holds_no_size_or_no_usable_window(checked):
    records, session = Records(), JSONSession()
    agent_with(lambda **body: reply('ok', prompt_tokens=5, completion_tokens=1), records).run('hi', session=session)
    with pytest.raises(ValueError, match='invalid stored runtime control state'):
        check_control_state({**records.saved, 'checked': checked})


def test_a_summary_job_keeps_the_output_limit_that_capped_its_plan(tmp_path):
    """A capped plan differs from what the job plans alone, so a job without the limit refused its own freeze."""
    history = [{'role': 'user', 'content': 'old ' * 3000}, {'role': 'assistant', 'content': 'noted'}]
    estimate = estimate_tokens(history)
    asked = []
    def job_client(spec, stage):
        def respond(messages, model, **params):
            asked.append(params.get('max_tokens'))
            return reply('Short summary.', prompt_tokens=5, completion_tokens=5)
        return ScriptedClient(respond)
    foreground = ScriptedClient(lambda **body: reply('one', prompt_tokens=estimate * 5 // 2, completion_tokens=10),
                                limits={'m': {'context_window': estimate * 3, 'max_output': 300}})
    with SQLiteSession(tmp_path / 'source.sqlite') as source:
        source.add_items(history)
        with CompactionJobs(tmp_path / 'jobs', job_client, scope='lesson', target='fixture',
                            policy_version='v1', workers=1) as jobs:
            agent = Agent(model='m', client=foreground, compact_at=0.8, compact_while_running=True,
                          summary_driver=DurableSummaries(jobs))
            agent.run('next', session=source)
            assert agent.has_pending_compaction(source)
            jobs.wait(10)
            jobs.poll()
            jobs.wait(10)
            spec = jobs.jobs()[0]['state']['spec']
            assert spec['options']['output_limit'] == 300 and spec['plan']['max_tokens'] == 300
            assert spec['bodies']['transcript']['max_tokens'] == 300
            assert agent.apply_pending_compaction(source, wait=True)
        with CompactionJobs(tmp_path / 'jobs', job_client, scope='lesson', target='fixture',
                            policy_version='v1', workers=1) as later:  # reading a job checks its plan again
            assert later.jobs()[0]['state']['spec']['options']['output_limit'] == 300
    assert asked == [300]


@pytest.mark.parametrize('limit', [0, -1, 1.5, '300', True])
def test_an_output_limit_later_reads_would_refuse_is_refused_at_admission(tmp_path, limit):
    with SQLiteSession(tmp_path / 'source.sqlite') as source:
        source.add_items([{'role': 'user', 'content': 'old ' * 400}, {'role': 'assistant', 'content': 'done ' * 400},
                          {'role': 'user', 'content': 'next'}, {'role': 'assistant', 'content': 'ok'}])
        with CompactionJobs(tmp_path / 'jobs', lambda spec, stage: None, scope='lesson', target='fixture',
                            policy_version='v1', workers=1) as jobs:
            snapshot = source.get_items()
            plan = plan_compaction(snapshot, 2000)
            with pytest.raises(ValueError, match='output limit'):
                jobs.prepare_frozen('one', source, snapshot=snapshot, plan=plan, model='m', window=2000,
                                    output_limit=limit)
            assert jobs.jobs() == []


def test_budget_limits_spend_by_the_size_it_limits_the_window_by():
    """Reported at twice the estimate: by the estimate alone, the second request would be sent and overspend."""
    calls = []
    def respond(messages, **options):
        calls.append(1)
        estimate = estimate_tokens(messages) + estimate_tokens(options.get('tools') or [])
        return answer(None, calls=[read_call(f'c{len(calls)}')], prompt_tokens=estimate * 2, completion_tokens=1,
                      total_tokens=estimate * 2 + 1)
    read = Tool('read', 'Read', {'type': 'object', 'properties': {}}, lambda: 'r' * 30_000)
    agent = Agent(model='m', client=ScriptedClient(respond), tools=[read], context_window=10 ** 6,
                  hooks=[Budget(50_000)])
    with pytest.raises(TokenBudgetExceeded, match='token budget'):
        agent.run('w ' * 15_000, session=JSONSession())
    assert len(calls) == 1


def test_a_lone_surrogate_in_a_long_message_is_cut_like_any_other_text():
    text = json.loads('"\\ud83d"') + 'w ' * 45_000
    items = [{'role': 'user', 'content': text}, {'role': 'assistant', 'content': 'ok'},
             {'role': 'user', 'content': 'now'}, {'role': 'assistant', 'content': 'ok'}]
    plan = plan_compaction(items, 16_000)
    assert plan.omitted == 0 and 'bytes omitted' in plan.prompt[1]['content']
    assert '\ufffd' in plan.prompt[1]['content']  # half an emoji, which no request can carry
    json.dumps(plan.prompt).encode()  # the request can be sent


def test_a_prefix_counts_its_reply_by_the_report_and_what_came_after_by_the_ratio():
    """A tool batch, then a steering input that stays: the prefix repeats the request, its reply and the tool result."""
    summaries, turns, given, measured = [], [], [], {}
    def respond(messages, **options):
        if str(messages[-1].get('content') or '').startswith('Stop working'):
            summaries.append({'messages': messages, **options})
            return answer('Short.', prompt_tokens=10, completion_tokens=1)
        turns.append(1)
        estimate = estimate_tokens(messages) + estimate_tokens(options.get('tools') or [])
        if len(turns) == 1:
            measured.update(estimate=estimate, prompt=estimate * 3 // 4)
            return answer(None, calls=[read_call()], prompt_tokens=measured['prompt'], completion_tokens=1)
        return answer('done', prompt_tokens=estimate, completion_tokens=1)
    def inputs(phase):
        if phase == 'request' and turns and not given:
            given.append(1)
            return [{'role': 'input', 'content': 'steer: also check the footer', 'mode': 'steering',
                     'request_id': 's1', 'input_id': 1, 'journal_id': '0' * 32}]
        return []
    read = Tool('read', 'Read', {'type': 'object', 'properties': {}}, lambda: 'r' * 15_000)
    window = 20_000
    agent = Agent(model='m', tools=[read], client=ScriptedClient(respond), context_window=window, compact_at=0.6,
                  summarize_with_prefix=True)
    agent.run('w' * 36_000, session=JSONSession(), inputs=inputs, compact_after_run=False)
    summary = summaries[0]
    tail = summary['messages'][2:]  # past the request and its reply, which are reported
    assert [message['role'] for message in tail] == ['tool', 'user']
    reported = measured['prompt'] + 1
    expected = reported + round(estimate_tokens(tail) * (measured['prompt'] / measured['estimate']))
    assert summary['max_tokens'] == window - expected < 8192  # below the ceiling, so the cap shows the size


def test_a_request_with_no_usage_does_not_keep_the_last_ones_report():
    """A prefix is then judged by the estimate of all of it, here including a long reply the last report never saw."""
    turns, summaries, given = [], [], []
    def respond(messages, **options):
        if str(messages[-1].get('content') or '').startswith('Stop working'):
            summaries.append({'messages': messages, **options})
            return answer('Short.', prompt_tokens=10, completion_tokens=1)
        turns.append(1)
        estimate = estimate_tokens(messages) + estimate_tokens(options.get('tools') or [])
        if len(turns) == 1:
            return answer(None, calls=[read_call('c1')], prompt_tokens=estimate, completion_tokens=1)
        if len(turns) == 2:
            return answer('r' * 6000, calls=[read_call('c2')])  # reports nothing
        return answer('done', prompt_tokens=estimate, completion_tokens=1)
    def inputs(phase):
        if phase == 'request' and len(turns) == 2 and not given:
            given.append(1)
            return [{'role': 'input', 'content': 'steer: also check the footer', 'mode': 'steering',
                     'request_id': 's1', 'input_id': 1, 'journal_id': '0' * 32}]
        return []
    read = Tool('read', 'Read', {'type': 'object', 'properties': {}}, lambda: 'r' * 18_000)
    window = 24_000
    agent = Agent(model='m', tools=[read], client=ScriptedClient(respond), context_window=window, compact_at=0.5,
                  summarize_with_prefix=True)
    agent.run('w' * 6000, session=JSONSession(), inputs=inputs, compact_after_run=False)
    summary = summaries[0]
    whole = estimate_tokens(summary['messages']) + estimate_tokens(summary.get('tools') or [])
    assert summary['max_tokens'] == window - whole < 8192  # below the ceiling, so the cap shows the size
