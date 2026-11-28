"""Nested delegation with one capacity pool and per-input reply branches; always offline."""

from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, Hook, ScriptedClient, Tool
from agent.context.branches import BranchJournal
from agent.ext.scheduling.children import ChildDefinition
from agent.ext.scheduling.child_tree import ChildTree
from examples._offline import child_tree_chat


def demo(path, *, capacity=1, on_reply=None):
    """Build an offline fixture using public APIs; optional callback controls scripted response boundaries."""
    path = Path(path)
    branches = BranchJournal(path / 'branches.sqlite', scope='root')
    a = branches.fork('A')
    a.add_items(
        [{'role': 'user', 'content': 'Review the evidence'}, {'role': 'assistant', 'content': 'Baseline retained'}]
    )
    b = branches.fork('B', a.head)
    requests, effects, peaks = [], [], []
    tree = None

    class Capacity(Hook):
        def before_request(self, request):
            peaks.append(sum(slot['state'] != 'released' for slot in tree.slots()))
            return request

    def read_fixture():
        effects.append('read_fixture')
        return {'samples': sum([12, 14, 16])}

    definitions = []
    for role in ('reviewer', 'checker'):
        reply = child_tree_chat(role, requests)

        def respond(messages, *, role=role, reply=reply, **options):
            body = reply(messages, **options)
            if on_reply is not None:
                on_reply(role, messages)
            return body

        agent = Agent(
            model='offline',
            compact_at=None,
            client=ScriptedClient(respond),
            hooks=[Capacity()],
            tools=[Tool('read_fixture', 'Count local fixture samples', {}, read_fixture)] if role == 'checker' else [],
        )
        definitions.append(
            ChildDefinition(
                role,
                'Review evidence' if role == 'reviewer' else 'Count fixture samples',
                agent,
                replay_safe=True,
                replay_safe_tools=frozenset({'read_fixture', 'spawn_agent'}),
            )
        )
    tree = ChildTree(path / 'tree.sqlite', branches, definitions, scope='lesson', capacity=capacity)
    return tree, a, b, requests, effects, peaks


def main():
    with TemporaryDirectory() as directory:
        tree, a, b, requests, effects, peaks = demo(directory)
        reviewer = tree.branch(a).spawn('review', 'reviewer', 'Review the evidence', name='reviewer')['id']
        tree.activate(reviewer)
        checker = tree.resolve('reviewer/checker')
        print('creator path:', tree.get(checker)['path'])
        print('branch B before asking:', len(tree.inbox(b)()))
        tree.activate(checker)
        reports = tree.inbox(a)()
        print('branch A initial reports:', len(reports))
        a.add_items(reports)
        tree.inbox(a)()
        tree.branch(b).send(reviewer, 'follow', 'Use the saved evidence')
        result = tree.activate(reviewer)
        print('follow-up answer:', result['answer'])
        print('follow-up branch B reports:', len(tree.inbox(b)()))
        print('branch A additional reports:', len(tree.inbox(a)()))
        print('shared activation peak:', max(peaks))
        print('fixture tool effects:', len(effects))
        print('scripted model requests:', len(requests))


if __name__ == '__main__':
    main()
