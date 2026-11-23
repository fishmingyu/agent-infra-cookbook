"""Phase 9, offline: discover one tool and read a skill only when the task needs it."""
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient, Tool
from agent.ext.skills import Catalog, Skill
from examples._offline import sequence_chat

with TemporaryDirectory() as folder:
    root = Path(folder) / 'calendar'
    root.mkdir()
    (root / 'SKILL.md').write_text('---\nname: calendar\ndescription: Find calendar events.\n---\nRead before writing.')
    catalog = Catalog([Tool('search_events', 'Search calendar events', {}, lambda: ['review at 10:00']),
                       Tool('delete_file', 'Delete a file', {}, lambda: None)], [Skill.load(root)])
    offered = []
    chat = sequence_chat([[('read_skill', {'name': 'calendar'})], [('find_tools', {'query': 'calendar'})],
                          [('call_tool', {'name': 'search_events', 'arguments': {}})], 'Found the review.'])
    def observe(**kwargs):
        offered.append([t['function']['name'] for t in kwargs.get('tools', [])])
        return chat(**kwargs)
    result = Agent(model='offline', client=ScriptedClient(observe), tools=catalog.tools(),
                   hooks=[catalog.hook()], compact_at=None).run('Find my review.')
    print('offered:', ', '.join(offered[0]))
    print('same list in every request:', all(names == offered[0] for names in offered))
    print('found and called:', [m['content'] for m in result.messages if m['role'] == 'tool'][-1])
    print('delete offered:', any('delete_file' in names for names in offered))
    print('answer:', result.content)
