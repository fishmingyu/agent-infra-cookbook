"""Cold control recovery retains frozen prefixes, fallback stages, exact model positions and current policy."""

import json
from hashlib import sha256
import sqlite3

import pytest

from agent import Agent, Hook, ScriptedClient, Tool
from agent.errors import APIConnectionError, APIStatusError, ContextLimitExceeded, status_error
from agent.ext.evaluation.budget import TokenLedger
from agent.ext.scheduling.children import ChildDefinition, ChildJournal
from agent.ext.long_running.durable import DurableSession
from agent.ext.recovery.model_steps import ModelJournal
from agent.ext.recovery.responses import ResponseJournal
from agent.messages import notice
from examples._offline import control_recovery_chat, model_step_chat


def install(path, calls, effects, *, hooks=(), controls=True, params=None, window=55_000, provider_window=None):
    ledger = TokenLedger(path / 'tokens.sqlite', 'root', 1_000_000)
    def dispatch(messages, **options):
        raw = control_recovery_chat(messages, **options)
        calls.append(json.loads(raw)['fixture_kind'])
        return raw
    def read_page(name):
        effects.append(name)
        return name + ': ' + 'w' * 30_000
    tool = Tool('read_page', 'Read a page', {'type': 'object', 'properties': {'name': {'type': 'string'}},
                'required': ['name']}, read_page)
    client = ScriptedClient(dispatch, windows={'fixture': provider_window, 'offline-control': provider_window},
                            on_attempt=ledger.observer('root', estimate=lambda body: 1))
    agent = Agent(client=client, model='fixture', tools=[tool], hooks=hooks, context_window=window,
                  compact_at=0.8, summarize_with_prefix=True)
    children = ChildJournal(path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                            replay_safe=True)], parent='root')
    responses = ResponseJournal(path / 'responses.sqlite', scope='root')
    models = ModelJournal(path / 'models.sqlite', responses, scope='root', runtime_control=controls, **(params or {}))
    return children, responses, models, ledger


def activate(models, children, child, **options):
    return models.activate_child(children, child, target='offline fixture', policy_version='v1', **options)


def stop_summary(models, ordinal=2):
    with sqlite3.connect(models.path) as db:
        db.execute("CREATE TRIGGER stop BEFORE UPDATE OF state ON model_steps "
                   f"WHEN NEW.state='known' AND NEW.purpose='summary' AND NEW.ordinal={ordinal} "
                   "BEGIN SELECT RAISE(ABORT,'summary write failed'); END")


def restart(models, children, child):
    with sqlite3.connect(models.path) as db:
        db.execute('DROP TRIGGER stop')
    return models.recover_child(children, child, children.get(child)['input']['revision'],
                                actor='host', reason='invocation ended')


def test_cold_transcript_fallback_reuses_known_output_without_resending_the_prefix(tmp_path):
    calls, effects = [], []
    children, responses, models, ledger = install(tmp_path, calls, effects)
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    stop_summary(models)
    with pytest.raises(sqlite3.IntegrityError, match='summary write failed') as caught:
        activate(models, children, child)
    assert calls == ['generation'] * 3 + ['prefix', 'transcript']
    assert effects == ['a', 'b', 'c']
    assert caught.value.run.compaction_usage == [{'prompt_tokens': 5, 'completion_tokens': 5, 'total_tokens': 10}]
    control = models.controls(children, child)[-1]
    assert control['state']['summary']['stage'] == 'transcript'
    assert control['state']['summary']['past_usage'] == caught.value.run.compaction_usage
    restart(models, children, child)
    children, responses, models, ledger = install(tmp_path, calls, effects)
    result = activate(models, children, child)
    assert result['status'] == 'completed' and result['answer'] == 'All three pages checked.'
    assert calls == ['generation'] * 3 + ['prefix', 'transcript', 'generation']
    assert effects == ['a', 'b', 'c'] and ledger.snapshot()['spent'] == 66_065
    assert len(models.steps(children, child)) == len(responses.attempts()) == 6
    assert result['compaction_usage'] == [{'prompt_tokens': 10, 'completion_tokens': 5, 'total_tokens': 15}]
    assert result['turns'] == 1 and result['usage'] == [
        {'prompt_tokens': 20_005, 'completion_tokens': 5, 'total_tokens': 20_010}]


def stop_history(models):
    """Fail the control write after the third batch commits, before a summary is decided."""
    with sqlite3.connect(models.path) as db:
        db.execute("CREATE TRIGGER stop BEFORE INSERT ON model_controls WHEN json_extract(NEW.state,'$.phase')='idle' "
                   "AND json_array_length(NEW.history)=7 BEGIN SELECT RAISE(ABORT,'control write failed'); END")


def test_restored_prefix_rechecks_current_context_without_serializing_its_secret(tmp_path):
    class Identity(Hook):
        def before_request(self, request):
            request.system = 'Actor: ' + request.context['actor']
            return request
    calls, effects = [], []
    children, _, models, _ = install(tmp_path, calls, effects, hooks=[Identity()])
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    stop_history(models)
    with pytest.raises(sqlite3.IntegrityError):
        activate(models, children, child, context={'actor': 'Alice', 'secret': 'never-store-this-context-secret'})
    assert calls == ['generation'] * 3
    assert 'never-store-this-context-secret' not in json.dumps(models.controls(children, child))
    restart(models, children, child)
    result = activate(models, children, child, context={'actor': 'Bob', 'secret': 'fresh-secret'})
    assert result['status'] == 'completed' and result['answer'] == 'All three pages checked.'
    assert calls == ['generation'] * 3 + ['transcript', 'generation']  # Alice's request is not resent


