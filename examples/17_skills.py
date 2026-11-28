"""Phase 9, offline: list three skills in the system prompt, read one only when the task needs it, and follow it.

Three skills are on disk, calendar, expenses and travel, each a SKILL.md of its own length. The system prompt lists
each by its name and description; the model reads the calendar skill with read_skill, then searches the calendar
before it cancels, as the skill says. The other two skills are never read. Scripted replies stand in for the model.
"""
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient, Tool
from agent.ext.scale.skills import Catalog, Skill
from examples._offline import sequence_chat

# A name, the description a request lists, the first two instructions, and how many lines the file has; the rest of
# each file is numbered notes, standing in for a real skill's longer text.
SKILLS = [('calendar', 'Manage calendar events.',
           ['Search for the event before you change it.', 'Cancel one event; never a whole series.'], 60),
          ('expenses', 'File an expense report.',
           ['Ask for the receipt before you file.', 'File one report for each trip.'], 45),
          ('travel', 'Book and change trips.',
           ['Check the calendar before you book.', 'Ask before you cancel a booking.'], 80)]
EVENTS = [{'id': 'evt-41', 'title': 'Design review', 'day': 'Thursday'}]


def write_skill(root, name, description, instructions, lines):
    """Write root/name/SKILL.md: its frontmatter, its instructions, then notes up to `lines` lines."""
    head = ['---', f'name: {name}', f'description: {description}', '---', *instructions]
    notes = [f'Note {n}.' for n in range(1, lines - len(head) + 1)]
    (root / name).mkdir()
    (root / name / 'SKILL.md').write_text('\n'.join(head + notes) + '\n', encoding='utf-8')
    return Skill.load(root / name)


with TemporaryDirectory() as folder:
    skills = [write_skill(Path(folder), *skill) for skill in SKILLS]
    on_disk = [f"{skill.name} ({len(skill.read().splitlines())} lines)" for skill in skills]
    tools = [Tool('calendar_search', 'Search calendar events.',
                  {'type': 'object', 'properties': {'query': {'type': 'string'}}}, lambda query: EVENTS),
             Tool('calendar_cancel', 'Cancel a calendar event.',
                  {'type': 'object', 'properties': {'event_id': {'type': 'string'}}}, lambda event_id: 'cancelled')]
    # No tool search here: every tool is offered, and the catalog adds read_skill and lists the skills.
    catalog = Catalog(tools, skills, search=lambda context: False)
    requests = []
    script = sequence_chat([[('read_skill', {'name': 'calendar'})],
                            [('calendar_search', {'query': 'design review'})],
                            [('calendar_cancel', {'event_id': 'evt-41'})],
                            'Cancelled Thursday’s design review.'])

    def chat(**kwargs):
        requests.append(kwargs)
        return script(**kwargs)

    agent = Agent(model='offline', client=ScriptedClient(chat), tools=catalog.tools(), hooks=[catalog.hook()],
                  system_prompt='You are a helpful assistant.', compact_at=None)
    result = agent.run('Cancel Thursday’s design review.')

calls = {call['id']: call['function'] for message in result.messages for call in message.get('tool_calls') or []}
replies = [(calls[message['tool_call_id']], message['content']) for message in result.messages
           if message['role'] == 'tool']
print('Skills on disk:', ', '.join(on_disk))
print('Offered:', ', '.join(tool['function']['name'] for tool in requests[0]['tools']))
print('System prompt:')
for line in requests[0]['messages'][0]['content'].splitlines():
    print(f'  {line}' if line else '')
read = []
for call, content in replies:
    arguments = json.loads(call['arguments'])
    if call['name'] == 'read_skill':
        read.append(arguments['name'])
        text = json.loads(content)['text'].splitlines()
        print(f"read_skill {arguments['name']}: {len(text)} lines; its first instruction: {text[4]}")
    else:
        print(f"{call['name']} {call['arguments']}: {content}")
print('Never read:', ', '.join(name for name, *_ in SKILLS if name not in read))
print('Answer:', result.content)
