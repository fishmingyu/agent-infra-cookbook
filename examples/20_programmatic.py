"""Phase 12, offline: tool intermediates stay inside a bounded orchestration program."""
from agent import Agent, ScriptedClient, Tool
from agent.ext.program import ProgramTools
from examples._offline import sequence_chat

program = ProgramTools([Tool('members', 'List members', {}, lambda: ['ada', 'bo']),
    Tool('expense', 'Get approved expenses', {}, lambda member: {'amount': 7 if member == 'ada' else 5,
                                                               'detail': 'private intermediate'})])
code = ('people = members()\ntotal = 0\nfor person in people:\n'
        '    row = expense(member=person)\n    total = total + row["amount"]\nresult = total')
agent = Agent(model='offline', tools=program.tools(), compact_at=None,
    client=ScriptedClient(sequence_chat([[('run_program', {'code': code})], 'Approved total: 12.'])))
result = agent.run('Add expenses.')
print('model requests:', result.turns)
print('intermediate leaked:', 'private intermediate' in str(result.messages))
print('answer:', result.content)