def test_frozen_prefix_continues_as_recorded_after_its_batch_changed_what_hooks_read(tmp_path):
    class Progress(Hook):
        def before_request(self, request):
            request.system += f'\nPages read: {len(effects)}'
            return request
    calls, effects = [], []
    children, responses, models, _ = install(tmp_path, calls, effects, hooks=[Progress()])
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    stop_summary(models, 1)
    with pytest.raises(sqlite3.IntegrityError):
        activate(models, children, child)
    assert calls == ['generation'] * 3 + ['prefix']
    assert 'Pages read: 2' in json.dumps(models.controls(children, child)[-1]['state']['summary']['prefix'])
    restart(models, children, child)
    children, responses, models, _ = install(tmp_path, calls, effects, hooks=[Progress()])
    result = activate(models, children, child)
    assert result['status'] == 'completed' and result['answer'] == 'All three pages checked.'
    assert calls == ['generation'] * 3 + ['prefix', 'transcript', 'generation']  # the known prefix reply is reused
    assert effects == ['a', 'b', 'c'] and len(models.steps(children, child)) == len(responses.attempts()) == 6


class Actor(Hook):
    """Name the current run context's actor in the system prompt."""

    def before_request(self, request):
        request.system = 'Actor: ' + request.context['actor']
        return request


def stop_before(models, table, condition, message):
    with sqlite3.connect(models.path) as db:
        db.execute(f"CREATE TRIGGER stop BEFORE INSERT ON {table} WHEN {condition} "
                   f"BEGIN SELECT RAISE(ABORT,'{message}'); END")


def test_a_prefix_stopped_before_its_model_step_is_rebuilt_for_the_current_actor(tmp_path):
    calls, effects = [], []
    children, _, models, _ = install(tmp_path, calls, effects, hooks=[Actor()])
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    stop_before(models, 'model_steps', "NEW.purpose='summary'", 'summary admission failed')
    with pytest.raises(sqlite3.IntegrityError, match='summary admission failed'):
        activate(models, children, child, context={'actor': 'Alice'})
    assert calls == ['generation'] * 3
    frozen = models.controls(children, child)[-1]  # the prefix is saved, but no model step fixed its body
    assert frozen['state']['summary']['stage'] == 'prefix' and frozen['step'] is None
    restart(models, children, child)
    result = activate(models, children, child, context={'actor': 'Bob'})
    assert result['status'] == 'completed' and result['answer'] == 'All three pages checked.'
    assert calls == ['generation'] * 3 + ['transcript', 'generation']  # Alice's request is never sent
    assert not any('Actor: Alice' in json.dumps(step['request']) for step in models.steps(children, child)[3:])


def test_a_frozen_prefix_continues_as_recorded_for_another_actor(tmp_path):
    calls, effects = [], []
    children, _, models, _ = install(tmp_path, calls, effects, hooks=[Actor()])
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    stop_summary(models, 1)
    with pytest.raises(sqlite3.IntegrityError, match='summary write failed'):
        activate(models, children, child, context={'actor': 'Alice'})
    assert calls == ['generation'] * 3 + ['prefix']
    restart(models, children, child)
    result = activate(models, children, child, context={'actor': 'Bob'})
    assert result['status'] == 'completed' and result['answer'] == 'All three pages checked.'
    assert calls == ['generation'] * 3 + ['prefix', 'transcript', 'generation']  # the known prefix reply is reused
    steps = models.steps(children, child)
    assert [step['purpose'] for step in steps] == ['generation'] * 3 + ['summary'] * 2 + ['generation']
    assert 'Actor: Alice' in json.dumps(steps[3]['request']) and 'Actor: Bob' in json.dumps(steps[-1]['request'])


def test_a_frozen_prefix_keeps_its_step_when_a_resumed_run_stops_before_reusing_it(tmp_path):
    calls, effects = [], []
    children, _, models, _ = install(tmp_path, calls, effects, hooks=[Actor()])
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    stop_summary(models, 1)
    with pytest.raises(sqlite3.IntegrityError):
        activate(models, children, child, context={'actor': 'Alice'})
    restart(models, children, child)
    # The resumed run saves the prefix stage again, then stops before its step's own control record.
    stop_before(models, 'model_controls', 'NEW.step IS NOT NULL AND '
                '(SELECT COUNT(*) FROM model_controls WHERE step=NEW.step) > 0', 'control write failed')
    with pytest.raises(sqlite3.IntegrityError, match='control write failed'):
        activate(models, children, child, context={'actor': 'Alice'})
    assert models.controls(children, child)[-1]['step'] is None
    restart(models, children, child)
    result = activate(models, children, child, context={'actor': 'Bob'})
    assert result['status'] == 'completed' and result['answer'] == 'All three pages checked.'
    assert calls == ['generation'] * 3 + ['prefix', 'transcript', 'generation']  # the known prefix reply is reused


