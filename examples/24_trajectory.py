"""Phase 16, offline: the write is refused and the answer still says "Saved."; only the backend shows nothing was saved."""
from agent import Agent, Tool
from agent.ext.evals import EvalTask, run_eval
from agent.ext.observability import Budget, Trace
from examples._offline import sequence_chat

world = {'saved': False}
def write_file(path, text):
    raise OSError('read-only file system')  # the reports folder refuses every write
agent = Agent(model='offline', tools=[Tool('write_file', 'Write a file', {}, write_file)],
              hooks=[Budget(1000, reserve_output=32), Trace()], compact_at=None)
task = EvalTask('save', 1, 'Save the Q3 report.', ({'type': 'equals', 'value': 'Saved.'},))
def save_fixture(task, trial):
    return sequence_chat([[('write_file', {'path': 'reports/q3.md', 'text': 'Q3 report'})], 'Saved.'],
                         usage={'prompt_tokens': 40, 'completion_tokens': 8})
report = run_eval(agent, [task], fixture=save_fixture, observe=lambda: dict(world),
    grade=lambda trial: [] if trial.environment['saved'] else ['backend file was not saved'])
trial = report.tasks[0].trials[0]
print('write:', next(message['content'] for message in trial.messages if message['role'] == 'tool'))
print('answer:', trial.answer)
print('outcome:', trial.outcome)
print('environment:', trial.environment['saved'])
print('trace preparations:', sum(row['kind'] == 'request_preparation' for row in trial.audit))
print('source:', report.source)
