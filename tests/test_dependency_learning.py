"""The learning replay follows actual owned phases, child outputs, end receipts and persistent capacity."""

import json
from pathlib import Path
import shutil
import subprocess

import pytest

from scripts.dependency_learning import record

ROOT = Path(__file__).resolve().parents[1]


def test_canonical_dependency_records_preserve_waits_capacity_and_independent_paid_work():
    fixture = json.loads((ROOT / 'book/learn/dependency-waits-fixture.json').read_text())
    assert fixture == record()
    cases = {case['key']: case for case in fixture['cases']}
    assert len(cases) == 6 and sum(len(case['frames']) for case in cases.values()) == 47
    def task(frame, identity):
        return next(row for row in frame['tasks'] if row['id'] == identity)
    def active(frame):
        return [row for row in frame['slots'] if row['status'] == 'active']
    frames = cases['one-worker']['frames']
    assert task(frames[1], 'parent')['status'] == 'waiting' and active(frames[1]) == []
    assert all(task(frames[1], id)['owner'] == 'parent' for id in ('left', 'right'))
    assert task(frames[2], 'left')['status'] == 'running' and active(frames[2])[0]['task'] == 'left'
    assert frames[2]['requests'] == 1 and frames[2]['inputs'][0]['status'] == 'completed'
    assert frames[-2]['wait']['selection'] == frames[-1]['wait']['selection']
    assert task(frames[-2], 'parent')['status'] == 'ready' and frames[-2]['requests'] == 2
    assert frames[-1]['parent_result'] == {
        'statuses': ['completed', 'completed'], 'answers': ['42 samples', '42 samples']}
    saved = cases['saved-output']['frames']
    assert task(saved[2], 'left')['status'] == 'running' and saved[2]['inputs'][0]['status'] == 'completed'
    assert saved[2]['slots'][-1]['error']['type'] == 'IntegrityError'
    assert saved[2]['tasks'] == saved[3]['tasks'] and saved[3]['local'] == []
    assert saved[3]['wake']['recovery'] == ['w2']
    assert task(saved[4], 'left')['attempts'] == 1 and task(saved[4], 'left')['status'] == 'ready'
    assert all(frame['requests'] == 1 and frame['budget']['spent'] == 7 for frame in saved[2:6])
    cancelled = cases['cancelled']['frames']
    assert task(cancelled[3], 'left')['status'] == 'cancelled' and not task(cancelled[3], 'left')['settled']
    assert len(active(cancelled[3])) == 1 and not cancelled[3]['local'][0]['done']
    assert task(cancelled[4], 'left')['settled'] and task(cancelled[4], 'left')['end'] == 'raised'
    assert cancelled[-1]['parent_result'] == {'statuses': ['cancelled', 'completed'], 'answers': [None, '42 samples']}
    missing = cases['missing-end']['frames']
    assert active(missing[4]) == [] and task(missing[4], 'left')['end'] is None
    assert not task(missing[4], 'left')['settled'] and missing[4]['wake']['recovery'] == ['w2']
    assert missing[4]['tasks'] == missing[5]['tasks'] and missing[5]['local'] == []
    assert task(missing[6], 'left')['end'] == 'joined' and task(missing[6], 'left')['settled']
    assert task(missing[6], 'left')['attempts'] == 1 and missing[6]['requests'] == 1
    held = cases['held']['frames']
    assert task(held[1], 'parent')['status'] == 'completing' and held[1]['wait'] is None
    assert not held[2]['parent_definition'] and held[1]['tasks'] == held[2]['tasks']
    assert all(frame['parent_invocations'] == 1 for frame in held[1:])
    assert all(frame['parent_result'] == 'The original parent answer' for frame in held[1:])
    assert task(held[-1], 'parent')['status'] == 'completed'
    failed = cases['fail-fast']['frames']
    assert task(failed[2], 'right')['until'] == 1000 and failed[3]['wake']['active']
    assert task(failed[4], 'right')['status'] == 'cancelled' and task(failed[4], 'right')['settled']
    assert [row['status'] for row in failed[4]['wait']['selection']] == ['failed', 'cancelled']
    assert task(failed[-1], 'parent')['status'] == 'failed'
    assert all(frame['requests'] == 0 and frame['budget']['spent'] == 0 for frame in failed)


@pytest.mark.skipif(shutil.which('node') is None, reason='Node.js is needed for the exportable SVG contract')
def test_all_dependency_records_render_and_the_reference_uses_the_same_owner_figure():
    code = r'''
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {dependencyFigure,explainTask} from './book/learn/dependency-waits-model.mjs';
const fixture=JSON.parse(readFileSync('book/learn/dependency-waits-fixture.json'));
for(const scenario of fixture.cases)for(const frame of scenario.frames){
 const svg=dependencyFigure(scenario,frame);
 assert.match(svg,/aria-labelledby="dependency-title dependency-desc"/);
 assert.match(svg,/class="owner"/);
 assert.match(svg,/WHAT OCCUPIES THE ONLY WORKER/);
 assert.match(svg,/THREE DURABLE BOUNDARIES/);
 for(const identity of ['parent','left','right'])assert.ok(explainTask(frame,identity).length>50);
}
assert.equal(readFileSync('docs/assets/dependency-waits.svg','utf8'),
 dependencyFigure(fixture.cases[0],fixture.cases[0].frames[2]));
'''
    result = subprocess.run(['node', '--input-type=module', '-e', code], cwd=ROOT,
                            text=True, capture_output=True, timeout=15)
    assert result.returncode == 0, result.stdout + result.stderr