def test_a_frozen_prefix_whose_reply_is_unknown_is_sent_with_its_recorded_body(tmp_path):
    calls, effects = [], []
    children, _, models, _ = install(tmp_path, calls, effects, hooks=[Actor()])
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    # The prefix step is admitted and fixes its body, but its first attempt never starts.
    stop_before(models, 'model_attempts', "(SELECT purpose FROM model_steps WHERE id=NEW.step)='summary'",
                'summary attempt failed')
    with pytest.raises(sqlite3.IntegrityError, match='summary attempt failed'):
        activate(models, children, child, context={'actor': 'Alice'})
    assert calls == ['generation'] * 3
    restart(models, children, child)
    result = activate(models, children, child, context={'actor': 'Bob'})
    assert result['status'] == 'completed' and result['answer'] == 'All three pages checked.'
    assert calls == ['generation'] * 3 + ['prefix', 'transcript', 'generation']
    prefix = models.steps(children, child)[3]
    assert prefix['purpose'] == 'summary' and 'Actor: Alice' in json.dumps(prefix['request'])


def test_runtime_capture_cannot_be_disabled_or_added_after_the_request_started(tmp_path):
    for original in (False, True):
        path = tmp_path / str(original)
        path.mkdir()
        calls, effects = [], []
        children, _, models, _ = install(path, calls, effects, controls=original)
        child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
        stop_summary(models, 1)
        with pytest.raises(sqlite3.IntegrityError): activate(models, children, child)
        restart(models, children, child)
        children, _, models, _ = install(path, calls, effects, controls=not original)
        result = activate(models, children, child)
        assert result['status'] == 'failed'
        assert ('cannot be disabled' if original else 'before the first model request') in result['error']
        assert calls == ['generation'] * 3 + ['prefix']


@pytest.mark.parametrize('boundary', ['dispatch', 'response', 'history'])
def test_real_control_storage_failures_preserve_publication_and_exact_model_position(tmp_path, boundary):
    calls, effects = [], []
    children, responses, models, ledger = install(tmp_path, calls, effects)
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    condition = {'dispatch': 'NEW.step IS NOT NULL',
                 'response': "json_extract(NEW.state,'$.phase')='received'",
                 'history': "json_extract(NEW.state,'$.phase')='idle' AND json_array_length(NEW.history)=7"}[boundary]
    with sqlite3.connect(models.path) as db:
        db.execute('CREATE TRIGGER stop BEFORE INSERT ON model_controls WHEN ' + condition +
                   " BEGIN SELECT RAISE(ABORT,'control write failed'); END")
    with pytest.raises(sqlite3.IntegrityError, match='control write failed') as caught:
        activate(models, children, child)
    expected = {'dispatch': (0, 0, 1), 'response': (1, 0, 1), 'history': (3, 3, 7)}[boundary]
    assert (len(calls), len(effects), len(caught.value.run.messages)) == expected
    if boundary == 'dispatch':
        assert models.steps(children, child) == responses.attempts() == []
        assert ledger.snapshot()['spent'] == 0
    if boundary == 'history':
        assert [item['role'] for item in caught.value.run.messages] == ['user', *['assistant', 'tool'] * 3]
        latest = models.controls(children, child)[-1]
        assert latest['state']['phase'] == 'received' and latest['state']['has_response']
        assert latest['state']['reported']['total_tokens'] == 30_010
        assert len(latest['history']) == 5
    restart(models, children, child)
    children, responses, models, ledger = install(tmp_path, calls, effects)
    result = activate(models, children, child)
    assert result['status'] == 'completed' and result['answer'] == 'All three pages checked.'
    assert calls == ['generation'] * 3 + ['prefix', 'transcript', 'generation']
    assert effects == ['a', 'b', 'c'] and ledger.snapshot()['spent'] == 66_065


def test_prepared_generation_defers_inbox_and_input_selection_until_its_known_proposal_is_consumed(tmp_path):
    calls, effects, selections = [], [], []
    children, _, models, _ = install(tmp_path, calls, effects)
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    with sqlite3.connect(models.path) as db:
        db.execute("CREATE TRIGGER stop BEFORE UPDATE OF state ON model_steps "
                   "WHEN NEW.state='known' BEGIN SELECT RAISE(ABORT,'stop before delivery'); END")
    with pytest.raises(sqlite3.IntegrityError): activate(models, children, child)
    assert calls == ['generation'] and not effects
    restart(models, children, child)
    queued = [notice('Fresh evidence arrived after the original request')]
    def incoming():
        selections.append(('inbox', len(effects)))
        return [queued.pop()] if queued else []
    def inputs(phase):
        selections.append((phase, len(effects)))
        return []
    children.definitions['reader'].agent.inbox = incoming
    result = activate(models, children, child, inputs=inputs)
    assert result['status'] == 'completed'
    assert selections[0] == ('request', 1) and selections[1] == ('inbox', 1)
    assert calls == ['generation'] * 3 + ['prefix', 'transcript', 'generation']
    assert effects == ['a', 'b', 'c'] and not queued
    assert sum(item['role'] == 'notice' for item in result['messages']) == 1


