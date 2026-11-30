"""Phase 12, offline: the model writes one tool program, which calls members() once and expense() three times. Only
its result, the total and the count of calls, enters the conversation, and no expense row does, so two model requests
do what five would one call at a time, or three with the expense calls made in parallel.
"""
from agent import Agent, ScriptedClient, Tool
from agent.ext.scale.program import ProgramTools
from examples._offline import sequence_chat

amounts = {'ada': 310, 'bo': 275, 'cy': 420}
program = ProgramTools([Tool('members', 'List members', {}, lambda: list(amounts)),
    Tool('expense', 'Get approved expenses', {}, lambda member: {'amount': amounts[member],
                                                               'detail': 'private intermediate'})])
code = ('total = 0\nfor person in members():\n'
        '    row = expense(member=person)\n    total = total + row["amount"]\nresult = total')
agent = Agent(model='offline', tools=program.tools(), compact_at=None,
    client=ScriptedClient(sequence_chat([[('run_program', {'code': code})], 'Approved total: $1,005.'])))
result = agent.run('Total the approved expenses for my team.')
print('model requests:', result.turns)
print('program result:', next(m['content'] for m in result.messages if m['role'] == 'tool'))
print('intermediate leaked:', 'private intermediate' in str(result.messages))
print('answer:', result.content)
