"""The lesson projects actual task claims, capacity, invocation authority and independent model spend."""

import json
from pathlib import Path
import shutil
import subprocess

import pytest

from scripts.scheduler_learning import record

ROOT = Path(__file__).resolve().parents[1]


def test_canonical_scheduler_records_preserve_actual_recovery_and_authority_boundaries():
    fixture = json.loads((ROOT / 'book/learn/scheduler-fixture.json').read_text())
    assert fixture == record()
    cases = {case['key']: case for case in fixture['cases']}
    assert len(cases) == 8 and sum(len(case['frames']) for case in cases.values()) == 23
    running, failed, reopened, recovered, sleeping, due, done = cases['model']['frames']
    assert [task['invocation'] for task in running['tasks']] == ['w1', 'w2']
    assert all(slot['status'] == 'active' for slot in running['slots']) and running['requests'] == 0
    assert [task['status'] for task in failed['tasks']] == ['running', 'sleeping']
    assert all(slot['status'] == 'finished' for slot in failed['slots'])
    assert failed['slots'][0]['checkpoint']['invocation'] == 'w1'
    assert failed['slots'][0]['error']['type'] == 'IntegrityError'
    assert failed['tasks'] == reopened['tasks'] and reopened['local'] == []
    assert reopened['wake']['recovery'] == ['w1']
    assert recovered['tasks'][0]['status'] == 'ready' and recovered['tasks'][0]['attempts'] == 1
    assert sleeping['wake'] == {'active': False, 'at': 110.0, 'blocked': [], 'recovery': []}
    assert due['clock'] == 110 and due['wake']['active'] and all(t['status'] == 'sleeping' for t in due['tasks'])
    assert all(task['status'] == 'completed' for task in done['tasks'])
    assert all(frame['requests'] == 2 and frame['budget']['spent'] == 14
               for frame in cases['model']['frames'][1:])
    assert cases['receipt']['frames'][-1]['slots'][0]['checkpoint']['status'] == 'completed'
    assert cases['receipt']['frames'][-1]['observations']['effects'] == ['a']
    assert cases['unsafe']['frames'][-1]['tasks'][0]['status'] == 'uncertain'
    assert cases['unsafe']['frames'][-1]['observations']['effects'] == ['a']
    live_cancelled = cases['cancel']['frames'][1]
    assert live_cancelled['tasks'][0]['status'] == 'cancelled'
    assert live_cancelled['slots'][0]['status'] == 'active' and not live_cancelled['local'][0]['done']
    assert cases['cancel']['frames'][-1]['slots'][0]['status'] == 'finished'
    foreign, settled, finished = cases['foreign']['frames']
    assert foreign['tasks'] == settled['tasks'] and settled['observations']['external_live']
    assert settled['slots'][0]['status'] == 'reconciled' and settled['tasks'][0]['status'] == 'running'
    assert settled['wake']['blocked'] == [{'task': 'a', 'reason': 'unowned_running'}]
    assert finished['tasks'][0]['status'] == 'completed' and not finished['observations']['external_live']
    assert cases['missing']['frames'][0]['slots'] == []
    assert cases['reservation']['frames'][0]['slots'][0]['status'] == 'active'
    assert cases['reservation']['frames'][0]['tasks'][0]['status'] == 'ready'
    before, early = cases['early']['frames']
    assert before['tasks'] == early['tasks'] and before['slots'] == early['slots']
    assert early['observations']['effects'] == ['a'] and early['clock'] == 100


@pytest.mark.skipif(shutil.which('node') is None, reason='Node.js is needed for the exportable SVG contract')
def test_all_scheduler_snapshots_render_and_the_reference_uses_the_same_figure():
    code = r'''
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {schedulerFigure} from './book/learn/scheduler-model.mjs';
const fixture=JSON.parse(readFileSync('book/learn/scheduler-fixture.json'));
for(const scenario of fixture.cases)for(const frame of scenario.frames){
 const svg=schedulerFigure(scenario,frame);
 assert.match(svg,/aria-labelledby="scheduler-title scheduler-desc"/);
 assert.match(svg,/Source invocation/);
 assert.match(svg,/THE TWO-STORE CRASH WINDOW/);
 assert.match(svg,/A free slot grants no replay authority/);
}
assert.equal(readFileSync('docs/assets/phase-scheduler.svg','utf8'),
 schedulerFigure(fixture.cases[0],fixture.cases[0].frames[1]));
'''
    result = subprocess.run(['node', '--input-type=module', '-e', code], cwd=ROOT,
                            text=True, capture_output=True, timeout=15)
    assert result.returncode == 0, result.stdout + result.stderr
