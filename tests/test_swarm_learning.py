"""The browser's ownership timeline agrees with real public Board transitions across all experiment settings."""

import json
from pathlib import Path
import shutil
import subprocess

import pytest

from agent.ext.coordination import Board


ROOT = Path(__file__).resolve().parents[1]


@pytest.mark.skipif(shutil.which('node') is None, reason='Node is needed for the browser mechanism conformance test')
def test_browser_recovery_states_match_the_persistent_python_contract(tmp_path):
    vectors, expected = [], []
    for safe in (False, True):
        for verified in (False, True):
            for stage in range(6):
                folder = tmp_path / f'{safe}-{verified}-{stage}'
                folder.mkdir()
                now = [100]
                verify = lambda task, candidate: verified
                with Board(folder / 'db', folder / 'drafts', ['ada', 'bo'], lease_seconds=10,
                           clock=lambda: now[0], verify=verify) as board:
                    board.add('a', 'Read A', replay_safe=safe)
                    board.add('b', 'Read B')
                    # Source B is already independently verified before this experiment's clock starts.
                    board.verify = lambda task, candidate: True
                    board.claim('bo', 'b', 0)
                    board.publish('bo', 'b', 1, 'b', 0, 'source B')
                    board.verify = verify
                    board.add('join', 'Compare', needs=['a', 'b'])
                    board.claim('ada', 'a', 0)
                    if stage >= 1:
                        now[0] = 110
                    if stage >= 2:
                        board.recover('a', 1)
                    if stage >= 3 and safe:
                        board.claim('bo', 'a', 2)
                    if stage >= 4 and safe:
                        now[0] = 111
                        if verified:
                            board.publish('bo', 'a', 3, 'a', 0, 'checked')
                        else:
                            with pytest.raises(ValueError, match='verification'):
                                board.publish('bo', 'a', 3, 'a', 0, 'unchecked')
                    snapshot = {t['id']: t for t in board.schedule()}
                    a = snapshot['a']
                    metadata = {key: a[key] for key in ('revision', 'status', 'owner', 'ready', 'deadline')}
                    metadata.update(artifactRevision=board.artifact('a')['revision'],
                                    dependentReady=snapshot['join']['ready'])
                    try:
                        board.publish('ada', 'a', 1, 'a', 0, 'old claim probe')
                    except ValueError:
                        metadata['oldPublishAllowed'] = False
                    else:
                        metadata['oldPublishAllowed'] = True
                    vectors.append({'stage': stage, 'replaySafe': safe, 'verified': verified})
                    expected.append(metadata)
    script = """import {recoveryState, recoveryFigure} from './book/learn/swarm-recovery.mjs';
    const parts = []; for await (const part of process.stdin) parts.push(part);
    const states = JSON.parse(parts.join('')).map(recoveryState);
    for (const state of states) {
      const svg = recoveryFigure(state);
      if (!svg.includes('viewBox="0 0 1200 730"') || !svg.includes('<desc') || !svg.includes('DEPENDENCY RELEASE'))
        throw new Error('missing accessible functional diagram');
    }
    process.stdout.write(JSON.stringify(states));"""
    run = subprocess.run(['node', '--input-type=module', '-e', script], cwd=ROOT, input=json.dumps(vectors),
                         text=True, capture_output=True, timeout=15)
    assert run.returncode == 0, run.stderr
    actual = json.loads(run.stdout)
    for vector, wanted, state in zip(vectors, expected, actual):
        assert {key: state[key] for key in wanted} == wanted, vector
