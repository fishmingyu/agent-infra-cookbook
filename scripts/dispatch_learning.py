"""Generate an authored browser replay from real public Swarm, Board and ChildJournal operations.

Run `uv run python -m scripts.dispatch_learning` to refresh the checked-in JSON. Fault injection raises a
BaseException after a public boundary; the separate runtime tests exercise actual process death. All model
replies are local ScriptedClient fixtures. Identities are normalized by admission order, never guessed from
message text. Probes must leave the entire captured state unchanged, including committed event counts.
Request counters, the virtual clock and controlled-thread liveness are fixture observations alongside the
durable journal records; reopening this fixture does not establish a runtime request-accounting contract.
"""

from dataclasses import dataclass
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from threading import Event, Thread

from agent import Agent, ScriptedClient, Tool
from agent.ext.children import ChildDefinition, ChildJournal
from agent.ext.coordination import Board
from agent.ext.swarm import Swarm
from examples._offline import sequence_chat


ROOT = Path(__file__).resolve().parents[1]
OUTPUT = ROOT / 'book/learn/dispatch-fixture.json'
SOURCES = {'a': 'Source A', 'b': 'Source B', 'join': 'Source A + Source B', 'later': 'Unrelated newer notes'}
ACTIONS = {
    'reserve': ('Reserve a worker slot', 'Swarm.prepare'),
    'dispatch': ('Dispatch the admitted input', 'Swarm.activate'),
    'reopen': ('Reopen the saved journals', 'Swarm / Board / ChildJournal constructors'),
    'recover': ('Recover after the old owner stopped', 'Swarm.recover'),
    'settle': ('Verify and settle the saved result', 'Swarm.settle'),
    'cancel': ('Cancel admission and publication', 'Swarm.cancel'),
    'retire': ('Retire the stopped owner’s slot', 'Swarm.retire'),
    'approve': ('Approve the exact pending tool call', 'ChildJournal.resolve_approval'),
    'retry': ('Host grant: effects reconciled; retry once', 'Swarm.retry'),
    'validate': ('Host verifier: reviewed evidence now passes', 'Board.verify configuration'),
    'expire': ('Advance the clock past the lease', 'Injected host clock'),
    'fence': ('Fence the expired Board claim', 'Board.recover'),
    'join': ('Stop and join the old invocation', 'Host cancellation/cleanup'),
    'dependent': ('Run the newly ready comparison', 'Swarm.run_ready'),
    'followup': ('Queue a separate child follow-up', 'ChildJournal.send'),
    'overwrite': ('Publish a later edit to the same artifact', 'Board.publish on a different task'),
    'old-claim': ('Try publishing with the old claim', 'Board.publish with claim 1'),
}


@dataclass(frozen=True)
class Case:
    id: str
    title: str
    description: str
    routes: tuple[tuple[str, ...], ...]
    boundary: str | None = None
    replay_safe: bool = True


