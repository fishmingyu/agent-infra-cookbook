"""Offline: a policy agent served over A2A, found by its agent card, and given a question as a remote subagent.

The server is a real HTTP server on loopback: A2AServer serves the agent's card and answers JSON-RPC. The parent
reads the card through RemoteAgent, spawns the remote agent as it would a local child and waits for its answer. The
policy agent's tool takes a moment, as a real one does, so the server first answers with a task still at work, and the
client asks for it again. The tool and the history stay on the policy agent's side: the parent sees only the answer.
Then the same client streams a second question and prints each update as it comes. Scripted replies stand in for both
models.
"""

import json
import time

from agent import Agent, ScriptedClient, Tool
from agent.ext.agents.a2a import A2AServer, RemoteAgent, artifact_text
from agent.ext.agents.subagents import Subagent, Subagents
from examples._offline import sequence_chat

POLICY = 'Taxis to and from the airport are reimbursable. The hotel minibar is not. Meals: up to 60 EUR a day.'


def read_the_policy():
    time.sleep(0.03)
    return POLICY


read_policy = Tool('read_policy', 'Read the expense rules.', {'type': 'object', 'properties': {}}, read_the_policy)
policy = Agent(model='offline', tools=[read_policy], compact_at=None, client=ScriptedClient(sequence_chat([
    [('read_policy', {})], 'No. The hotel minibar is not reimbursable under the expense rules.',
    [('read_policy', {})], 'Yes. Taxis to and from the airport are reimbursable.'])))
skills = [{'id': 'expense-rules', 'name': 'Expense rules', 'description': 'Answers what the expense rules cover.',
           'tags': ['expenses', 'policy'], 'examples': ['Is the hotel minibar reimbursable?']}]

with A2AServer(policy, name='policy', description='Answers questions about the expense rules.',
               skills=skills) as server:
    remote = RemoteAgent(server.url)
    face = remote.card['supportedInterfaces'][0]
    print('Agent card:', remote.name, '-', remote.description)
    print('Interface:', face['protocolBinding'], face['protocolVersion'], face['url'].removeprefix(server.url))
    print('Skills:', ', '.join(skill['id'] for skill in remote.card['skills']))

    subagents = Subagents([Subagent('policy', remote.about(), remote)])
    parent = Agent(model='offline', tools=subagents.tools(), inbox=subagents.finished, compact_at=None,
                   client=ScriptedClient(sequence_chat([
                       [('spawn_agent', {'agent': 'policy', 'task': 'Is the hotel minibar reimbursable?'})],
                       [('wait_agent', {'id': 'agent-1', 'timeout': 10})],
                       'No: the expense rules exclude the minibar.'])))
    result = parent.run('Can I expense the hotel minibar?')
    waited = json.loads([m['content'] for m in result.messages if m['role'] == 'tool'][-1])
    print('wait_agent:', waited['status'], '-', waited['answer'])
    print('Parent answer:', result.content)
    first = next(iter(server.tasks.values()))
    print('Task on the server:', first.state, 'with', len(first.history), 'messages; tool calls stay there')
    subagents.close()

    print('Streaming a second question:')
    for event in remote.stream('Is a taxi to the airport reimbursable?'):
        kind = next(iter(event))
        if kind == 'task':
            print(' task', event['task']['status']['state'])
        elif kind == 'statusUpdate':
            status = event['statusUpdate']['status']
            note = ''.join(part['text'] for part in status.get('message', {}).get('parts', []))
            print(' statusUpdate', status['state'] + (f' ({note})' if note else ''))
        else:
            print(' artifactUpdate', artifact_text({'artifacts': [event['artifactUpdate']['artifact']]}))
