"""Phase 14, offline: two agents claim work; a stale artifact revision cannot overwrite a newer one."""
from pathlib import Path
from tempfile import TemporaryDirectory
from agent import Agent, ScriptedClient
from agent.ext.coordination import Board
from examples._offline import sequence_chat

with TemporaryDirectory() as folder, Board(
    Path(folder) / 'board.sqlite', Path(folder) / 'drafts', ['ada', 'bo']
) as board:
    board.add('a', 'Read source A'); board.add('b', 'Read source B')
    for worker, task, content in [('ada', 'a', 'source A'), ('bo', 'b', 'source B')]:
        script = sequence_chat([[('claim_task', {'id': task, 'revision': 0})],
            [('write_draft', {'path': 'notes.txt', 'content': content})],
            [('publish_task', {'id': task, 'revision': 1, 'name': 'notes',
                               'base_revision': 0, 'content': content})], 'done'])
        Agent(model='offline', tools=board.tools(worker), client=ScriptedClient(script), compact_at=None).run('Read.')
    print('canonical:', board.artifact('notes')['content'])
    print('task states:', ', '.join(t['status'] for t in board.tasks()))
    print('isolated drafts:', (board.workspace('ada') / 'notes.txt').read_text() !=
                              (board.workspace('bo') / 'notes.txt').read_text())
    board.send('bo', 'ada', 'Please merge revision 1.')
    print('mail sender:', board.mail('ada')[0]['sender'])
