"""Phase 16, offline: matching final text cannot prove the requested backend change happened."""
from agent import Agent, ScriptedClient
from agent.ext.evals import EvalTask, run_eval
from agent.ext.observability import Budget, Trace
from examples._offline import sequence_chat

world = {'saved': False}
agent = Agent(model='offline', hooks=[Budget(1000, reserve_output=32), Trace()], compact_at=None)
task = EvalTask('save', 1, 'Save the file.', ({'type': 'equals', 'value': 'Saved.'},))
def save_fixture(task, trial):
    return sequence_chat(['Saved.'])
report = run_eval(agent, [task], fixture=save_fixture, observe=lambda: dict(world),
    grade=lambda trial: [] if trial.environment['saved'] else ['backend file was not saved'])
trial = report.tasks[0].trials[0]
print('answer:', trial.answer)
print('outcome:', trial.outcome)
print('environment:', trial.environment['saved'])
print('trace preparations:', sum(row['kind'] == 'request_preparation' for row in trial.audit))
print('source:', report.source)
