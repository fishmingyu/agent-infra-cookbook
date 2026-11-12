"""Generate the conversation projection of public branch records; configuration remains in the source log."""

import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, Cancelled, ScriptedClient, Tool
import agent.context.branches as branch_module
from agent.context.branches import BranchJournal
from agent.context.compaction import model_view
from agent.ext.budget import TokenLedger
from agent.messages import CONFIGURATION_ROLES
from examples._offline import budget_chat, sequence_chat


CASES = [
    ('unchanged', 'Target stays at its prepared point', 'Both branches are complete. Publish the saved handoff.'),
    ('advanced', 'Target advances; use default publication', 'A new target request arrives after preparation.'),
    ('adopt', 'Target advances; host explicitly adopts',
     'A trusted host reviews the later descendant before adopting.'),
    ('rewound', 'Target rewinds; try descendant adoption', 'The target moves behind its prepared point.'),
    ('cancelled', 'Cancel an already captured handoff', 'Known evidence survives, but admission is closed.'),
    ('captured', 'Stop after raw capture; recover', 'A controlled exit leaves a saved body before validation.'),
    ('missing', 'Stop before a complete response', 'The owner stopped without a reusable response body.'),
    ('reopen', 'Reopen and reuse a completed artifact', 'Reading a saved artifact requires no second summary call.'),
    ('source_advanced', 'Source advances after its snapshot', 'New source facts are outside the prepared handoff.'),
    ('partial', 'Fork between a tool call and its result',
     'A stored tool batch is atomic even though it holds two messages.'),
]


class ControlledExit(BaseException):
    """Stop an authored boundary without pretending to kill an OS process."""