FINISH = ('settle', 'dependent')
CASES = (
    Case('publish', 'Artifact committed; return lost',
         'The Board saved the verified artifact, but the dispatch slot still looks occupied.', (
             ('reserve', 'dispatch', 'settle', 'reopen', *FINISH),
             ('reserve', 'dispatch', 'settle', 'reopen', 'overwrite', *FINISH),
             ('reserve', 'dispatch', 'settle', 'reopen', 'cancel', 'retire')), boundary='publish'),
    Case('outcome', 'Child answer saved; host record lost',
         'The original child input has an answer. The dispatch journal still says active.', (
             ('reserve', 'dispatch', 'reopen', 'recover', *FINISH),
             ('reserve', 'dispatch', 'reopen', 'followup', 'recover', *FINISH),
             ('reserve', 'dispatch', 'reopen', 'cancel', 'retire')), boundary='outcome'),
    Case('model', 'Interrupted inference; safe continuation',
         'One authored request started, but no answer was saved. The enclosing task and child permit replay.', (
             ('reserve', 'dispatch', 'reopen', 'recover', 'dispatch', *FINISH),
             ('reserve', 'dispatch', 'reopen', 'cancel', 'retire')), boundary='model'),
    Case('unsafe', 'Interrupted inference; task vetoes replay',
         'The child permits replay, but the Board task does not. Stopping the old owner is insufficient consent.', (
             ('reserve', 'dispatch', 'reopen', 'recover'),
             ('reserve', 'dispatch', 'reopen', 'recover', 'retry', 'dispatch', *FINISH),
             ('reserve', 'dispatch', 'reopen', 'recover', 'cancel', 'retire')),
         boundary='model', replay_safe=False),
    Case('claim', 'Claim committed; return lost',
         'The task is claimed, while the dispatch still says prepared. No child or model request exists yet.', (
             ('reserve', 'dispatch', 'reopen', 'dispatch', *FINISH),
             ('reserve', 'dispatch', 'reopen', 'cancel', 'retire')), boundary='claim'),
    Case('admit', 'Child admitted; return lost',
         'A stable child already exists, although its identity has not reached the dispatch record.', (
             ('reserve', 'dispatch', 'reopen', 'dispatch', *FINISH),
             ('reserve', 'dispatch', 'reopen', 'cancel', 'retire')), boundary='admit'),
    Case('approval', 'Exact-call approval pauses execution',
         'The model requested an idempotent fixture write. No effect occurs until the host approves that call.', (
             ('reserve', 'dispatch', 'settle', 'approve', 'retry', 'dispatch', *FINISH),
             ('reserve', 'dispatch', 'settle', 'cancel', 'retire'))),
    Case('verifier', 'Candidate saved; verifier rejects it',
         'A completed conversation is not a verified artifact. Rechecking saved evidence needs no new inference.', (
             ('reserve', 'dispatch', 'settle', 'validate', 'retry', *FINISH),
             ('reserve', 'dispatch', 'settle', 'cancel', 'retire'))),
    Case('lease', 'Lease expired; old invocation still running',
         'The fixture holds an actual local worker thread. Expiry fences authority without freeing its slot.', (
             ('reserve', 'dispatch', 'expire', 'fence', 'join', 'settle', 'retire',
              'reserve', 'dispatch', *FINISH),
             ('reserve', 'dispatch', 'expire', 'cancel', 'join', 'retire'))),
)


class BoundaryExit(BaseException):
    pass