def test_a_notice_can_extend_a_frozen_summary_without_losing_its_phase_or_occurrence(tmp_path):
    calls, effects = [], []
    children, _, models, _ = install(tmp_path, calls, effects)
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    stop_summary(models)
    with pytest.raises(sqlite3.IntegrityError): activate(models, children, child)
    restart(models, children, child)
    queued = [notice('A fresh note must remain after the summary')]
    children.definitions['reader'].agent.inbox = lambda: [queued.pop()] if queued else []
    result = activate(models, children, child)
    assert result['status'] == 'completed' and calls.count('prefix') == calls.count('transcript') == 1
    marker = next(item for item in result['messages'] if item['role'] == 'compaction')
    assert marker['added'] == 1
    frames = models.controls(children, child)
    assert any(frame['state']['phase'] == 'summary' and frame['state']['summary']['stage'] == 'transcript'
               and frame['history'][-1]['role'] == 'notice' for frame in frames)
    final = models.steps(children, child)[-1]
    assert any(item['content'].endswith('A fresh note must remain after the summary')
               for item in final['request']['messages'] if isinstance(item.get('content'), str))


def test_a_newer_committed_marker_supersedes_the_frozen_summary_without_replaying_it(tmp_path, monkeypatch):
    calls, effects, current, manual_calls = [], [], [], []
    children, _, models, _ = install(tmp_path, calls, effects)
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    stop_summary(models)
    with pytest.raises(sqlite3.IntegrityError): activate(models, children, child)
    restart(models, children, child)
    original = models.control_store.checkpoint
    def checkpoint(owner, config):
        current.append(owner.session)
        return original(owner, config)
    monkeypatch.setattr(models.control_store, 'checkpoint', checkpoint)
    def incoming():
        if manual_calls:
            return []
        def summary(**options):
            manual_calls.append('manual')
            return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': 'The newer host summary.'},
                                           'finish_reason': 'stop'}]})
        assert children.definitions['reader'].agent.compact(current[-1], client=ScriptedClient(summary))
        return []
    children.definitions['reader'].agent.inbox = incoming
    result = activate(models, children, child)
    assert result['status'] == 'completed' and manual_calls == ['manual']
    markers = [item for item in result['messages'] if item['role'] == 'compaction']
    assert len(markers) == 1 and markers[0]['summary'] == 'The newer host summary.'
    assert result['compaction_usage'] == [] and calls.count('prefix') == calls.count('transcript') == 1


def test_changed_provider_window_is_rechecked_before_restoring_a_saved_control_decision(tmp_path):
    calls, effects = [], []
    children, _, models, _ = install(tmp_path, calls, effects, window=None, provider_window=55_000)
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    stop_summary(models, 1)
    with pytest.raises(sqlite3.IntegrityError): activate(models, children, child)
    restart(models, children, child)
    children, _, models, _ = install(tmp_path, calls, effects, window=None, provider_window=45_000)
    result = activate(models, children, child)
    assert result['status'] == 'failed' and 'context window changed' in result['error']
    assert calls == ['generation'] * 3 + ['prefix']


@pytest.mark.parametrize('corruption', ['version', 'summary'])
def test_control_records_reject_corrupt_file_state_before_runtime_reuse(tmp_path, corruption):
    calls, effects = [], []
    children, _, models, _ = install(tmp_path, calls, effects)
    child = children.admit('one', 'reader', 'Read pages a, b and c')['id']
    stop_summary(models, 1)
    with pytest.raises(sqlite3.IntegrityError): activate(models, children, child)
    restart(models, children, child)
    with sqlite3.connect(models.path) as db:
        row = db.execute('SELECT owner,sequence,state FROM model_controls ORDER BY sequence DESC LIMIT 1').fetchone()
        state = json.loads(row[2])
        if corruption == 'version': state['version'] = True
        else: state['summary'] = None
        encoded = json.dumps(state)
        db.execute('UPDATE model_controls SET state=?,state_digest=? WHERE owner=? AND sequence=?',
                   (encoded, sha256(encoded.encode()).hexdigest(), row[0], row[1]))
    with pytest.raises(ValueError, match='invalid stored runtime control'):
        models.controls(children, child)
    result = activate(models, children, child)
    assert result['status'] == 'failed' and 'invalid stored runtime control' in result['error']
    assert calls == ['generation'] * 3 + ['prefix']


def test_changed_prepared_request_is_held_before_recheck_can_compact_and_create_a_different_point(tmp_path):
    calls = []
    class CurrentPolicy(Hook):
        def before_request(self, request):
            if request.context:
                request.system = 'new ' * 300
            return request
    def reply(messages, **options):
        calls.append('model')
        return json.dumps({'choices': [{'message': {'role': 'assistant',
            'content': 'answer ' * 130 if len(calls) == 1 else 'done'}, 'finish_reason': 'stop'}],
            'usage': {'total_tokens': 7}})
    agent = Agent(client=ScriptedClient(reply), model='fixture', compact_at=0.8,
                  context_window=1000, hooks=[CurrentPolicy()])
    children = ChildJournal(tmp_path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                            replay_safe=True)], parent='root')
    responses = ResponseJournal(tmp_path / 'responses.sqlite', scope='root')
    models = ModelJournal(tmp_path / 'models.sqlite', responses, scope='root', runtime_control=True)
    child = children.admit('one', 'reader', 'old ' * 80)['id']
    assert activate(models, children, child)['status'] == 'completed'
    children.send(child, 'two', 'Next question')
    with sqlite3.connect(models.path) as db:
        db.execute("CREATE TRIGGER stop BEFORE UPDATE OF state ON model_steps "
                   "WHEN NEW.state='known' BEGIN SELECT RAISE(ABORT,'stop before delivery'); END")
    with pytest.raises(sqlite3.IntegrityError): activate(models, children, child)
    restart(models, children, child)
    result = activate(models, children, child, context={'changed': True})
    assert result['status'] == 'failed' and 'prepared model request changed' in result['error']
    assert calls == ['model', 'model'] and len(responses.attempts()) == 2
    assert len(models.steps(children, child)) == 2