def scenario(key, title, intro):
    with TemporaryDirectory() as directory:
        path = Path(directory)
        tree = BranchJournal(path / 'branches.sqlite', scope='learning')
        main = tree.fork('main')
        Agent(client=ScriptedClient(sequence_chat(['Baseline recorded.'])), compact_at=None).run(
            'Investigate independent reads.', session=main)
        source, target = tree.fork('cache', main.head), tree.fork('barrier', main.head)
        effects = []
        def read():
            effects.append('read')
            return 'Authored fixture: independent reads can overlap.'
        Agent(client=ScriptedClient(sequence_chat([[('read', {})], 'Cache evidence retained.'])),
              tools=[Tool('read', 'Read one authored fixture', {}, read)], compact_at=None).run(
            'Explore prefetch.', session=source)
        Agent(client=ScriptedClient(sequence_chat(['Barrier waits for the slowest read.'])), compact_at=None).run(
            'Explore a barrier.', session=target)
        ledger = TokenLedger(path / 'tokens.sqlite', 'handoff-only', 2000)
        calls, frames, aliases, archive = [], [], {}, {}
        branch_names = {branch['id']: branch['name'] for branch in tree.branches()}
        def alias(id):
            if id is None:
                return None
            if id not in aliases:
                aliases[id] = f'n{len(aliases) + 1}'
            return aliases[id]
        job_id = None
        def snapshot(action, explanation, error=None):
            branches, paths = [], {}
            for session in (main, source, target):
                raw = tree.nodes(session.head)
                archive.update((node['id'], node) for node in raw)
                nodes = [node for node in raw if node['item']['role'] not in CONFIGURATION_ROLES]
                for node in nodes:
                    alias(node['id'])
                branches.append({'name': session.name, 'head': alias(session.head), 'revision': session.revision})
                paths[session.name] = [alias(node['id']) for node in nodes]
            state = tree.get_summary(job_id) if job_id is not None else None
            job = None
            if state is not None:
                intent = state['intent']
                job = {'state': state['state'], 'revision': state['revision'], 'cancelled': bool(state['cancelled']),
                       'raw_saved': state['raw'] is not None,
                       'text': state['result']['text'] if state['result'] else None,
                       'source': alias(intent['source']), 'prepared_target': alias(intent['target_head']),
                       'ancestor': alias(intent['ancestor']), 'selected': [alias(id) for id in intent['selected']
                           if archive[id]['item']['role'] not in CONFIGURATION_ROLES],
                       'omitted_batches': intent['omitted'], 'published_node': alias(state['published_node'])}
            nodes = []
            for id, node in archive.items():
                item = node['item']
                if item['role'] in CONFIGURATION_ROLES:
                    continue
                parent = node['parent']
                while parent is not None and archive[parent]['item']['role'] in CONFIGURATION_ROLES:
                    parent = archive[parent]['parent']
                batch = [n for n in archive.values() if n['batch'] == node['batch']
                         and n['item']['role'] not in CONFIGURATION_ROLES]
                if item['role'] == 'branch_summary':
                    item = {**item, 'journal_id': 'learning-journal', 'summary_id': 'handoff',
                            **{field: alias(item[field]) for field in
                               ('source_head', 'ancestor', 'prepared_target', 'published_target')}}
                nodes.append({'id': alias(id), 'parent': alias(parent), 'branch': branch_names[node['branch']],
                              'position': batch.index(node), 'size': len(batch), 'item': item})
            frames.append({'case': key, 'case_title': title, 'action': action,
                           'explanation': explanation, 'error': error,
                           'base': alias(main.head), 'branches': branches, 'paths': paths, 'nodes': nodes,
                           'job': job, 'summary_calls': len(calls), 'source_effects': len(effects),
                           'budget': ledger.snapshot(), 'model_view': model_view(target.get_items())})
        def respond(**request):
            calls.append(request)
            if key == 'missing':
                raise ControlledExit()
            return budget_chat(80, 'Cache branch evidence: independent reads can overlap; '
                               'retain current dependency checks.')()
        configured = ScriptedClient(respond,
            on_attempt=ledger.observer('handoff', estimate=lambda body: 20, reserve_output=128))
        snapshot('Independent branches', 'The source ran one real fixture tool. '
                 'Both branches retain the same complete prefix.')
        if key == 'partial':
            point = next(n['id'] for n in tree.nodes(source.head) if n['item'].get('tool_calls'))
            try:
                tree.fork('invalid-middle', point)
            except ValueError as error:
                snapshot('Fork refused', 'A tool call and all its results must stay together. '
                         'No new branch or summary starts.',
                         type(error).__name__)
            else:
                raise AssertionError('a partial tool batch must never become a fork point')
        else:
            job = tree.prepare_summary('handoff', source.head, target, model='offline-summary', max_tokens=128)
            job_id = job['id']
            snapshot('Freeze the intent', 'Source, ancestor, selected batches and original target are now immutable.')
            parse = branch_module.branch_summary_result
            if key == 'captured':
                def stop(raw):
                    raise ControlledExit()
                branch_module.branch_summary_result = stop
            try:
                tree.run_summary(job_id, configured)
            except ControlledExit:
                pass
            finally:
                branch_module.branch_summary_result = parse
            snapshot('One summary invocation', 'The returned body is saved before validation; '
                     'missing evidence remains distinct.')
            if key in ('advanced', 'adopt'):
                target.add_items([{'role': 'user', 'content': 'Keep current dependency checks.'}])
            elif key == 'rewound':
                target.rewind(main.head)
            elif key == 'cancelled':
                tree.cancel_summary(job_id, actor='host', reason='stop unpublished output')
            elif key in ('captured', 'missing'):
                current = tree.get_summary(job_id)
                tree.recover_summary(job_id, current['revision'], actor='host', reason='controlled owner stopped')
            elif key == 'reopen':
                tree = BranchJournal(tree.path, scope='learning')
                main, source, target = (tree.open(name) for name in ('main', 'cache', 'barrier'))
                tree.run_summary(job_id, configured)
            elif key == 'source_advanced':
                source.add_items([{'role': 'user', 'content': 'A later source observation.'},
                                  {'role': 'assistant', 'content': 'Outside the frozen handoff.'}])
            snapshot('Inspect the current points', intro)
            try:
                if key in ('adopt', 'rewound'):
                    tree.publish_summary(job_id, target, allow_advanced=True, actor='host',
                                         reason='reviewed the current target')
                else:
                    tree.publish_summary(job_id, target)
            except (ValueError, Cancelled) as error:
                snapshot('Publication stopped', 'The saved artifact remains inspectable. '
                         'Source history and its effects do not change.',
                         type(error).__name__)
            else:
                snapshot('Publish one context entry', 'Only the target receives branch_summary, '
                         'with both prepared and actual publication points.')
                tree.publish_summary(job_id, target)
                snapshot('Repeat the same publication', 'The original marker is reused. '
                         'No second summary call or source tool execution occurs.')
        final = frames[-1]
        job = final['job']
        outcome = 'published' if job and job['state'] == 'published' else (
            'blocked' if job is None or job['cancelled'] or not job['raw_saved'] else 'held')
        explanations = {'published': 'One provenance-bound entry is appended; '
                        'the saved source history and effects remain intact.',
                        'held': 'The paid artifact is retained. '
                        'Default publication cannot silently replace the prepared target.',
                        'blocked': 'A partial batch, closed admission or missing response '
                        'cannot authorize this operation.'}
        return {'key': key, 'title': title, 'intro': intro, 'outcome': outcome,
                'feedback': explanations[outcome], 'frames': frames}


def build_fixture():
    return {'version': 1, 'scope': 'offline public BranchJournal/Agent/TokenLedger calls; ids canonicalized',
            'cases': [scenario(*case) for case in CASES]}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--check', action='store_true')
    args = parser.parse_args()
    path = Path(__file__).resolve().parents[1] / 'book/learn/branch-fixture.json'
    text = json.dumps(build_fixture(), ensure_ascii=True, indent=2) + '\n'
    if args.check:
        if path.read_text() != text:
            raise SystemExit('branch fixture differs; regenerate with python -m scripts.branch_learning')
        print('Branch fixture matches public runtime snapshots.')
    else:
        path.write_text(text)
        print('Wrote', path)


if __name__ == '__main__':
    main()
