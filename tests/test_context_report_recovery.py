"""What sizes a request survives a cold owner, and a summary job can check the plan it was judged with."""

from dataclasses import asdict, replace
import json
import sqlite3

import pytest

from agent import Agent, Hook, JSONSession, SQLiteSession, Tool
from agent.context.compaction import SUMMARY_PROMPT, estimate_tokens, plan_compaction, summary_output_limit
from agent.context.branches import BranchJournal
from agent.context.control import check_control_state
from agent.errors import ContextLimitExceeded, TokenBudgetExceeded, status_error
from agent.ext.background import DurableSummaries
from agent.ext.children import ChildDefinition, ChildJournal
from agent.ext.compaction_jobs import CompactionJobs
from agent.ext.durable import DurableSession
from agent.ext.model_steps import ModelJournal
from agent.ext.observability import Budget
from agent.ext.responses import ResponseJournal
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
    """The conversation as a later owner opens it, from a kind of Session that keeps no report across objects."""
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

    def __init__(self, path, respond, *, window, hooks=(), compact_at=0.8):
        read = Tool('read', 'Read', {'type': 'object', 'properties': {}}, lambda: 'short')
        self.agent = Agent(client=ScriptedClient(respond), model='m', tools=[read], hooks=list(hooks),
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
    """The sizes and the last prepared frame of one scenario, run through, and stopped at `stop` and resumed."""
    results = []
    for die in (False, True):
        path = tmp_path / ('cold' if die else 'hot')
        path.mkdir()
        seen = Seen()
        journal = scenario(path, seen)
        if die:
            journal.activate_until_stopped(stop)
        result = journal.activate()
        results.append((result['status'], seen.sizes[-1], journal.last_ready()['checked'], result.get('error')))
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


def test_a_failed_summary_from_the_running_thresholds_resumes_from_its_frozen_size(tmp_path):
    """Compaction while running, with no driver, waits at `wait_at` and summarizes on the foreground thread."""
    turns = []
    def respond(messages, **options):
        if is_summary_request(messages):
            return answer('cut', finish='length', prompt_tokens=10, completion_tokens=1)
        turns.append(1)
        if len(turns) == 1:
            return answer('r' * 200, calls=[read_call()], prompt_tokens=95_000, completion_tokens=5)
        return answer('done', prompt_tokens=95_100, completion_tokens=1)
    journal = Journal(tmp_path, respond, window=100_000)
    journal.agent.compact_while_running = True
    journal.admit('w' * 150_000)
    journal.activate_until_stopped("NEW.purpose='summary'")
    assert journal.activate()['status'] == 'completed'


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
    assert '\\ud83d' in plan.prompt[1]['content']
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