def test_partial_stream_metadata_keeps_its_usage_and_the_previous_answered_model_separate(tmp_path):
    calls, effects = [], []
    class StreamingAgent(Agent):
        def resume(self, session, **options):
            for event in self.resume_stream(session, **options):
                if event['type'] == 'done':
                    return event['result']
    def stream(**options):
        calls.append('model')
        if len(calls) == 1:
            chunks = [{'model': 'complete-model', 'choices': [{'index': 0, 'delta': {'tool_calls': [
                {'index': 0, 'id': 'measure-1', 'type': 'function',
                 'function': {'name': 'measure', 'arguments': '{}'}}]}, 'finish_reason': 'tool_calls'}]},
                {'choices': [], 'usage': {'prompt_tokens': 3, 'completion_tokens': 4, 'total_tokens': 7}}]
        else:
            chunks = [{'model': 'uncompleted-model', 'choices': [{'index': 0, 'delta': {'content': 'partial'}}],
                       'usage': {'prompt_tokens': 4, 'completion_tokens': 9, 'total_tokens': 13}}]
        lines = [line for chunk in chunks for line in ('data: ' + json.dumps(chunk), '')]
        return iter(lines + (['data: [DONE]', ''] if len(calls) == 1 else []))
    agent = StreamingAgent(client=ScriptedClient(model_step_chat, stream=stream), model='fixture', compact_at=None,
                           tools=[Tool('measure', 'Measure', {}, lambda: effects.append('read') or {'samples': 42})])
    children = ChildJournal(tmp_path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                            replay_safe=True)], parent='root')
    responses = ResponseJournal(tmp_path / 'responses.sqlite', scope='root')
    models = ModelJournal(tmp_path / 'models.sqlite', responses, scope='root', runtime_control=True)
    child = children.admit('one', 'reader', 'Measure')['id']
    result = activate(models, children, child)
    assert result['status'] == 'failed' and result['models'] == ['complete-model']
    assert result['usage'] == [{'prompt_tokens': 3, 'completion_tokens': 4, 'total_tokens': 7},
                               {'prompt_tokens': 4, 'completion_tokens': 9, 'total_tokens': 13}]
    state = models.controls(children, child)[-1]['state']
    assert state['phase'] == 'received' and state['has_response']
    assert state['reported']['total_tokens'] == 13 and state['answered_model'] == 'complete-model'
    assert models.steps(children, child)[-1]['state'] == 'held'
    children.retry(child, children.get(child)['input']['revision'], actor='host', reason='invocation ended')
    blocked = activate(models, children, child)
    assert blocked['status'] == 'failed' and calls == ['model', 'model'] and effects == ['read']


def test_unhelpful_summary_decision_survives_into_a_later_tool_batch_without_another_summary(tmp_path):
    calls, effects = [], []
    def dispatch(messages, **options):
        raw = json.loads(control_recovery_chat(messages, **options)) if (
            messages[-1].get('tool_call_id') != 'd') else {
                'model': 'offline-control', 'fixture_kind': 'generation', 'choices': [
                    {'message': {'role': 'assistant', 'content': 'Four pages checked.'}, 'finish_reason': 'stop'}],
                'usage': {'total_tokens': 7}}
        calls.append(raw['fixture_kind'])
        if raw['fixture_kind'] == 'transcript':
            raw['choices'][0]['message']['content'] = 'w ' * 50_000
        if raw['fixture_kind'] == 'generation' and messages[-1].get('tool_call_id') == 'c':
            raw['choices'][0] = {'message': {'role': 'assistant', 'content': None, 'tool_calls': [
                {'id': 'd', 'type': 'function', 'function': {'name': 'read_page', 'arguments': '{"name":"d"}'}}]},
                'finish_reason': 'tool_calls'}
            raw['usage'] = {'prompt_tokens': 45_000, 'completion_tokens': 10, 'total_tokens': 45_010}
        return json.dumps(raw)
    page = Tool('read_page', 'Read a page', {'type': 'object', 'properties': {'name': {'type': 'string'}},
                'required': ['name']}, lambda name: effects.append(name) or name + ': ' + 'w' * 30_000)
    agent = Agent(client=ScriptedClient(dispatch), model='fixture', tools=[page], compact_at=0.8,
                  context_window=55_000, summarize_with_prefix=True)
    children = ChildJournal(tmp_path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                            replay_safe=True)], parent='root')
    responses = ResponseJournal(tmp_path / 'responses.sqlite', scope='root')
    models = ModelJournal(tmp_path / 'models.sqlite', responses, scope='root', runtime_control=True)
    child = children.admit('one', 'reader', 'Read pages')['id']
    with sqlite3.connect(models.path) as db:
        db.execute("CREATE TRIGGER stop BEFORE UPDATE OF state ON model_steps "
                   "WHEN NEW.state='known' AND NEW.purpose='generation' "
                   "AND json_extract(NEW.request,'$.messages[#-1].tool_call_id')='c' "
                   "BEGIN SELECT RAISE(ABORT,'prepared page d'); END")
    with pytest.raises(sqlite3.IntegrityError): activate(models, children, child)
    assert models.controls(children, child)[-1]['state']['gave_up'] == [55_000]
    restart(models, children, child)
    result = activate(models, children, child)
    assert result['status'] == 'completed' and result['answer'] == 'Four pages checked.'
    assert calls == ['generation'] * 3 + ['prefix', 'transcript', 'generation', 'generation']
    assert effects == ['a', 'b', 'c', 'd']


