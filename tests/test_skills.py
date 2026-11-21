from dataclasses import replace
import json

import pytest

from agent import Agent, Hook, ScriptedClient, Tool
from agent.ext.skills import Catalog, Skill
from examples._offline import sequence_chat


def test_discovery_is_derived_from_successful_receipts_and_never_widens_current_policy():
    effect = []
    catalog = Catalog([Tool('read_calendar', 'Read calendar', {}, lambda: effect.append('read')),
                       Tool('erase', 'Erase everything', {}, lambda: effect.append('erase'))])
    offered = []
    script = sequence_chat([[('read_calendar', {})], [('find_tools', {'query': 'calendar'})],
                            [('read_calendar', {})], 'done'])
    def chat(**kwargs):
        offered.append([t['function']['name'] for t in kwargs.get('tools', [])])
        return script(**kwargs)
    agent = Agent(model='offline', tools=catalog.tools(), hooks=[catalog.hook()], compact_at=None,
                  client=ScriptedClient(chat))
    run = agent.run('Read')
    assert effect == ['read'] and 'read_calendar' not in offered[0] and 'read_calendar' in offered[2]
    assert json.loads(run.messages[2]['content'])['error']['type'] == 'ValueError'
    # Another conversation must discover independently.
    offered.clear()
    agent.run('Read again', client=ScriptedClient(lambda **kw: offered.append(kw['tools']) or
              sequence_chat(['done'])(**kw)))
    assert all(t['function']['name'] != 'read_calendar' for t in offered[0])
    class Narrow(Hook):
        def before_request(self, request):
            return replace(request, tools=request.tools.only(['find_tools', 'read_skill']))
    agent.run('Read', hooks=[Narrow(), catalog.hook()], client=ScriptedClient(sequence_chat([
        [('find_tools', {'query': 'calendar'})], [('read_calendar', {})], 'done'])))
    assert effect == ['read']


def test_the_first_request_names_the_groups_of_unoffered_tools_and_none_of_the_tools():
    tools = [Tool('calendar_cancel', 'Cancel a calendar event', {}, lambda: 'ok'),
             Tool('mail_send', 'Send an email', {}, lambda: 'ok')]
    catalog = Catalog(tools, always=['mail_send'],
                      groups={'calendar': 'Create, change and cancel events.\nNot this line.', 'travel': ''})
    requests = []
    Agent(model='offline', tools=catalog.tools(), hooks=[catalog.hook()], compact_at=None,
          client=ScriptedClient(lambda **kw: requests.append(kw) or sequence_chat(['done'])(**kw))).run('Cancel it')
    system = requests[0]['messages'][0]['content']
    assert '- calendar: Create, change and cancel events.' in system and '- travel' in system
    assert 'Not this line' not in system and 'calendar_cancel' not in system
    assert [t['function']['name'] for t in requests[0]['tools']] == ['mail_send', 'find_tools', 'read_skill']
    assert len(Catalog(tools, groups={'long': 'x' * 400}).listing().splitlines()[-1]) == len('- long: ') + 250
    assert Catalog(tools).listing() is None


def test_skill_metadata_loads_without_body_and_resource_reads_stay_inside_root(tmp_path):
    root = tmp_path / 'review'
    root.mkdir()
    path = root / 'SKILL.md'
    path.write_text('---\nname: review\ndescription: >\n  Inspect code\n  and tests.\n---\nSECRET BODY')
    skill = Skill.load(root)
    assert skill.description == 'Inspect code and tests.'
    assert 'SECRET BODY' in skill.read()
    outside = tmp_path / 'private'
    outside.write_text('secret')
    (root / 'link').symlink_to(outside)
    for name in ('../private', 'link', str(outside)):
        with pytest.raises(ValueError, match='under'):
            skill.read(name)
    (root / 'large').write_text('x' * 100001)
    with pytest.raises(ValueError, match='limit'):
        skill.read('large')
    catalog = Catalog(skills=[skill])
    requests = []
    Agent(model='offline', tools=catalog.tools(), hooks=[catalog.hook()], compact_at=None,
          client=ScriptedClient(lambda **kw: requests.append(kw) or sequence_chat(['done'])(**kw))).run('Review')
    assert 'Inspect code' in requests[0]['messages'][0]['content']
    assert 'SECRET BODY' not in str(requests[0])


