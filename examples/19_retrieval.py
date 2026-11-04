"""Phase 11, offline: expired revisions do not bring an older preference back."""
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from agent import Agent, ScriptedClient
from agent.ext.retrieval import Knowledge
from examples._offline import sequence_chat

clock = [90]
with TemporaryDirectory() as folder, Knowledge(Path(folder) / 'facts.sqlite', now=lambda: clock[0]) as memory:
    memory.put('language', 'Use Python examples.', 'profile-v1')
    memory.put('language', 'Use Rust examples.', 'profile-v2', expires_at=100)
    memory.put('project', 'Python runtime uses the standard library.', 'README')
    clock[0] = 100  # the Rust preference has expired; the Python one it replaced stays superseded
    script = sequence_chat([[('search_knowledge', {'query': 'Python'})], 'Found the project reference.'])
    result = Agent(model='offline', tools=memory.tools(), client=ScriptedClient(script),
                   compact_at=None).run('Find Python.')
    results = json.loads(next(m['content'] for m in result.messages if m['role'] == 'tool'))
    print('retrieved keys:', ', '.join(row['key'] for row in results))
    print('source:', results[0]['source'])
    memory.forget('project', 'user request')
    print('after deletion:', len(memory.search('Python')))