def test_control_occurrence_restore_cannot_reset_a_frozen_physical_attempt_limit(tmp_path):
    calls = []
    def fail(**options):
        calls.append('model')
        raise APIConnectionError('fixture output was lost')
    agent = Agent(client=ScriptedClient(fail), model='fixture', compact_at=None)
    children = ChildJournal(tmp_path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                            replay_safe=True)], parent='root')
    responses = ResponseJournal(tmp_path / 'responses.sqlite', scope='root')
    models = ModelJournal(tmp_path / 'models.sqlite', responses, scope='root', runtime_control=True, max_attempts=1)
    child = children.admit('one', 'reader', 'Count')['id']
    failed = activate(models, children, child, replay_safe_models=True)
    assert failed['status'] == 'failed'
    [step] = models.steps(children, child)
    recovered = models.recover(step['id'], step['revision'], actor='host', reason='invocation ended',
                               replay_safe_models=True)
    assert recovered['state'] == 'held'
    with pytest.raises(ValueError, match='attempt limit'):
        models.retry(step['id'], recovered['revision'], actor='host', reason='cannot reset the limit')
    children.retry(child, children.get(child)['input']['revision'], actor='host', reason='invocation ended')
    blocked = activate(models, children, child, replay_safe_models=True)
    assert blocked['status'] == 'failed' and calls == ['model']
    assert len(models.steps(children, child)) == len(responses.attempts()) == 1


def test_remaining_input_turn_budget_survives_a_history_commit_followed_by_control_failure(tmp_path):
    calls, effects = [], []
    def reply(**options):
        calls.append('model')
        return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': None, 'tool_calls': [
            {'id': str(len(calls)), 'type': 'function', 'function': {'name': 'measure', 'arguments': '{}'}}]},
            'finish_reason': 'tool_calls'}], 'usage': {'total_tokens': 7}})
    agent = Agent(client=ScriptedClient(reply), model='fixture', compact_at=None,
                  tools=[Tool('measure', 'Measure', {}, lambda: effects.append('read') or '42')])
    children = ChildJournal(tmp_path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                            replay_safe=True)], parent='root', max_turns=2)
    responses = ResponseJournal(tmp_path / 'responses.sqlite', scope='root')
    models = ModelJournal(tmp_path / 'models.sqlite', responses, scope='root', runtime_control=True)
    child = children.admit('one', 'reader', 'Measure')['id']
    with sqlite3.connect(models.path) as db:
        db.execute("CREATE TRIGGER stop BEFORE INSERT ON model_controls "
                   "WHEN json_extract(NEW.state,'$.phase')='idle' AND json_array_length(NEW.history)=3 "
                   "BEGIN SELECT RAISE(ABORT,'history control failed'); END")
    with pytest.raises(sqlite3.IntegrityError): activate(models, children, child)
    assert calls == ['model'] and effects == ['read']
    restart(models, children, child)
    result = activate(models, children, child)
    assert result['status'] == 'failed' and 'MaxTurnsExceeded' in result['error']
    assert calls == ['model', 'model'] and effects == ['read']
    assert models.controls(children, child)[-1]['state']['logical_turn'] == 2
    children.retry(child, children.get(child)['input']['revision'], actor='host', reason='invocation ended')
    blocked = activate(models, children, child)
    assert blocked['status'] == 'failed' and calls == ['model', 'model'] and effects == ['read']


def test_a_committed_rejected_answer_does_not_reset_the_input_request_budget_on_host_retry(tmp_path):
    calls = []
    def reply(**options):
        calls.append('model')
        return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': 'wrong'},
                                       'finish_reason': 'stop'}], 'usage': {'total_tokens': 7}})
    agent = Agent(client=ScriptedClient(reply), model='fixture', compact_at=None)
    children = ChildJournal(tmp_path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                            replay_safe=True)], parent='root', max_turns=1)
    responses = ResponseJournal(tmp_path / 'responses.sqlite', scope='root')
    models = ModelJournal(tmp_path / 'models.sqlite', responses, scope='root', runtime_control=True)
    child = children.admit('one', 'reader', 'Return structured data')['id']
    schema = {'type': 'object', 'properties': {'count': {'type': 'integer'}}, 'required': ['count']}
    first = activate(models, children, child, output_schema=schema)
    assert first['status'] == 'failed' and 'MaxTurnsExceeded' in first['error']
    children.retry(child, children.get(child)['input']['revision'], actor='host', reason='invocation ended')
    second = activate(models, children, child, output_schema=schema)
    assert second['status'] == 'failed' and 'MaxTurnsExceeded' in second['error']
    assert calls == ['model'] and second['usage'] == []