class Lab:
    def __init__(self, root, case):
        self.root, self.case = root, case
        self.now, self.model_starts, self.opens, self.crashed = 100, 0, 0, False
        self.accepts = case.id != 'verifier'
        self.entered, self.release = Event(), Event()
        self.thread, self.thread_error = None, None
        self.effects, self.model_tasks = set(), {}
        self.open()
        self.board.add('b', 'Host-supplied verified Source B', replay_safe=True)
        self.board.claim('bo', 'b', 0)
        self.board.publish('bo', 'b', 1, 'b', 0, SOURCES['b'])
        self.board.add('a', 'Read Source A', replay_safe=case.replay_safe)
        self.board.add('join', 'Compare the verified source revisions', needs=['a', 'b'], replay_safe=True)
        for task in ('b', 'a', 'join'):
            self.swarm.register(task, 'reader')

    def open(self):
        self.opens += 1
        self.board = Board(self.root / 'board.sqlite', self.root / 'drafts', ['ada', 'bo'],
                           lease_seconds=10, clock=lambda: self.now,
                           verify=lambda task, candidate: (task['id'] != 'a' or self.accepts)
                           and candidate['content'] == SOURCES[task['id']])
        tool = Tool('save_note', 'Save a fixture note by stable operation id',
                    {'type': 'object', 'properties': {'operation_id': {'type': 'string'}},
                     'required': ['operation_id']}, self.effect, needs_approval=True)
        definition = ChildDefinition('reader', 'Read frozen source data',
                                     Agent(client=ScriptedClient(self.respond), tools=[tool], compact_at=None),
                                     replay_safe=True, replay_safe_tools=frozenset({'save_note'}))
        self.children = ChildJournal(self.root / 'children.sqlite', [definition], parent='lesson')
        self.swarm = Swarm(self.root / 'swarm.sqlite', self.board, self.children,
                           {'ada': 'reader', 'bo': 'reader'}, capacity=1)
        for owner, name, boundary in ((self.board, 'claim', 'claim'), (self.children, 'admit', 'admit'),
                                      (self.children, 'activate', 'outcome'), (self.board, 'publish', 'publish')):
            original = getattr(owner, name)
            def call(*args, _original=original, _boundary=boundary, **kwargs):
                result = _original(*args, **kwargs)
                if self.case.boundary == _boundary and not self.crashed and self.swarm.dispatches():
                    self.crashed = True
                    raise BoundaryExit(_boundary)
                return result
            setattr(owner, name, call)

    def effect(self, operation_id):
        self.effects.add(operation_id)
        return {'saved': operation_id}

    def respond(self, messages, **options):
        self.model_starts += 1
        prompt = json.loads(next(message['content'] for message in messages if message['role'] == 'user'))
        self.model_tasks[prompt['task']] = self.model_tasks.get(prompt['task'], 0) + 1
        if self.case.boundary == 'model' and not self.crashed:
            self.crashed = True
            raise BoundaryExit('model')
        if self.case.id == 'lease' and self.model_starts == 1:
            self.entered.set()
            if not self.release.wait(5):
                raise RuntimeError('fixture worker was not joined')
        if self.case.id == 'approval' and prompt['task'] == 'a' and not any(m['role'] == 'tool' for m in messages):
            return sequence_chat([[('save_note', {'operation_id': 'source-a-note'})]])(messages=messages, **options)
        text = (' + '.join(row['content'] for row in prompt['dependencies'])
                if prompt['dependencies'] else SOURCES[prompt['task']])
        return sequence_chat([text])(messages=messages, **options)

    def current(self):
        rows = [row for row in self.swarm.dispatches() if row['task'] == 'a']
        return rows[-1] if rows else None

    def source_child(self):
        row = self.current()
        if row is None:
            return None
        return next((child for child in self.children.children() if child['request'] == 'swarm:' + row['id']), None)

    def action(self, name):
        row = self.current()
        if name == 'reserve':
            self.swarm.prepare()
        elif name == 'dispatch':
            if self.case.id == 'lease' and self.thread is None:
                def run():
                    try:
                        self.swarm.activate(row['id'])
                    except BaseException as error:
                        self.thread_error = error
                self.thread = Thread(target=run)
                self.thread.start()
                if not self.entered.wait(5):
                    raise RuntimeError('fixture worker did not enter the model')
            else:
                self.swarm.activate(row['id'])
        elif name == 'reopen':
            self.board.close()
            self.open()
        elif name in ('recover', 'retry', 'retire'):
            getattr(self.swarm, name)(row['id'], row['revision'], actor='lesson host',
                                     reason='old invocation stopped; fixture effects reconciled' if name == 'retry'
                                     else 'fixture host observed old invocation stop')
        elif name == 'settle':
            self.swarm.settle(row['id'])
        elif name == 'cancel':
            self.swarm.cancel(row['id'], actor='lesson host', reason='close this fixture dispatch')
        elif name == 'approve':
            child = self.source_child()
            [approval] = self.children.approvals(child['id'])
            self.children.resolve_approval(child['id'], approval['id'], True, actor='lesson host')
        elif name == 'validate':
            self.accepts = True
        elif name == 'expire':
            self.now = 111
        elif name == 'fence':
            task = next(task for task in self.board.tasks() if task['id'] == 'a')
            self.board.recover('a', task['revision'])
        elif name == 'join':
            self.release.set()
            self.thread.join(5)
            if self.thread.is_alive():
                raise RuntimeError('fixture worker did not stop')
            if self.thread_error is not None:
                raise self.thread_error
        elif name == 'dependent':
            self.swarm.run_ready()
        elif name == 'followup':
            self.children.send(self.source_child()['id'], 'follow-up', 'This is a separate input; do not dispatch it.')
        elif name == 'overwrite':
            self.board.add('later', 'Publish a different artifact revision')
            self.board.claim('bo', 'later', 0)
            self.board.publish('bo', 'later', 1, 'a', 1, SOURCES['later'])
        elif name == 'old-claim':
            self.board.publish('ada', 'a', 1, 'a', self.board.artifact('a')['revision'], SOURCES['a'])
        else:
            raise ValueError('unknown authored action')

    def snapshot(self):
        dispatches, children = self.swarm.dispatches(), self.children.children()
        child_names = {child['id']: f'child-{i + 1}' for i, child in enumerate(children)}
        rows = []
        for i, row in enumerate(dispatches):
            intent, result = row['intent'], row['result']
            rows.append({'id': f'dispatch-{i + 1}', 'task': row['task'], 'worker': row['worker'],
                         'revision': row['revision'], 'status': row['status'], 'cancelled': bool(row['cancelled']),
                         'child': child_names.get(row['child']), 'input': row['input_id'],
                         'claim_revision': intent['expected_revision'] + 1,
                         'claim_receipt': self.board.claim_receipt(row['id']) is not None,
                         'publication': self.board.publication(row['task'], intent['expected_revision'] + 1),
                         'prompt': json.loads(intent['prompt']),
                         'result': {key: result[key] for key in ('status', 'answer', 'source', 'attempt', 'usage')}
                         if result else None, 'events': len(self.swarm.events(row['id']))})
        members = []
        for child in children:
            inputs = self.children.inputs(child['id'])
            request = next(row['id'] for row in dispatches if 'swarm:' + row['id'] == child['request'])
            dispatch_name = next(f'dispatch-{i + 1}' for i, row in enumerate(dispatches) if row['id'] == request)
            members.append({'id': child_names[child['id']], 'dispatch': dispatch_name,
                            'cancelled': bool(child['cancel_requested']),
                            'inputs': [{key: item[key] for key in ('id', 'revision', 'status', 'attempts')} |
                                       {'answer_saved': item['record'] is not None and
                                        item['record']['status'] == 'completed'} for item in inputs],
                            'approvals': len(self.children.approvals(child['id'])),
                            'outcomes': len(self.children.outcomes(child['id']))})
        return {'clock': self.now, 'host_opens': self.opens, 'model_starts': self.model_starts,
                'source_starts': self.model_tasks.get('a', 0), 'comparison_starts': self.model_tasks.get('join', 0),
                'effects': len(self.effects), 'billing_usage': None, 'capacity': 1,
                'owner_alive': self.thread is not None and self.thread.is_alive(),
                'verifier_accepts': self.accepts, 'task_replay_safe': self.case.replay_safe,
                'held': sum(row['status'] != 'released' for row in rows), 'dispatches': rows, 'children': members,
                'tasks': self.board.schedule(),
                'artifacts': {name: self.board.artifact(name) for name in ('a', 'b', 'join')}}

    def close(self):
        if self.thread is not None and self.thread.is_alive():
            self.release.set()
            self.thread.join(5)
            if self.thread.is_alive():
                raise RuntimeError('fixture worker leaked')
        self.board.close()


