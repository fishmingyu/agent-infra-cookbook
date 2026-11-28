"""Phase 11, offline: a newer save replaces an entry, and one that expires or is deleted brings no older one back.

A week of saves under two keys, as the Updates & Expiry lesson draws it. Each key is saved twice: the user
prefers Python examples on Monday and Rust on Wednesday, until Friday; the report is due Friday on Tuesday and
Monday on Thursday, and the deadline is deleted on Saturday. Every save is kept as a revision. A search each
day finds the newest save of a key while it holds, or nothing, never an older one. On Friday a scripted model
searches with the tool, as an agent would, and finds no Python.
"""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient
from agent.ext.memory.retrieval import Knowledge
from examples._offline import sequence_chat

DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
DAY = 24 * 60 * 60

clock = [0.0]
with TemporaryDirectory() as folder, Knowledge(Path(folder) / 'facts.sqlite', now=lambda: clock[0]) as memory:
    week = {  # what happens on each day, at 09:00
        'Mon': ('save language', lambda: memory.put('language', 'Use Python examples.', 'profile')),
        'Tue': ('save deadline', lambda: memory.put('deadline', 'Report due Friday.', 'Kim')),
        'Wed': ('save language until Fri', lambda: memory.put('language', 'Use Rust examples.', 'profile',
                                                              expires_at=4 * DAY)),
        'Thu': ('save deadline', lambda: memory.put('deadline', 'Report due Monday.', 'Kim')),
        'Fri': ('language expires', lambda: None),
        'Sat': ('delete deadline', lambda: memory.forget('deadline', 'Kim')),
    }
    for day, name in enumerate(DAYS):
        clock[0] = day * DAY + 9 * 60 * 60
        event, change = week.get(name, ('', lambda: None))
        change()
        found = {}
        for key in ('language', 'deadline'):  # the key is searched with its text, so its name finds it
            hits = [hit for hit in memory.search(key) if hit['key'] == key]
            found[key] = f"{hits[0]['text']} (revision {hits[0]['revision']})" if hits else 'nothing'
        print(f"{name}  {event:<24}  language: {found['language']}  deadline: {found['deadline']}")
        if name == 'Fri':  # the model searches for what expired, through the runtime's tool
            script = sequence_chat([[('search_knowledge', {'query': 'Python examples'})], 'No Python preference.'])
            result = Agent(model='offline', tools=memory.tools(), client=ScriptedClient(script),
                           compact_at=None).run('Which examples does the user want?')
            hits = json.loads(next(m['content'] for m in result.messages if m['role'] == 'tool'))
            print(f"     the model searches 'Python examples': {len(hits)} found")
    print('older saves found:', len(memory.search('Python')) + len(memory.search('Friday')))
