"""Phase 10, offline: a failed source does not release its dependent comparison."""
import json
from agent import Agent, ScriptedClient, Tool
from agent.ext.planning import Plan, Step
from examples._offline import sequence_chat

plan = Plan([Step('source', 'read', {'version': 0}), Step('compare', 'read', {'version': 1}, ('source',))],
            [Tool('read', 'Read a versioned source', {}, lambda version: {'valid': version == 1})],
            verify=lambda step, message: json.loads(message['content'])['valid'])
script = sequence_chat([[('run_step', {'id': 'source'})], [('run_step', {'id': 'compare'})],
    [('revise_step', {'id': 'source', 'arguments': {'version': 1}})],
    [('run_step', {'id': 'source'})], [('run_step', {'id': 'compare'})], 'Both steps verified.'])
result = Agent(model='offline', tools=plan.tools(), client=ScriptedClient(script), compact_at=None).run('Compare.')
print('verification history:', ', '.join(row['status'] for row in plan.history))
print('revisions:', plan.revisions)
print('answer:', result.content)
