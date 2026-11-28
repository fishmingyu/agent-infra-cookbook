"""Phase 17, always offline: validate three native formats, abstain, then enter a real specialist loop."""

from agent import Agent, ScriptedClient
from agent.ext.decisions.decisions import ChoicePolicy, evaluate_choices
from agent.model.decisions import Question, parse_decision
from examples._offline import decision_reply, sequence_chat

question = Question('route', 'choice', 'Which queue should handle this ticket?',
                    choices={'billing': 'Charges and refunds', 'technical': 'Product failures'})
policy = ChoicePolicy(min_probability=0.85, min_margin=0.2)
for provider in ('jev', 'pplx', 'openai'):
    answer = parse_decision(decision_reply(provider, 0.95), provider, [question]).answers['route']
    print(f'{provider}: {policy.select(answer)}')

ambiguous = parse_decision(decision_reply('jev', 0.55), 'jev', [question]).answers['route']
print('ambiguous:', policy.select(ambiguous))

samples = [(parse_decision(decision_reply('pplx', p), 'pplx', [question]).answers['route'], truth)
           for p, truth in ((0.9, 'billing'), (0.8, 'technical'), (0.55, 'billing'))]
report = evaluate_choices(samples, policy)
print(f"fixture coverage: {report['coverage']:.2f}; selective error: {report['selective_error']:.2f}")

route = policy.select(answer)
specialists = {'billing': Agent(model='offline', system_prompt='Explain billing issues; do not issue refunds.',
                               compact_at=None)}
result = specialists[route].run('Explain a duplicate charge.', client=ScriptedClient(sequence_chat([
    'Check the two ledger entries before requesting a refund.'])))
print('specialist:', result.content)
print('refund effects: 0; fixture results do not measure a live decision model')
