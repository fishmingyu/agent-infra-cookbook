"""Optional model origins name actual sessions and freeze summary history before worker dispatch."""

import copy
import json
from threading import get_ident

import pytest

from agent import Agent, ScriptedClient, SQLiteSession
from agent.context.compaction import SUMMARY_PROMPT


@pytest.mark.parametrize('background', [False, True])
def test_generation_and_summary_origins_keep_sqlite_on_its_owner_thread(tmp_path, background):
    owner_thread = get_ident()
    calls = []

    class OwnerSession(SQLiteSession):
        def get_items(self):
            assert get_ident() == owner_thread
            return super().get_items()

        def add_items(self, items):
            assert get_ident() == owner_thread
            return super().add_items(items)

    class OriginClient(ScriptedClient):
        def with_origin(self, origin):
            clone = copy.copy(self)
            clone.origin = origin
            return clone

        def chat(self, messages, model, **params):
            calls.append({'owner': self.origin.owner, 'purpose': self.origin.purpose,
                          'history': self.origin.snapshot(), 'thread': get_ident()})
            assert 'origin' not in params
            return super().chat(messages, model, **params)

    def reply(messages, **options):
        summary = messages[0] == {'role': 'system', 'content': SUMMARY_PROMPT}
        return json.dumps({'choices': [{'message': {'role': 'assistant',
            'content': 'Short summary.' if summary else 'answer ' * 100}, 'finish_reason': 'stop'}],
            'usage': {'prompt_tokens': 400, 'completion_tokens': 200}})

    agent = Agent(client=OriginClient(reply), model='fixture', compact_at=0.5, context_window=1000,
                  compact_while_running=background)
    with OwnerSession(tmp_path / 'history.sqlite') as session:
        result = agent.run('old ' * 200, session=session)
        if background:
            assert agent.has_pending_compaction(session)
            assert agent.apply_pending_compaction(session, wait=True)
        else:
            assert result.compacted
        assert [entry['purpose'] for entry in calls] == ['generation', 'summary']
        assert all(entry['owner'] is session for entry in calls)
        assert [item['role'] for item in calls[0]['history']] == ['user']
        assert [item['role'] for item in calls[1]['history']] == ['user', 'assistant']
        assert calls[0]['thread'] == owner_thread
        assert (calls[1]['thread'] != owner_thread) == background
        assert session.get_items()[-1]['role'] == 'compaction'
