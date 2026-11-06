"""The automatic-summary lesson follows actual foreground/job/control owners and physical model attempts."""

import json
from pathlib import Path
import shutil
import subprocess

import pytest

from scripts.automatic_summary_learning import record

ROOT = Path(__file__).resolve().parents[1]


def test_automatic_summary_records_keep_thresholds_receipts_and_restart_decisions_separate():
    fixture = json.loads((ROOT / 'book/learn/automatic-summaries-fixture.json').read_text())
    assert fixture == record()
    cases = {case['key']: case for case in fixture['cases']}
    assert len(cases) == 6 and sum(len(case['frames']) for case in cases.values()) == 52
    for case in cases.values():
        for frame in case['frames']:
            assert frame['control']['owner_matches_job'] and frame['source']['same_source']
            assert frame['control']['logical_turn'] <= frame['control']['original_limit'] == 5
            assert frame['frozen']['window'] == 55_000
    saved, overlap, ready, reported, collected, done = cases['overlap']['frames']
    assert saved['control']['handle_saved'] and saved['calls'] == {'foreground': 3, 'summary': 0}
    assert overlap['calls'] == {'foreground': 4, 'summary': 1} and overlap['budget']['in_flight'] == 2
    assert overlap['model_steps']['foreground'][-1] == overlap['model_steps']['summary'][0] == 'active'
    assert ready['source']['roles'][-2:] == ['assistant', 'tool'] and not ready['source']['markers']
    assert reported['control']['reports_consumed'] and reported['source']['receipt'] is None
    assert collected['source']['receipt'] == 'published' and collected['source']['markers'][0]['added'] == 2
    assert collected['control']['handle_saved'] and not collected['control']['matches_source']
    assert done['calls'] == {'foreground': 5, 'summary': 1}
    assert done['outcome']['current_summary_reports'] == 1 and done['budget']['spent'] == 66_465
    assert not done['control']['handle_saved'] and done['control']['matches_source']
    receipt = cases['receipt']['frames']
    gap = next(frame for frame in receipt if frame['stage'] == 'gap')
    assert gap['observation']['type'] == 'IntegrityError'
    assert gap['source']['receipt'] == 'published' and gap['job']['status'] == 'completed'
    assert gap['control']['reports_consumed'] and not gap['control']['matches_source']
    assert all(frame['calls'] == gap['calls'] for frame in receipt[5:-1])
    assert receipt[-1]['outcome']['resumed'] and receipt[-1]['outcome']['current_summary_reports'] == 0
    assert receipt[-1]['budget'] == done['budget']
    unhelpful = cases['unhelpful']['frames']
    decision = next(frame for frame in unhelpful if frame['stage'] == 'decision')
    assert decision['control']['gave_up'] == [55_000] and not decision['control']['handle_saved']
    assert decision['job']['result'] == 'unhelpful' and not decision['job']['pending_collection']
    assert unhelpful[-1]['control']['gave_up'] == [55_000] and not unhelpful[-1]['source']['markers']
    assert unhelpful[-1]['calls']['summary'] == 1 and unhelpful[-1]['outcome']['status'] == 'completed'
    cancelled = cases['cancel']['frames']
    stopped = next(frame for frame in cancelled if frame['stage'] == 'cancelled')
    assert stopped['outcome']['status'] == 'interrupted' and stopped['job']['pending_collection']
    assert stopped['control']['reports_consumed'] and not stopped['source']['markers']
    assert cancelled[-1]['outcome']['status'] == 'completed' and cancelled[-1]['source']['receipt'] == 'published'
    assert cancelled[-1]['outcome']['current_summary_reports'] == 0 and cancelled[-1]['calls']['summary'] == 1
    unknown = cases['unknown']['frames'][-1]
    assert unknown['model_steps']['summary'] == ['held'] and unknown['job']['status'] == 'uncertain'
    assert unknown['budget']['uncertain'] == 1 and unknown['job']['pending_collection']
    assert unknown['calls'] == {'foreground': 4, 'summary': 1} and not unknown['source']['markers']
    prepared = cases['prepared']['frames'][-1]
    assert prepared['control']['phase'] == 'ready' and prepared['source']['receipt'] == 'published'
    assert prepared['outcome']['status'] == 'failed' and 'prepared model history changed' in prepared['observation']
    assert prepared['calls'] == {'foreground': 3, 'summary': 1}


@pytest.mark.skipif(shutil.which('node') is None, reason='Node.js is needed for the standalone mechanism figure')
def test_every_automatic_boundary_exports_ownership_and_the_same_reference_figure():
    code = r'''
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {automaticFigure} from './book/learn/automatic-summaries-model.mjs';
const fixture=JSON.parse(readFileSync('book/learn/automatic-summaries-fixture.json'));
for(const scenario of fixture.cases)for(const frame of scenario.frames){
 const svg=automaticFigure(scenario,frame);
 assert.match(svg,/aria-labelledby="automatic-title automatic-desc"/);
 assert.match(svg,/FROZEN INPUT AFTER G3/);assert.match(svg,/Five turns total/);
 assert.match(svg,/1 \/ Foreground reports/);assert.match(svg,/2 \/ Source transaction/);
 assert.match(svg,/3 \/ Task checkpoint/);assert.match(svg,/4 \/ Collection record/);
 assert.match(svg,/5 \/ Foreground decision/);assert.doesNotMatch(svg,/undefined|NaN/);
 assert.match(svg,new RegExp('Summary calls: '+frame.calls.summary));
}
const receipt=fixture.cases.find(item=>item.key==='receipt');
assert.equal(readFileSync('docs/assets/automatic-summaries.svg','utf8'),
 automaticFigure(receipt,receipt.frames.find(item=>item.stage==='gap'))+'\n');
'''
    result = subprocess.run(['node', '--input-type=module', '-e', code], cwd=ROOT,
                            text=True, capture_output=True, timeout=15)
    assert result.returncode == 0, result.stdout + result.stderr
