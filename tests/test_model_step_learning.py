"""The lesson distinguishes actual durable ownership, replay, current authority and independent allowance."""

import json
from pathlib import Path
import shutil
import subprocess

import pytest

from scripts.model_step_learning import record

ROOT = Path(__file__).resolve().parents[1]


def test_recorded_fixture_matches_public_journals_and_preserves_the_recovery_decisions():
    fixture = json.loads((ROOT / 'book/learn/model-step-fixture.json').read_text())
    assert fixture == record()
    cases = {case['key']: case for case in fixture['cases']}
    assert len(cases) == 10 and sum(len(case['frames']) for case in cases.values()) == 26
    before, recovered, resumed = cases['automatic']['frames']
    assert before['history_point'] == resumed['history_point'] == ['user', 'assistant', 'tool']
    assert resumed['outcome_history'] == ['user', 'assistant', 'tool', 'assistant']
    assert [step['state'] for step in before['steps']] == ['known', 'active']
    assert all(step['state'] == 'known' for step in recovered['steps'])
    assert all(frame['calls'] == 2 and frame['effects'] == 1 and frame['budget']['spent'] == 14
               for frame in cases['automatic']['frames'])
    unknown = cases['unknown']['frames'][-1]
    assert unknown['steps'][0]['state'] == 'held' and unknown['calls'] == 1
    assert unknown['budget']['uncertain'] == 1
    changed = cases['changed']['frames'][-1]
    assert 'changed' in changed['error'] and changed['calls'] == 1
    guard = cases['guard']['frames'][-1]
    assert guard['effects'] == 0 and guard['calls'] == 2 and guard['child_state'] == 'completed'
    known, reused = cases['accounting']['frames']
    assert known['budget'] == reused['budget'] and reused['budget']['held'] > 0
    assert reused['calls'] == 1 and reused['child_state'] == 'completed'
    denied, allowed = cases['admission']['frames']
    assert denied['calls'] == 0 and allowed['calls'] == 1
    assert len(allowed['steps'][0]['attempts']) == 2
    revoked = cases['consent']['frames'][-1]
    assert revoked['steps'][0]['retry_kind'] == 'safe' and revoked['calls'] == 1
    [first, second] = cases['inputs']['frames'][-1]['steps']
    assert first['request'] == second['request']
    assert first['input'] != second['input'] and first['point'] != second['point']
    effect = cases['effect']['frames'][-1]
    assert effect['effects'] == 1 and effect['calls'] == 2
    assert 'Interrupted' in effect['responses'][-1]['payload']
    assert all(frame['calls'] == 1 for frame in cases['answer']['frames'])


@pytest.mark.skipif(shutil.which('node') is None, reason='Node.js is needed for the exportable SVG contract')
def test_every_checkpoint_renders_and_the_reference_figure_matches_the_same_renderer():
    source = r'''
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {modelStepFigure} from './book/learn/model-step-model.mjs';
const fixture=JSON.parse(readFileSync('book/learn/model-step-fixture.json'));
for(const scenario of fixture.cases)for(const frame of scenario.frames){
 const svg=modelStepFigure(scenario,frame);
 assert.match(svg, /aria-labelledby="model-step-title model-step-desc"/);
 assert.match(svg, /PHYSICAL RECEIPTS/);
 assert.match(svg, /Independent allowance/);
 assert.match(svg, /PUBLIC OFFLINE JOURNALS/);
}
assert.equal(readFileSync('docs/assets/model-steps.svg','utf8'),
 modelStepFigure(fixture.cases[0],fixture.cases[0].frames[0]));
'''
    result = subprocess.run(['node', '--input-type=module', '-e', source], cwd=ROOT,
                            capture_output=True, text=True, timeout=15)
    assert result.returncode == 0, result.stdout + result.stderr