@pytest.mark.parametrize('header', ['name: OTHER\ndescription: x', 'name: review\ndescription: [x]',
                                   'name: review\nname: review\ndescription: x'])
def test_invalid_frontmatter_fails_before_activation(tmp_path, header):
    root = tmp_path / 'review'
    root.mkdir()
    (root / 'SKILL.md').write_text('---\n' + header + '\n---\nbody')
    with pytest.raises(ValueError):
        Skill.load(root)


def test_a_stored_answer_with_null_tool_calls_does_not_stop_later_runs():
    from agent import JSONSession
    catalog = Catalog([Tool('read_calendar', 'Read calendar', {}, lambda: 'ok')])
    def answer(**kwargs):
        return json.dumps({'choices': [{'message': {'role': 'assistant', 'content': 'hi', 'tool_calls': None},
                                        'finish_reason': 'stop'}]})
    agent = Agent(model='offline', tools=catalog.tools(), hooks=[catalog.hook()], compact_at=None,
                  client=ScriptedClient(answer))
    session = JSONSession()
    agent.run('first', session=session)
    assert session.get_items()[-1]['tool_calls'] is None
    assert agent.run('second', session=session).content == 'hi'


@pytest.mark.parametrize('header, description', [
    ('description: >-\n  Inspect code\n  and tests.', 'Inspect code and tests.'),
    ('description: |-\n  First line.\n  Second line.', 'First line.\nSecond line.'),
    ('description: >+\n  Kept.\n', 'Kept.'),
    ('description: |\n  First paragraph.\n\n  Second paragraph.', 'First paragraph.\n\nSecond paragraph.'),
    ('description: >\n  One\n  line.\n\n  Next.', 'One line.\nNext.'),
    ('description: Inspect code\n  and tests.', 'Inspect code and tests.'),
    ('description:\n  Inspect code.', 'Inspect code.'),
    ("description: 'It''s fine'", "It's fine"),
])
def test_block_and_continued_descriptions_are_read_whole(tmp_path, header, description):
    root = tmp_path / 'review'
    root.mkdir()
    (root / 'SKILL.md').write_text('---\nname: review\n' + header + '\n---\nbody')
    assert Skill.load(root).description == description


def test_a_failed_discovery_call_activates_nothing():
    catalog = Catalog([Tool('read_calendar', 'Read calendar events', {}, lambda: 'events')])
    class Refuse(Hook):
        def before_tool(self, name, arguments, request):
            return 'no discovery today' if name == 'find_tools' else None
    seen, script = [], sequence_chat([[('find_tools', {'query': 'calendar'})], 'done'])
    def chat(**kwargs):
        seen.append([t['function']['name'] for t in kwargs.get('tools', [])])
        return script(**kwargs)
    Agent(model='offline', tools=catalog.tools(), hooks=[catalog.hook(), Refuse()], compact_at=None,
          client=ScriptedClient(chat)).run('Find the calendar')
    assert all('read_calendar' not in names for names in seen)


def test_live_catalogs_keep_only_selected_or_always_loaded_tools_and_never_widen_policy():
    current = [Tool('read', 'Read', {}, lambda: 'ok'), Tool('rare', 'Rare', {}, lambda: 'private')]
    catalog = Catalog(lambda: current, always=['read'], limit=1)
    class Narrow(Hook):
        def before_request(self, request):
            return replace(request, tools=request.tools.only(t.name for t in request.tools if t.name != 'read'))
    seen = []
    script = sequence_chat([[('find_tools', {'query': 'rare'})], 'done'])
    def chat(**kwargs):
        seen.append([t['function']['name'] for t in kwargs.get('tools', [])])
        return script(**kwargs)
    Agent(model='offline', tools=[*current, catalog.search_tool()], hooks=[Narrow(), catalog.hook()],
          compact_at=None, client=ScriptedClient(chat)).run('Find')
    assert seen == [['find_tools'], ['rare', 'find_tools']]
    current.append(Tool('new', 'New', {}, lambda: 1))
    assert catalog.find('new')['activated'] == ['new']
    with pytest.raises(ValueError, match='always-loaded'):
        Catalog(current, always=['typo'])