@pytest.mark.parametrize('boundary', ['pending', 'published'])
def test_plain_child_work_cannot_enable_control_late(tmp_path, monkeypatch, boundary):
    calls, effects = [], []
    class Stop(BaseException):
        pass
    def reply(**options):
        calls.append('model')
        return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': None, 'tool_calls': [
            {'id': 'read', 'type': 'function', 'function': {'name': 'measure', 'arguments': '{}'}}]},
            'finish_reason': 'tool_calls'}]})
    def measure():
        effects.append('read')
        if boundary == 'pending':
            raise Stop()
        return '42'
    original = DurableSession.add_items
    def publish(session, batch):
        original(session, batch)
        if boundary == 'published' and batch[-1]['role'] == 'tool':
            raise Stop()
    monkeypatch.setattr(DurableSession, 'add_items', publish)
    agent = Agent(client=ScriptedClient(reply), model='fixture', compact_at=None,
                  tools=[Tool('measure', 'Measure', {}, measure)])
    children = ChildJournal(tmp_path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                            replay_safe=True)], parent='root', max_turns=2)
    child = children.admit('one', 'reader', 'Measure')['id']
    with pytest.raises(Stop): children.activate(child)
    monkeypatch.setattr(DurableSession, 'add_items', original)
    responses = ResponseJournal(tmp_path / 'responses.sqlite', scope='root')
    models = ModelJournal(tmp_path / 'models.sqlite', responses, scope='root', runtime_control=True)
    models.recover_child(children, child, children.get(child)['input']['revision'],
                         actor='host', reason='owner stopped')
    result = activate(models, children, child)
    assert result['status'] == 'failed' and 'before the first model request' in result['error']
    assert calls == ['model'] and effects == ['read']
    assert models.steps(children, child) == models.controls(children, child) == []


def test_child_idle_followup_stays_queued_until_it_has_its_own_accepted_input(tmp_path):
    calls, selections, queued = [], [], ['second question']
    def reply(messages, **options):
        prompt = next(m['content'] for m in reversed(messages) if m['role'] == 'user')
        calls.append(prompt)
        answer = 'second answer' if prompt == 'second question' else 'first answer'
        return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': answer},
                                       'finish_reason': 'stop'}]})
    def inputs(phase):
        selections.append(phase)
        if phase == 'idle' and queued:
            return [{'role': 'user', 'content': queued.pop()}]
        return []
    agent = Agent(client=ScriptedClient(reply), model='fixture', compact_at=None)
    children = ChildJournal(tmp_path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                            replay_safe=True)], parent='root')
    responses = ResponseJournal(tmp_path / 'responses.sqlite', scope='root')
    models = ModelJournal(tmp_path / 'models.sqlite', responses, scope='root', runtime_control=True)
    child = children.admit('one', 'reader', 'first question')['id']
    with sqlite3.connect(children.path) as db:
        db.execute("CREATE TRIGGER stop BEFORE UPDATE OF status ON child_inputs "
                   "WHEN NEW.status='completed' BEGIN SELECT RAISE(ABORT,'outcome failed'); END")
    with pytest.raises(sqlite3.IntegrityError) as caught:
        activate(models, children, child, inputs=inputs)
    assert caught.value.run.content == 'first answer' and queued == ['second question']
    assert selections == ['request'] and calls == ['first question']
    with sqlite3.connect(children.path) as db:
        db.execute('DROP TRIGGER stop')
    recovered = models.recover_child(children, child, children.get(child)['input']['revision'],
                                     actor='host', reason='invocation ended')
    assert recovered['status'] == 'completed' and children.outcomes(child)[-1]['answer'] == 'first answer'
    children.send(child, 'two', queued.pop())
    assert activate(models, children, child)['answer'] == 'second answer'
    assert calls == ['first question', 'second question']


def test_child_request_steering_still_joins_the_same_input_before_the_model(tmp_path):
    calls, selected = [], []
    def reply(messages, **options):
        calls.append(messages)
        return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': 'brief answer'},
                                       'finish_reason': 'stop'}]})
    def steering(phase):
        assert phase == 'request'
        selected.append(phase)
        return [notice('Use a brief answer')]
    agent = Agent(client=ScriptedClient(reply), model='fixture', compact_at=None)
    children = ChildJournal(tmp_path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                            replay_safe=True)], parent='root')
    child = children.admit('one', 'reader', 'Question')['id']
    result = children.activate(child, inputs=steering)
    assert result['answer'] == 'brief answer' and selected == ['request']
    assert len(calls) == 1 and len(calls[0]) == 2
    assert [item['role'] for item in result['messages']] == ['user', 'notice', 'assistant']


