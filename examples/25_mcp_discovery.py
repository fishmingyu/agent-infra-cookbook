"""Offline: keep one of 100 MCP schemas resident, find a rare tool and call it through call_tool.

Every request offers the same tools, so a found schema never changes the list. The local server generates
demonstration tools; scripted replies test request contents, not model quality or provider cache hits. The same
Catalog accepts ordinary Python tools.
"""

from dataclasses import replace
from pathlib import Path
import sys

from agent import Agent, Hook, ScriptedClient
from agent.ext.scale.skills import Catalog
from agent.mcp import McpServers, StdioServer
from examples._offline import sequence_chat


class Refresh(Hook):
    def __init__(self, servers):
        self.servers = servers

    def before_request(self, request):
        return replace(request, tools=self.servers.update(request.tools))


server = Path(__file__).with_name('mcp_server.py')
with McpServers([StdioServer('example', sys.executable, [str(server), '--many-tools'], trusted=True)]) as servers:
    catalog = Catalog(servers.tools, always=['mcp__example__word_count'], limit=1)
    requests = []
    script = sequence_chat([[('find_tools', {'query': 'shout 97'})],
                            [('call_tool', {'name': 'mcp__example__shout_97', 'arguments': {'text': 'done'}})], 'DONE'])
    def chat(**kwargs):
        requests.append([tool['function']['name'] for tool in kwargs.get('tools', [])])
        return script(**kwargs)
    agent = Agent(model='offline', tools=[*servers.tools(), catalog.search_tool()], compact_at=None,
                  hooks=[Refresh(servers), catalog.hook()], client=ScriptedClient(chat))
    result = agent.run('Find demonstration variant 97 and uppercase done.', approve=lambda call: True)
    print('MCP catalog:', len(servers.tools()))
    print('Schemas per request:', [len(names) for names in requests])
    print('First request:', ', '.join(requests[0]))
    print('Rare schema offered:', any('mcp__example__shout_97' in names for names in requests))
    print('Backend reply:', [m['content'] for m in result.messages if m['role'] == 'tool'][-1])
    print('Answer:', result.content)
    print('Same tools in every request:', all(names == requests[0] for names in requests))
