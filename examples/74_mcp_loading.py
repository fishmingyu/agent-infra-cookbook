"""Offline: three MCP servers, each started eagerly or lazily, its tools sent eagerly or lazily.

The app sets always_load on text, so every request offers its tools; catalog's hundred tools wait for a search;
the app sets lazy_start on archive, and its tools wait for a search too. The first run starts all three, at once,
and keeps archive's tool list in a cache file. The second run starts two: archive offers the list from the cache, a
search finds its receipt tool there, and the call starts the server. Scripted replies stand in for the model; the
servers are real processes.
"""

from dataclasses import replace
from pathlib import Path
import sys
import tempfile

from agent import Agent, Hook, ScriptedClient
from agent.ext.scale.skills import Catalog
from agent.mcp import McpServers, StdioServer, ToolCache
from agent.messages import estimate_tokens
from examples._offline import sequence_chat

SERVER = str(Path(__file__).with_name('mcp_server.py'))


def servers(cache: Path) -> McpServers:
    return McpServers([StdioServer('text', sys.executable, [SERVER], always_load=True, trusted=True),
                       StdioServer('catalog', sys.executable, [SERVER, '--many-tools'], trusted=True),
                       StdioServer('archive', sys.executable, [SERVER, '--archive'], lazy_start=True, trusted=True)],
                      cache=ToolCache(cache))


class Refresh(Hook):
    """Before each request, the servers' tools as they are now: a server that started lists its own."""

    def __init__(self, servers):
        self.servers = servers

    def before_request(self, request):
        return replace(request, tools=self.servers.update(request.tools))


with tempfile.TemporaryDirectory() as folder:
    cache = Path(folder) / 'mcp-tools.json'
    with servers(cache) as first:
        print('First run, started:', ', '.join(s.name for s in first.servers if not s.waiting))
    with servers(cache) as mcp:
        archive = mcp.servers[2]
        print('Second run, started:', ', '.join(s.name for s in mcp.servers if not s.waiting))
        print(f'archive waits, offering {len(archive.tools())} tools from the cache')
        loaded, searched = mcp.split()
        print('Every request offers the tools of:', ', '.join(s.name for s in loaded))
        print('A search finds the tools of:', ', '.join(s.name for s in searched))
        catalog = Catalog(lambda: mcp.tools(searched), groups={s.name: '' for s in searched})
        requests = []
        script = sequence_chat([[('find_tools', {'query': 'archived receipt'})],
                                [('call_tool', {'name': 'mcp__archive__find_receipt', 'arguments': {'number': 41}})],
                                'Receipt 41 was a hotel night, 212.40 EUR.'])

        def chat(**kwargs):
            tools = kwargs.get('tools', [])
            requests.append(([tool['function']['name'] for tool in tools], archive.waiting, estimate_tokens(tools)))
            return script(**kwargs)

        agent = Agent(model='offline', tools=[*mcp.tools(), catalog.search_tool()], compact_at=None,
                      hooks=[Refresh(mcp), catalog.hook()], client=ScriptedClient(chat))
        result = agent.run('What was in archived receipt 41?')
        print('Offered in every request:', ', '.join(requests[0][0]))
        everything = estimate_tokens([tool.definition() for tool in mcp.tools()])
        print(f'Definitions in each request: about {requests[0][2]:,} tokens, or {everything:,} with every tool loaded')
        print('Same tools in every request:', all(names == requests[0][0] for names, _, _ in requests))
        print('archive waiting before each request:', [waiting for _, waiting, _ in requests])
        print('Backend reply:', [m['content'] for m in result.messages if m['role'] == 'tool'][-1])
        print('Answer:', result.content)
        undecided = [s for s in mcp.servers if s.always_load is None]
        tokens = estimate_tokens([tool.definition() for tool in mcp.tools(undecided)])
        print(f'Definitions of catalog and archive: about {tokens:,} tokens')
        for window in (200_000, 32_000):
            upfront, _ = mcp.split(budget=window // 10)
            print(f'auto at 10% of a {window:,}-token window loads upfront:', ', '.join(s.name for s in upfront))