def probes(lab, state):
    row = lab.current()
    if row is None:
        return []
    candidates = []
    if state['held']:
        candidates.append(('reserve', 'Capacity remains reserved. No replacement dispatch was admitted.'))
    if state['owner_alive']:
        candidates.extend((('recover', 'Recovery is rejected while this host still knows the invocation is active.'),
                           ('retire', 'Stopping and joining the old invocation must precede slot retirement.')))
    elif row['status'] == 'active':
        candidates.append(('settle', 'An active dispatch has no collected candidate. Recover saved evidence first.'))
    elif row['status'] in ('returned', 'blocked'):
        candidates.append(('dispatch', 'This input is not queued for activation. No additional model request started.'))
    task = next(task for task in state['tasks'] if task['id'] == 'a')
    if lab.board.claim_receipt(row['id']) is not None:
        if task['status'] != 'running' or task['revision'] != 1 or state['clock'] >= 110:
            candidates.append(('old-claim',
                               'Historical claim 1 does not grant current, unexpired publication authority.'))
    checked = []
    for action, explanation in candidates:
        before = lab.snapshot()
        error = None
        try:
            lab.action(action)
        except ValueError as failure:
            error = str(failure)
        after = lab.snapshot()
        if before != after:
            raise AssertionError(f'{lab.case.id}: probe {action} changed persistent state')
        checked.append({'action': action, 'explanation': explanation, 'error': error})
    return checked


