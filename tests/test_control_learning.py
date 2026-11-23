"""Teaching records retain real summary occurrences, policy holds and cumulative input budgets."""

import json
from pathlib import Path
import shutil
import subprocess

import pytest

from scripts.control_learning import record

ROOT = Path(__file__).resolve().parents[1]


def test_control_fixture_matches_public_journals_and_the_claimed_restart_decisions():
    fixture = json.loads((ROOT / 'book/learn/control-fixture.json').read_text())
    assert fixture == record()
    cases = {case['key']: case for case in fixture['cases']}
    assert len(cases) == 7 and sum(len(case['frames']) for case in cases.values()) == 22
    dispatches = cases['fallback']['frames'][:5]
    assert [frame['calls'][-1] for frame in dispatches] == ['generation'] * 3 + ['prefix', 'transcript']
    assert all(frame['responses'][-1]['complete'] is False for frame in dispatches)
    captured, recovered, final_dispatch, completed = cases['fallback']['frames'][5:]
    assert captured['steps'][-1]['state'] == 'active' and captured['responses'][-1]['complete']
    assert recovered['steps'][-1]['state'] == 'known' and len(recovered['calls']) == 5
    assert captured['control']['summary']['stage'] == 'transcript'
    assert captured['control']['summary']['past_usage'] == [
        {'prompt_tokens': 5, 'completion_tokens': 5, 'total_tokens': 10}]
    assert final_dispatch['control']['summary'] is None
    assert completed['calls'] == ['generation'] * 3 + ['prefix', 'transcript', 'generation']
    assert completed['reads'] == ['a', 'b', 'c'] and completed['budget']['spent'] == 66_065
    assert completed['outcome']['compaction_usage'] == [
        {'prompt_tokens': 10, 'completion_tokens': 5, 'total_tokens': 15}]
    assert completed['control']['logical_turn'] == 4 and completed['outcome']['turns'] == 1
    frozen = cases['prefix']['frames'][-1]
    assert frozen['child_state'] == 'completed' and frozen['error'] is None
    assert frozen['calls'] == ['generation'] * 3 + ['prefix', 'transcript', 'generation']
    for key, dispatch_count in [('window', 4), ('prepared', 1), ('late', 1)]:
        before, after = cases[key]['frames']
        assert len(before['calls']) == len(after['calls']) == dispatch_count
        assert after['error'].startswith('ConfigError:')
        assert before['reads'] == after['reads']
    assert cases['prepared']['frames'][-1]['observations']['selections'] == []
    notice = cases['notice']['frames'][-1]
    assert any(item['role'] == 'compaction' and item['added'] == 1 for item in notice['control']['history'])
    assert any(item['role'] == 'notice' for item in notice['control']['history'])
    _, exhausted, retry = cases['turns']['frames']
    assert exhausted['control']['logical_turn'] == retry['control']['logical_turn'] == 2
    assert exhausted['calls'] == retry['calls'] == ['generation', 'generation']
    assert exhausted['reads'] == retry['reads'] == ['a']
    assert all(frame['control'] is None for frame in cases['late']['frames'])
    projected_tool = next(item for item in captured['control']['history'] if item['role'] == 'tool')
    assert projected_tool['text_bytes'] > 30_000 and len(projected_tool['content']) == 110
    assert len(projected_tool['sha256']) == 64


@pytest.mark.skipif(shutil.which('node') is None, reason='Node.js is needed for the exportable SVG contract')
def test_every_control_checkpoint_renders_and_the_reference_uses_the_same_figure():
    source = r'''
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {controlFigure} from './book/learn/control-model.mjs';
const fixture=JSON.parse(readFileSync('book/learn/control-fixture.json'));
for(const scenario of fixture.cases)for(const frame of scenario.frames){
 const svg=controlFigure(scenario,frame);
 assert.match(svg,/aria-labelledby="control-title control-desc"/);
 assert.match(svg,/A \/ MODEL \+ CONTROL STORE/);
 assert.match(svg,/D \/ INDEPENDENT ACCOUNTING/);
 assert.match(svg,/PUBLIC OFFLINE RECORDS/);
}
assert.equal(readFileSync('docs/assets/context-recovery.svg','utf8'),
 controlFigure(fixture.cases[0],fixture.cases[0].frames[5]));
'''
    result = subprocess.run(['node', '--input-type=module', '-e', source], cwd=ROOT,
                            capture_output=True, text=True, timeout=15)
    assert result.returncode == 0, result.stdout + result.stderr
