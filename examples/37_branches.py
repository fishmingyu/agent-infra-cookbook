"""Phase 4, offline: fork a conversation at its first draft and rewind it. The first four lines are the Branches
lesson's: what each session sends next, and that the formal draft stays stored. The rest go further, into
exploration branches and one paid summary handed from one branch to another (docs/reference/branches.md).
"""

from pathlib import Path
from tempfile import TemporaryDirectory

from agent import Agent, ScriptedClient, Tool
from agent.context.branches import BranchJournal
from agent.ext.evaluation.budget import TokenLedger
from examples._offline import budget_chat, sequence_chat


def toast(path):
    """One conversation, two sessions: a fork at the first draft, then a rewind of the first session to it."""
    tree = BranchJournal(path / 'toast.sqlite', scope='toast')
    sends = lambda session: ' | '.join(item['content'] for item in session.get_items())
    first = tree.fork('session 1')
    replies = ScriptedClient(sequence_chat(['First draft', 'Formal draft', 'Short draft']))
    Agent(client=replies, compact_at=None).run('Write a toast', session=first)
    first_draft = first.head  # the point both sessions share
    Agent(client=replies, compact_at=None).run('More formal', session=first)
    second = tree.fork('session 2', first_draft)
    Agent(client=replies, compact_at=None).run('Shorter', session=second)
    print('session 1 sends:', sends(first))
    print('session 2 sends:', sends(second))
    formal = first.head
    first.rewind(first_draft)
    print('session 1 after the rewind sends:', sends(first))
    print('formal draft still stored:', tree.history(formal)[-1]['content'] == 'Formal draft')


def main():
    with TemporaryDirectory() as directory:
        path = Path(directory)
        toast(path)
        tree = BranchJournal(path / 'branches.sqlite', scope='reads-investigation')
        main_branch = tree.fork('main')
        Agent(client=ScriptedClient(sequence_chat(['Baseline recorded.'])), compact_at=None).run(
            'Investigate independent reads.', session=main_branch)
        source = tree.fork('cache', main_branch.head)
        target = tree.fork('barrier', main_branch.head)
        effects = []
        def read():
            effects.append('read')
            return 'Authored fixture: the reads are independent.'
        source_agent = Agent(tools=[Tool('read', 'Read an authored fixture', {}, read)], compact_at=None,
            client=ScriptedClient(sequence_chat([[('read', {})], 'Prefetch can overlap independent work.'])))
        source_agent.run('Explore prefetch.', session=source)
        Agent(client=ScriptedClient(sequence_chat(['A barrier waits for the slowest read.'])), compact_at=None).run(
            'Explore a batch barrier.', session=target)
        source_before = source.get_items()
        print('shared prefix nodes:', len(tree.nodes(main_branch.head)))
        print('source tool effects:', len(effects))
        ledger = TokenLedger(path / 'tokens.sqlite', 'branch-handoff', 2000)
        calls = []
        def summarize(**request):
            calls.append(request)
            return budget_chat(80, 'Cache branch: independent reads can overlap; verify dependencies first.')()
        summary_client = ScriptedClient(summarize,
            on_attempt=ledger.observer('handoff', estimate=lambda body: 20, reserve_output=80))
        job = tree.prepare_summary('cache-to-barrier', source.head, target, model='offline-summary')
        tree.run_summary(job['id'], summary_client)
        target.add_items([{'role': 'user', 'content': 'Keep the current dependency checks.'}])
        try:
            tree.publish_summary(job['id'], target)
        except ValueError:
            print('changed target holds publication:', tree.get_summary(job['id'])['state'] == 'completed')
        reopened = BranchJournal(tree.path, scope='reads-investigation')
        current = reopened.open('barrier')
        marker = reopened.publish_summary(job['id'], current, allow_advanced=True,
            actor='host', reason='reviewed the later dependency constraint')
        print('stored role:', marker['role'])
        print('source branch unchanged:', source.get_items() == source_before)
        reopened.run_summary(job['id'], summary_client)
        print(f"summary calls: {len(calls)}; known summary usage: {ledger.snapshot()['spent']}")
        result = Agent(client=ScriptedClient(sequence_chat(['Continue the current request.'])),
                       tools=[], compact_at=None).resume(current)
        print('resumed target:', result.content)
        print('source effects after handoff:', len(effects))


if __name__ == '__main__':
    main()
