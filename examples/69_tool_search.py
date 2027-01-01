"""Phase 9, offline: hold a hundred tools, offer three, and cancel a meeting with two a search finds.

Every request offers run_command, find_tools and call_tool, and the system prompt names the groups of the rest. A search
for "calendar" returns three definitions; the model calls two of them through call_tool, and the tools it never
finds are never sent. Scripted replies stand in for the model, and each tool answers at once.
"""
import json

from agent import Agent, ScriptedClient, Tool
from agent.ext.scale.skills import Catalog
from examples._offline import sequence_chat

EVENTS = [{'id': 'evt-41', 'title': 'Design review', 'day': 'Thursday'}]


def tool(name, description, reply='', **parameters):
    """A stand-in tool that answers `reply` at once. It takes the named parameters, each given its JSON type, or
    else one string, text."""
    properties = {key: {'type': kind} for key, kind in (parameters or {'text': 'string'}).items()}
    return Tool(name, description, {'type': 'object', 'properties': properties}, lambda **arguments: reply)


NAMED = [tool('run_command', 'Run a shell command.'),
         tool('calendar_cancel', 'Cancel a calendar event.', 'cancelled', event_id='string', notify='boolean'),
         tool('calendar_create', 'Create a calendar event.'),
         tool('calendar_search', 'Search calendar events.', EVENTS, query='string'),
         tool('expenses_file', 'File an expense report.'), tool('expenses_list', 'List expense reports.'),
         tool('expenses_check', 'Check a report against policy.'), tool('travel_book', 'Book a trip.'),
         tool('travel_change', 'Change a booked trip.'), tool('travel_cancel', 'Cancel a booked trip.')]
# Ninety more, ten in each of nine groups, so the runtime holds a hundred.
MORE = ['contacts', 'docs', 'drive', 'mail', 'notes', 'reports', 'sheets', 'slides', 'tasks']
VERBS = ['add', 'archive', 'copy', 'delete', 'export', 'list', 'move', 'rename', 'share', 'update']
tools = NAMED + [tool(f'{group}_{verb}', f'{verb.capitalize()} {group} items.') for group in MORE for verb in VERBS]
groups = {'calendar': 'Search, create and cancel events.', 'expenses': 'File and check expense reports.',
          'travel': 'Book and change trips.', **{group: '' for group in MORE}}
catalog = Catalog(tools, always=['run_command'], groups=groups)
requests = []
script = sequence_chat([[('find_tools', {'query': 'calendar'})],
                        [('call_tool', {'name': 'calendar_search', 'arguments': {'query': 'design review'}})],
                        [('call_tool', {'name': 'calendar_cancel',
                                        'arguments': {'event_id': 'evt-41', 'notify': True}})],
                        'Cancelled Thursday’s design review.'])


def chat(**kwargs):
    requests.append(kwargs)
    return script(**kwargs)


agent = Agent(model='offline', tools=[*tools, catalog.search_tool()], hooks=[catalog.hook()], compact_at=None,
              client=ScriptedClient(chat))
result = agent.run('Cancel Thursday’s design review.')
offered = [[t['function']['name'] for t in request.get('tools', [])] for request in requests]
system = requests[0]['messages'][0]['content']
replies = {message['tool_call_id']: message['content'] for message in result.messages if message['role'] == 'tool'}
calls = [(call['id'], call['function']['name'], json.loads(call['function']['arguments']))
         for message in result.messages for call in message.get('tool_calls') or []]
receipts = [json.loads(replies[call_id]) for call_id, tool_name, _ in calls if tool_name == 'find_tools']
found = [name for receipt in receipts for name in receipt['activated']]
definitions = {match['name']: match for receipt in receipts for match in receipt['matches']}
sent = {name for names in offered for name in names} | set(found)
print('Tools held:', len(tools))
print('Offered in every request:', ', '.join(offered[0]))
print('Groups named:', ', '.join(line[2:].split(':')[0] for line in system.splitlines() if line.startswith('- ')))
print('Search "calendar" found:', ', '.join(found))
print('calendar_cancel takes:', ', '.join(f"{key}: {schema['type']}" for key, schema
                                          in definitions['calendar_cancel']['parameters']['properties'].items()))
for call_id, tool_name, arguments in calls:
    if tool_name == 'call_tool':
        print(f"call_tool {arguments['name']}:", replies[call_id])
print('Same tools in every request:', all(names == offered[0] for names in offered))
print('Definitions never sent:', sum(t.name not in sent for t in tools))
print('Answer:', result.content)