def explanation(action, before, after, lost):
    if lost:
        return f'Injected exit after {lost}. The preceding commits survive; the caller did not receive a return.'
    texts = {
        'reserve': 'A persistent slot is reserved. This operation creates no child or model request.',
        'reopen': 'The journals reopened. Loading saved work starts no model request and frees no occupied slot.',
        'approve': 'The host approved the exact stored tool call. Approval alone executes no tool and frees no slot.',
        'retry': ('The trusted host authorized one reconciled continuation. '
                  'Its child identity and attempt limit remain.'),
        'validate': 'The fixture verifier now accepts reviewed evidence. The saved candidate has not been regenerated.',
        'cancel': 'Admission and publication are fenced. Cancellation alone does not release the reserved slot.',
        'retire': 'After stopping old execution, the host retired its slot. Retirement is not task success.',
        'expire': 'The clock passed the deadline. The old invocation is still running and capacity remains held.',
        'fence': 'The Board advanced ownership. Its pending task does not create another worker slot.',
        'join': 'The controlled fixture invocation returned and was joined. Its old claim still cannot publish.',
        'followup': 'A follow-up was queued as a separate input. It cannot replace the original dispatch result.',
        'overwrite': ('The current artifact advanced to revision 2. '
                      'The producing task still has its revision-1 receipt.'),
        'dependent': ('The comparison consumed the producing source revisions '
                      'after verification released its dependencies.'),
    }
    row = next((row for row in reversed(after['dispatches']) if row['task'] == 'a'), None)
    if action == 'recover':
        if row['status'] == 'admitted':
            return 'No answer was saved. All enclosing replay policies permit a bounded continuation of the same input.'
        if row['status'] == 'returned':
            return 'The saved original answer was collected. No new model request is needed for this source.'
        return 'Recovery remains blocked. Stopping the old invocation did not override the task’s replay veto.'
    if action == 'settle':
        if row['status'] == 'released':
            return 'The matching publication receipt settled the source and freed its slot. The comparison may now run.'
        return 'No verified publication was accepted. The candidate, slot and blocked dependencies remain visible.'
    if action == 'dispatch':
        return ('The original input returned a saved outcome. A completed conversation still needs Board verification.'
                if not after['owner_alive'] else 'The fixture worker is in flight. Its model request has not returned.')
    return texts[action]


def build_fixture():
    cases = []
    for case in CASES:
        nodes = {}
        for route in case.routes:
            with TemporaryDirectory() as directory:
                lab = Lab(Path(directory), case)
                try:
                    prefix = []
                    for action in (*route, None):
                        key = '/'.join(prefix) or 'start'
                        state = lab.snapshot()
                        checked = probes(lab, state)
                        node = nodes.setdefault(key, {'state': state, 'edges': [], 'probes': checked})
                        assert node['state'] == state and node['probes'] == checked, (case.id, key)
                        if action is None:
                            break
                        lost = None
                        try:
                            lab.action(action)
                        except BoundaryExit as failure:
                            lost = str(failure)
                        prefix.append(action)
                        target = '/'.join(prefix)
                        edge = {'action': action, 'target': target,
                                'explanation': explanation(action, state, lab.snapshot(), lost)}
                        if edge not in node['edges']:
                            node['edges'].append(edge)
                finally:
                    lab.close()
        for node in nodes.values():
            node['probes'] = [probe for probe in node['probes'] if
                              probe['action'] not in {edge['action'] for edge in node['edges']}]
        cases.append({'id': case.id, 'title': case.title, 'description': case.description,
                      'start': 'start', 'nodes': nodes})
    return {'version': 1, 'prediction': {'case': 'publish', 'node': 'reserve/dispatch/settle', 'answer': 'reuse'},
            'scope': 'Authored offline fault-injection replay of public Python runtime interfaces.',
            'actions': {key: {'label': label, 'api': api} for key, (label, api) in ACTIONS.items()}, 'cases': cases}


def main():
    fixture = build_fixture()
    OUTPUT.write_text(json.dumps(fixture, ensure_ascii=True, separators=(',', ':')) + '\n')
    print(f"Generated {len(fixture['cases'])} cases and {sum(len(c['nodes']) for c in fixture['cases'])} checkpoints.")


if __name__ == '__main__':
    main()
