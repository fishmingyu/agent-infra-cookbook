import json
import pytest
from agent import ToolRegistry
from agent.ext.memory.retrieval import Knowledge


def call(name, **arguments):
    return {'id': 'c', 'function': {'name': name, 'arguments': json.dumps(arguments)}}


def test_revisions_expiry_and_tombstones_never_resurrect_old_values(tmp_path):
    clock = [10]
    with Knowledge(tmp_path / 'db', now=lambda: clock[0]) as memory:
        first = memory.put('language', 'Python examples', 'old')
        newer = memory.put('language', 'Rust examples', 'new', expires_at=11)
        assert newer['id'] > first['id'] and newer['revision'] == 2
        assert memory.search('Rust')[0]['source'] == 'new'
        clock[0] = 11
        assert memory.search('Rust') == [] and memory.search('Python') == []
        memory.put('language', 'Python examples', 'latest')
        tombstone = memory.forget('language', 'explicit deletion')
        assert tombstone['revision'] == 4 and memory.search('Python') == []
    with Knowledge(tmp_path / 'db') as reopened:
        assert reopened.search('Python') == []
        assert reopened.put('language', 'Python again', 'new')['revision'] == 5


def test_scope_is_bound_to_trusted_context_and_writes_require_approval(tmp_path):
    with Knowledge(tmp_path / 'db', scope=lambda context: context['user']) as memory:
        registry = ToolRegistry(memory.tools())
        write = call('save_knowledge', key='secret', text='private calendar', source='profile')
        refused = registry.execute(write, context={'user': 'ada'})
        assert json.loads(refused['content'])['error']['type'] == 'Rejected'
        registry.execute(write, approve=lambda c: True, context={'user': 'ada'})
        query = call('search_knowledge', query='private calendar ada')
        assert len(json.loads(registry.execute(query, context={'user': 'ada'})['content'])) == 1
        assert json.loads(registry.execute(query, context={'user': 'bo'})['content']) == []


def test_an_expiry_that_has_already_passed_is_refused_and_the_model_gives_seconds_from_now(tmp_path):
    clock = [1_730_000_000]
    with Knowledge(tmp_path / 'db', now=lambda: clock[0]) as memory:
        memory.put('lang', 'Python examples', 'v1')
        with pytest.raises(ValueError, match='already passed'):
            memory.put('lang', 'Rust examples', 'v2', expires_at=3600)  # "an hour", read as a time in 1970
        registry = ToolRegistry(memory.tools())
        saved = registry.execute(call('save_knowledge', key='lang', text='Rust examples', source='v2', expires_in=3600),
                                 approve=lambda c: True)
        assert json.loads(saved['content'])['revision'] == 2
        assert memory.search('Rust')[0]['expires_at'] == 1_730_003_600
        refused = registry.execute(call('save_knowledge', key='lang', text='Go', source='v3', expires_in=-5),
                                   approve=lambda c: True)
        assert 'expires_in' in json.loads(refused['content'])['error']['message']


def test_search_ranks_the_closer_match_first(tmp_path):
    with Knowledge(tmp_path / 'db') as memory:
        memory.put('a', 'deploy notes for the staging cluster', 'wiki')
        memory.put('b', 'staging cluster staging cluster credentials rotation', 'wiki')
        memory.put('c', 'lunch menu', 'wiki')
        assert [row['key'] for row in memory.search('staging cluster')] == ['b', 'a']
        assert len(memory.search('staging', limit=1)) == 1


def test_a_word_finds_a_fact_written_without_spaces(tmp_path):
    with Knowledge(tmp_path / 'db') as memory:
        memory.put('deadline', '差旅费报销需要在三十天内提交。', 'handbook')
        memory.put('language', '用户喜欢用中文回答。', 'profile')
        assert [row['key'] for row in memory.search('报销')] == ['deadline']


def test_forgetting_needs_approval_by_default(tmp_path):
    with Knowledge(tmp_path / 'db') as memory:
        memory.put('lang', 'Python examples', 'v1')
        registry = ToolRegistry(memory.tools())
        refused = registry.execute(call('forget_knowledge', key='lang', source='model'))
        assert json.loads(refused['content'])['error']['type'] == 'Rejected'
        assert memory.search('Python')[0]['key'] == 'lang'
