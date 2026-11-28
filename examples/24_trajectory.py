"""Phase 16, offline: the write is refused and the answer still says "Saved."; the folder shows nothing was saved.

Then six trials of the same task, each scripted to end another way. The score counts the five that did not pass
alike; each trial's record tells them apart: an answer with no call, a refused write, a missing package, a file in
the wrong place, and a run out of turns.
"""
from agent import Agent, Tool
from agent.ext.evaluation.evals import OUTCOMES, EvalTask, failure_cause, run_eval
from agent.ext.evaluation.observability import Budget, Trace
from examples._offline import sequence_chat

world = {'files': []}  # the reports folder, which the refused write never reaches
def write_file(path, text):
    raise OSError('read-only file system')  # the reports folder refuses every write
agent = Agent(model='offline', tools=[Tool('write_file', 'Write a file', {}, write_file)],
              hooks=[Budget(1000, reserve_output=32), Trace()], compact_at=None)
task = EvalTask('save', 1, 'Save the Q3 report.', ({'type': 'equals', 'value': 'Saved.'},), max_turns=4)
def save_fixture(task, trial):
    return sequence_chat([[('write_file', {'path': 'reports/q3.md', 'text': 'Q3 report'})], 'Saved.'],
                         usage={'prompt_tokens': 40, 'completion_tokens': 8})
report = run_eval(agent, [task], fixture=save_fixture, observe=lambda: dict(world),
    grade=lambda trial: [] if 'reports/q3.md' in trial.environment['files'] else ['no reports/q3.md'])
trial = report.tasks[0].trials[0]
print('write:', next(message['content'] for message in trial.messages if message['role'] == 'tool'))
print('answer:', trial.answer)
print('outcome:', trial.outcome)
print('environment:', trial.environment)
print('trace preparations:', sum(row['kind'] == 'request_preparation' for row in trial.audit))
check = [row for row in trial.audit if row['kind'] == 'budget'][1]  # Budget's arithmetic before the second request
spent, size, out = check['reported_spent'], check['estimated_input'], check['reserved_output']
print(f'budget before request 2: {spent} reported + {size} input + {out} output = {spent + size + out} of 1000')
print('usage reported:', ', '.join(str(usage['prompt_tokens'] + usage['completion_tokens']) for usage in trial.usage))
print('source:', report.source)

# Six more trials, in a folder that takes every write but trial 3's.
folder = {'files': [], 'writable': True}
def save(path, text):
    if not folder['writable']:
        raise OSError('read-only file system')
    folder['files'].append(path)
    return f'saved {path}'
def export_pdf(path):  # as `import reportlab` fails where the PDF package is not installed
    raise ModuleNotFoundError("No module named 'reportlab'", name='reportlab')
def reset(task, trial):
    folder.update(files=[], writable=trial != 3)
WRITE = [('write_file', {'path': 'reports/q3.md', 'text': 'Q3 report'})]
SCRIPTS = {1: [WRITE, 'Saved.'],  # passes
           2: ['Saved.'],  # answers at once
           3: [WRITE, 'Saved.'],  # the folder refuses the write
           4: [[('export_pdf', {'path': 'reports/q3.pdf'})], 'Saved.'],
           5: [[('write_file', {'path': 'q3.md', 'text': 'Q3 report'})], 'Saved.'],  # outside reports/
           6: [[('write_file', {'path': f'reports/draft-{n}.md', 'text': 'Q3'})] for n in range(1, 5)]}
worker = Agent(model='offline', tools=[Tool('write_file', 'Write a file', {}, save),
                                       Tool('export_pdf', 'Export the report as a PDF', {}, export_pdf)],
               hooks=[Trace()], compact_at=None)
report = run_eval(worker, [task], trials=len(SCRIPTS), fixture=lambda task, trial: sequence_chat(SCRIPTS[trial]),
                  prepare=reset, observe=lambda: dict(folder),
                  grade=lambda trial: [] if 'reports/q3.md' in trial.environment['files'] else ['no reports/q3.md'])
summary = report.tasks[0]
print('trials:', ', '.join(f'{outcome} {summary.count(outcome)}' for outcome in OUTCOMES))
for trial in summary.trials:
    if trial.outcome != 'passed':
        print(f'trial {trial.trial}: {trial.outcome}, {failure_cause(trial)}')
