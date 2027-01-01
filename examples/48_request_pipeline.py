"""Route once, discover tools after a whole batch, and restore their state from an offline session."""

import json
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, JSONSession, ScriptedClient, Tool
from agent.ext.evaluation.observability import Budget, Trace
from agent.ext.scale.skills import Catalog
from examples._offline import sequence_chat


def main():
    catalog = Catalog([Tool('read_calendar', 'Read the calendar', {}, lambda: 'Monday at ten')])
    extensions = [catalog, Budget(10000), Trace()]
    chosen, offered = [], []
    replies = sequence_chat([[('find_tools', {'query': 'calendar'})], 'The calendar tool is ready.'])
    def route(view):
        model = 'small' if not view.usage else 'large'
        chosen.append(model)
        return model
    def chat(**request):
        offered.append([tool['function']['name'] for tool in request['tools']])
        return json.dumps({**json.loads(replies(**request)), "usage": {"total_tokens": 3}})
    agent = Agent(model='small', route=route, extensions=extensions, compact_at=None, client=ScriptedClient(chat))
    session = JSONSession()
    result = agent.run('Find my calendar tool', session=session)
    print('models:', ', '.join(chosen))
    print('offered:', ', '.join(offered[0]))
    print('same list after the search:', offered[1] == offered[0])
    print('dispatched trace records:', sum(row.get('kind') == 'request_preparation' for row in result.audit))
    with TemporaryDirectory() as directory:
        path = Path(directory) / 'session.json'
        session.add_items([{'role': 'user', 'content': 'Continue with the calendar'}])
        session.save(path)
        reopened = JSONSession.load(path)
        resumed = Agent(model='unused', extensions=extensions, compact_at=None,
                        client=ScriptedClient(sequence_chat(['Monday at ten']))).resume(reopened)
        print('restored tools:', ', '.join(resumed.extension_state['skills']['active']))
        print('configuration reaches provider:', any(item['role'] in ('state', 'context', 'model', 'extensions')
                                                     for item in resumed.messages))
        print('answer:', resumed.content)


if __name__ == '__main__':
    main()
