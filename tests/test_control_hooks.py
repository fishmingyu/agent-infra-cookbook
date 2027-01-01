"""Control-storage errors stop overflow recovery and preserve already published whole batches on the Run."""

import json
import sqlite3

import pytest

from agent import Agent, JSONSession, ScriptedClient, Tool, ToolRegistry
from agent.errors import APIConnectionError, ContextLimitExceeded
from agent.loop import run_agent
from examples._offline import control_recovery_chat


def test_response_checkpoint_failure_stops_before_automatic_overflow_dispatch():
    calls, overflowed = [], []
    def reply(**options):
        calls.append('model')
        raise ContextLimitExceeded('fixture context is full', window=100)
    def save(run):
        raise sqlite3.OperationalError('control write failed')
    def overflow(run, error):
        overflowed.append('overflow')
        if False:
            yield
        return [{'role': 'user', 'content': 'smaller'}]
    with pytest.raises(sqlite3.OperationalError, match='control write failed') as caught:
        run_agent([{'role': 'user', 'content': 'large'}], 'fixture', ToolRegistry(),
                  client=ScriptedClient(reply), on_response=save, overflow=overflow)
    assert calls == ['model'] and overflowed == []
    assert caught.value.run.messages == [{'role': 'user', 'content': 'large'}]
    assert isinstance(caught.value.__cause__, ContextLimitExceeded)


def test_history_checkpoint_failure_keeps_the_committed_tool_batch_on_the_actual_run():
    calls, committed = [], []
    tool = Tool('measure', 'Measure', {}, lambda: '42')
    def reply(**options):
        calls.append('model')
        return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': None, 'tool_calls': [
            {'id': 'measure-1', 'type': 'function', 'function': {'name': 'measure', 'arguments': '{}'}}]},
            'finish_reason': 'tool_calls'}]})
    def after(run):
        assert [item['role'] for item in run.messages] == ['user', 'assistant', 'tool']
        raise sqlite3.OperationalError('post-publication control failed')
    with pytest.raises(sqlite3.OperationalError, match='post-publication control failed') as caught:
        run_agent([{'role': 'user', 'content': 'Measure'}], 'fixture', ToolRegistry([tool]),
                  client=ScriptedClient(reply), on_messages=committed.extend, on_history=after)
    assert caught.value.run.messages[1:] == committed
    assert calls == ['model'] and committed[-1]['content'] == '42'


def test_summary_progress_storage_error_is_not_treated_as_a_model_fallback_failure():
    calls = []
    class Storage:
        def load(self, history):
            return None
        def save(self, history, state):
            if state['phase'] == 'summary':
                raise APIConnectionError('control storage is unavailable')
    class Checkpointed(ScriptedClient):
        def control_checkpoint(self, session, config):
            return Storage()
    def reply(messages, **options):
        raw = control_recovery_chat(messages, **options)
        calls.append(json.loads(raw)['fixture_kind'])
        return raw
    tool = Tool('read_page', 'Read a page', {'type': 'object', 'properties': {'name': {'type': 'string'}},
                'required': ['name']}, lambda name: name + ': ' + 'w' * 30_000)
    agent = Agent(client=Checkpointed(reply), model='fixture', tools=[tool], context_window=50_000,
                  compact_at=0.8, summarize_with_prefix=True)
    with pytest.raises(APIConnectionError, match='control storage is unavailable') as caught:
        agent.run('Read pages a, b and c', session=JSONSession(), compact_after_run=False)
    assert calls == ['generation'] * 3 and caught.value.run.compaction_usage == []
