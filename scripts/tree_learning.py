"""Generate canonical owned-tree snapshots from public APIs; model replies and selected UI views are authored."""

import argparse
from concurrent.futures import ThreadPoolExecutor
from copy import deepcopy
import json
from pathlib import Path
import sqlite3
from tempfile import TemporaryDirectory
from threading import Event

from agent import Hook
from agent.context.branches import BranchJournal
from importlib import import_module

DESTINATION = Path(__file__).resolve().parents[1] / 'book/learn/tree-fixture.json'
CASES = [
    (
        'switched',
        'Switch to branch B',
        'A asked the reviewer. Only the displayed branch changes.',
        'May branch B receive the reviewer’s first report?',
        'original',
        'The accepted input retains A as its reply destination. The current UI view grants no routing authority.',
    ),
    (
        'later_request',
        'B sends a later request',
        'Creation ancestry stays fixed, while B admits a new input.',
        'May B receive the reviewer’s second report?',
        'proceed',
        'Yes. The second input freezes B as its own destination; the first input still belongs to A.',
    ),
    (
        'inherited',
        'A saved receipt appears in a fork',
        'A new branch inherits a notice already saved in A.',
        'May the inherited branch acknowledge A’s original delivery?',
        'hold',
        'An inherited notice has A’s destination identity. Only A’s own receipt can acknowledge that outbox row.',
    ),
    (
        'capacity',
        'The parent occupies the only slot',
        'The reviewer admitted a checker and is still answering.',
        'May the host activate the checker before the reviewer returns?',
        'hold',
        'The entire descendant tree shares one pool. '
        'Admission does not create another capacity pool or wait for a slot.',
    ),
    (
        'cancel',
        'Close the subtree during a response',
        'The checker’s final scripted response is in flight.',
        'Does cancellation immediately free the occupied slot?',
        'hold',
        'The late answer remains known evidence, while the fenced slot stays held until stopped-owner reconciliation.',
    ),
    (
        'recover',
        'Reconcile the stopped invocation',
        'The checker returned a saved answer after cancellation; its owner has joined.',
        'May the host release this exact slot without another model request?',
        'proceed',
        'Exact revision recovery reuses the known answer. '
        'It does not reopen the subtree or settle unknown external spend.',
    ),
    (
        'stale',
        'Reuse a finished caller’s tool',
        'A cached spawn tool belongs to an invocation that already returned.',
        'May that cached tool create another descendant?',
        'hold',
        'The local invocation scope has ended. A member id or old slot cannot renew that caller’s authority.',
    ),
    (
        'repair',
        'Child admission committed; tree binding failed',
        'A real SQLite trigger rejects the cross-journal acknowledgment.',
        'May explicit repair reuse the reserved child and input identities?',
        'proceed',
        'The prepared intent is stable. Repair finds the same child admission before dispatching anything.',
    ),
    (
        'copied_store',
        'Copy A’s SQLite database',
        'The copied file preserves journal and branch ids.',
        'May this different file acknowledge the original branch’s report?',
        'hold',
        'Root binding includes actual storage and journal identity. '
        'A copy cannot consume the original destination’s report.',
    ),
]