@pytest.mark.parametrize('helpful', [True, False])
def test_cold_overflow_summary_preserves_the_original_turn_request_and_failure(tmp_path, helpful):
    from agent.context.compaction import SUMMARY_PROMPT
    calls, errors = [], []
    class ObservedAgent(Agent):
        def resume(self, session, **options):
            try:
                return super().resume(session, **options)
            except ContextLimitExceeded as error:
                errors.append(error)
                raise
    def reply(messages, **options):
        summary = messages[0] == {'role': 'system', 'content': SUMMARY_PROMPT}
        calls.append('summary' if summary else 'generation')
        if len(calls) == 2:
            raise status_error(400, 'maximum context length is 1000 tokens. '
                               'However, you requested about 1500 tokens')
        summary_text = 'Short evidence.' if helpful else 'Unhelpful evidence ' * 2000
        content = 'Old evidence ' * 120 if len(calls) == 1 else summary_text if summary else 'Recovered answer.'
        return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': content},
                                       'finish_reason': 'stop'}], 'usage': {'total_tokens': 7}})
    def install():
        agent = ObservedAgent(client=ScriptedClient(reply), model='fixture', system_prompt='Read carefully.',
                              context_window=5000, compact_at=0.8)
        children = ChildJournal(tmp_path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                                replay_safe=True)], parent='root', max_turns=1)
        responses = ResponseJournal(tmp_path / 'responses.sqlite', scope='root')
        models = ModelJournal(tmp_path / 'models.sqlite', responses, scope='root', runtime_control=True)
        return children, responses, models
    children, responses, models = install()
    child = children.admit('one', 'reader', 'Collect old evidence')['id']
    assert activate(models, children, child)['status'] == 'completed'
    children.send(child, 'two', 'Use the evidence')
    stop_summary(models, 1)
    with pytest.raises(sqlite3.IntegrityError): activate(models, children, child)
    assert calls == ['generation', 'generation', 'summary']
    state = models.controls(children, child)[-1]['state']
    assert state['summary']['source'] == 'overflow' and state['logical_turn'] == 1 and state['turn_open']
    restart(models, children, child)
    children, responses, models = install()
    result = activate(models, children, child)
    if not helpful:
        assert result['status'] == 'failed' and 'ContextLimitExceeded' in result['error']
        assert calls == ['generation', 'generation', 'summary'] and len(responses.attempts()) == 3
        assert result['usage'] == [] and result['compaction_usage'] == [{'total_tokens': 7}]
        [error] = errors
        assert (error.requested, error.window) == (1500, 1000)
        assert isinstance(error.__cause__, APIStatusError) and error.__cause__.status == 400
        assert 'maximum context length is 1000 tokens' in error.__cause__.body
        assert error.run.turns == 0
        return
    assert result['status'] == 'completed' and result['answer'] == 'Recovered answer.'
    assert calls == ['generation', 'generation', 'summary', 'generation']
    assert len(responses.attempts()) == 4 and result['turns'] == 1
    assert result['compaction_usage'] == [{'total_tokens': 7}] and result['usage'] == [{'total_tokens': 7}]
    assert models.controls(children, child)[-1]['state']['logical_turn'] == 1


def test_restart_cannot_grant_another_overflow_resend_in_the_same_logical_turn(tmp_path):
    from agent.context.compaction import SUMMARY_PROMPT
    calls, reads = [], []
    generation = 0
    def reply(messages, **options):
        nonlocal generation
        if messages[0] == {'role': 'system', 'content': SUMMARY_PROMPT}:
            calls.append('summary')
            message = {'role': 'assistant', 'content': 'Short evidence summary.'}
        else:
            calls.append('generation')
            generation += 1
            if generation in (4, 5):
                window = 1200 if generation == 4 else 800
                raise status_error(400, f'maximum context length is {window} tokens. '
                                   'However, you requested about 2000 tokens')
            message = {'role': 'assistant', 'content': 'done'} if generation > 3 else {
                'role': 'assistant', 'content': None, 'tool_calls': [
                    {'id': str(generation), 'type': 'function', 'function': {
                        'name': 'read_page', 'arguments': json.dumps({'name': 'abc'[generation - 1]})}}]}
        return json.dumps({'choices': [{'message': message,
            'finish_reason': 'tool_calls' if message.get('tool_calls') else 'stop'}], 'usage': {'total_tokens': 100}})
    def install():
        tool = Tool('read_page', 'Read', {'type': 'object', 'properties': {'name': {'type': 'string'}},
                    'required': ['name']}, lambda name: reads.append(name) or name + ': ' + 'w ' * 100)
        agent = Agent(client=ScriptedClient(reply), model='fixture', tools=[tool],
                      context_window=1_000_000, compact_at=0.99)
        children = ChildJournal(tmp_path / 'children.sqlite', [ChildDefinition('reader', 'Read', agent,
                                replay_safe=True)], parent='root')
        responses = ResponseJournal(tmp_path / 'responses.sqlite', scope='root')
        models = ModelJournal(tmp_path / 'models.sqlite', responses, scope='root', runtime_control=True)
        return children, responses, models
    children, responses, models = install()
    child = children.admit('one', 'reader', 'Read pages ' + 'old ' * 300)['id']
    first = activate(models, children, child)
    assert first['status'] == 'failed' and 'ContextLimitExceeded' in first['error']
    assert calls == ['generation'] * 4 + ['summary', 'generation'] and reads == ['a', 'b', 'c']
    assert models.controls(children, child)[-1]['state']['overflow_used']
    children.retry(child, children.get(child)['input']['revision'], actor='host', reason='invocation ended')
    children, responses, models = install()
    resumed = activate(models, children, child)
    assert resumed['status'] == 'failed' and 'ContextLimitExceeded' in resumed['error']
    assert calls == ['generation'] * 4 + ['summary', 'generation'] and len(responses.attempts()) == 6
    assert reads == ['a', 'b', 'c'] and resumed['usage'] == []