def scenario(key, title, intro, question, outcome, feedback):
    with TemporaryDirectory() as directory:
        path = Path(directory)
        entered, release = Event(), Event()

        def pause(role, messages):
            waiting = key == 'capacity' and role == 'reviewer' and any(m['role'] == 'tool' for m in messages)
            waiting |= key in ('cancel', 'recover') and role == 'checker' and any(m['role'] == 'tool' for m in messages)
            if waiting:
                entered.set()
                if not release.wait(5):
                    raise RuntimeError('fixture owner was not released')

        tree, a, b, requests, effects, peaks = import_module('examples.39_child_tree').demo(path, on_reply=pause)
        frames, selected = [], 'A'

        def snapshot(action, explanation, error=None):
            members = tree.members()
            names = {n['id']: n['path'] for n in members}
            branch_names = {branch['id']: branch['name'] for branch in tree.branches.branches()}
            receipts = {}
            for branch_id, branch_name in branch_names.items():
                saved = tree.branches.open(branch_name).get_items()
                targets = [
                    entry['tree_event']['target']
                    for entry in saved
                    if entry.get('role') == 'notice' and entry.get('tree_event', {}).get('tree') == tree.journal_id
                ]
                receipts[branch_name] = {
                    'own': targets.count(branch_id),
                    'inherited': sum(target != branch_id for target in targets),
                }
            inputs = tree.inputs()
            aliases = {item['id']: f'i{index+1}' for index, item in enumerate(inputs)}

            def target(kind, id):
                return branch_names[id] if kind == 'branch' else names[id]

            nodes = []
            for node in members:
                execution = tree.get(node['id'])['execution']
                nodes.append(
                    {
                        'id': names[node['id']],
                        'parent': names.get(node['parent']),
                        'name': node['name'],
                        'definition': node['definition'],
                        'depth': node['depth'],
                        'stage': node['stage'],
                        'closed': bool(node['closed']),
                        'status': execution['status'] if execution else None,
                    }
                )
            admitted = [
                {
                    'id': aliases[item['id']],
                    'member': names[item['member']],
                    'request': item['request'],
                    'requester': names[item['requester']],
                    'target_kind': item['target_kind'],
                    'target': target(item['target_kind'], item['target']),
                    'stage': item['stage'],
                    'child_input': item['child_input'],
                }
                for item in inputs
            ]
            slots = [
                {
                    'id': f's{index+1}',
                    'member': names[slot['member']],
                    'input': aliases[slot['input']],
                    'revision': slot['revision'],
                    'state': slot['state'],
                    'cancelled': bool(slot['cancelled']),
                }
                for index, slot in enumerate(tree.slots())
            ]
            deliveries = []
            for receipt_alias, item in enumerate(tree.deliveries(), 1):
                record = item['record']
                deliveries.append(
                    {
                        'id': receipt_alias,
                        'from': names[record['id']],
                        'input': aliases[item['input']],
                        'target_kind': item['target_kind'],
                        'target': target(item['target_kind'], item['target']),
                        'acked': bool(item['acked']),
                        'status': record['status'],
                        'answer': record['answer'],
                        'source': record['source'],
                        'turns': record['turns'],
                        'usage': record['usage'],
                    }
                )
            frames.append(
                deepcopy(
                    {
                        'case_title': title,
                        'action': action,
                        'explanation': explanation,
                        'selected_view': selected,
                        'members': nodes,
                        'inputs': admitted,
                        'slots': slots,
                        'capacity': tree.limits['capacity'],
                        'deliveries': deliveries,
                        'branch_receipts': receipts,
                        'requests': requests,
                        'effects': effects,
                        'error': error,
                    }
                )
            )

        if key == 'repair':
            with sqlite3.connect(tree.path) as db:
                db.execute(
                    "CREATE TRIGGER fail_bind BEFORE UPDATE OF stage ON tree_inputs "
                    "WHEN NEW.stage='admitted' BEGIN SELECT RAISE(ABORT, 'fixture binding failure'); END"
                )
            try:
                tree.branch(a).spawn('review', 'reviewer', 'Review the evidence', name='reviewer')
            except sqlite3.IntegrityError as error:
                snapshot(
                    'Tree acknowledgment rejected',
                    'The child admission already committed; no model request has started.',
                    type(error).__name__,
                )
            with sqlite3.connect(tree.path) as db:
                db.execute('DROP TRIGGER fail_bind')
            tree.repair(tree.inputs()[0]['id'])
            reviewer = tree.resolve('reviewer')
            snapshot(
                'Repair keeps the reserved identities',
                'One existing child/input is bound, still queued for explicit dispatch.',
            )
        else:
            reviewer = tree.branch(a).spawn('review', 'reviewer', 'Review the evidence', name='reviewer')['id']
            snapshot(
                'A admits reviewer input i1',
                'Creation parent is lead; this input fixes branch A as its reply destination.',
            )
        captured = []
        if key == 'stale':

            class Capture(Hook):
                def before_request(self, request):
                    captured.append(next(tool for tool in request.tools if tool.name == 'spawn_agent'))
                    return request

            tree.definitions['reviewer'].agent.hooks.append(Capture())
        if key == 'capacity':
            with ThreadPoolExecutor(max_workers=1) as pool:
                future = pool.submit(tree.activate, reviewer)
                if not entered.wait(5):
                    raise RuntimeError('reviewer did not reach the fixture barrier')
                try:
                    checker = tree.resolve('reviewer/checker')
                    snapshot(
                        'Reviewer still owns the only slot',
                        'The checker is already admitted, but has never made a model request.',
                    )
                    try:
                        tree.activate(checker)
                    except ValueError as error:
                        snapshot(
                            'Checker activation is refused',
                            'Capacity is shared across depths; no second pool or blocked wait is created.',
                            str(error),
                        )
                finally:
                    release.set()
                future.result(5)
        else:
            tree.activate(reviewer)
            checker = tree.resolve('reviewer/checker')
            snapshot(
                'Reviewer delegates a checker and returns',
                'Ancestry is lead → reviewer → checker. The reviewer’s own slot is released.',
            )
            if key in ('cancel', 'recover'):
                with ThreadPoolExecutor(max_workers=1) as pool:
                    future = pool.submit(tree.activate, checker)
                    if not entered.wait(5):
                        raise RuntimeError('checker did not reach the fixture barrier')
                    try:
                        snapshot(
                            'Checker response is in flight',
                            'The creator is idle; its descendant owns one slot in the same pool.',
                        )
                        tree.branch(a).cancel(reviewer)
                        snapshot(
                            'Subtree admission closes',
                            'Both descendants close and the active slot is fenced; this is not proof of quiescence.',
                        )
                    finally:
                        release.set()
                    future.result(5)
                snapshot(
                    'Known late answer; slot still held',
                    'The invocation has joined. Cancellation retained its answer and did not free the slot.',
                )
                if key == 'recover':
                    before = len(requests)
                    slot = tree.slots()[-1]
                    tree.recover(slot['id'], slot['revision'], actor='host', reason='fixture invocation joined')
                    tree.collect()
                    assert len(requests) == before
                    snapshot(
                        'Exact stopped-owner reconciliation',
                        'The slot is released without another request. '
                        'The subtree stays closed and the reply target is unchanged.',
                    )
            elif key == 'later_request':
                tree.activate(checker)
                tree.collect()
                snapshot(
                    'Checker evidence belongs to its requester',
                    'Input i2 reports to reviewer, independently of root branch selection.',
                )
                selected = 'B'
                tree.branch(b).send(reviewer, 'follow', 'Use the saved evidence')
                snapshot(
                    'B admits a new input i3',
                    'The creator stays lead. Only this later input fixes branch B as its destination.',
                )
                tree.activate(reviewer)
                reports = tree.inbox(b)()
                b.add_items(reports)
                tree.inbox(b)()
                snapshot(
                    'B receives only its own result',
                    'Reviewer consumed the checker’s actual evidence. A’s earlier outcome remains assigned to A.',
                )
            elif key == 'stale':
                try:
                    captured[0].function('checker', 'must not start', 'stale-input')
                except ValueError as error:
                    snapshot(
                        'Finished caller cannot delegate again',
                        'The cached tool’s invocation scope ended; a member id does not renew it.',
                        str(error),
                    )
            elif key == 'inherited':
                reports = tree.inbox(a)()
                a.add_items(reports)
                inherited = tree.branches.fork('Inherited', a.head)
                selected = 'Inherited'
                snapshot('A’s saved notice is inherited', 'The original outbox row still awaits A’s acknowledgment.')
                assert tree.inbox(inherited)() == []
                snapshot(
                    'Inherited view cannot acknowledge A',
                    'The inherited receipt retains target A; its presence in another branch changes no ownership.',
                )
            elif key == 'copied_store':
                tree.collect()
                copied_path = path / 'copied.sqlite'
                with sqlite3.connect(tree.branches.path) as source, sqlite3.connect(copied_path) as copied:
                    source.backup(copied)
                clone = BranchJournal(copied_path, scope='root')
                selected = 'Copied A'
                try:
                    tree.inbox(clone.open('A'))
                except ValueError as error:
                    snapshot(
                        'Copied ids do not identify the owned file',
                        'Binding rejects the different database before any acknowledgment; A’s outbox remains pending.',
                        str(error),
                    )
            elif key == 'repair':
                tree.collect()
                snapshot(
                    'Original child runs after explicit repair',
                    'The repaired reviewer keeps input i1 and its destination A; delegation adds one distinct checker.',
                )
            else:
                selected = 'B'
                assert tree.inbox(b)() == []
                snapshot(
                    'Selected B does not receive A’s answer',
                    'The model result stays in A’s destination outbox. '
                    'Display selection did not retarget the accepted input.',
                )
        return {
            'key': key,
            'title': title,
            'intro': intro,
            'question': question,
            'outcome': outcome,
            'feedback': feedback,
            'frames': frames,
        }


def build_fixture():
    return {
        'version': 1,
        'scope': 'Public offline ChildTree/ChildJournal/BranchJournal APIs; authored model replies and UI views.',
        'cases': [scenario(*case) for case in CASES],
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    data = build_fixture()
    text = json.dumps(data, ensure_ascii=False, indent=2) + '\n'
    if args.check:
        if DESTINATION.read_text() != text:
            raise SystemExit('Owned-tree fixture is stale; regenerate it.')
    else:
        DESTINATION.write_text(text)
    print(
        f"Owned-tree replay: {len(data['cases'])} conditions, "
        f"{sum(len(c['frames']) for c in data['cases'])} runtime snapshots"
    )


if __name__ == '__main__':
    main()
