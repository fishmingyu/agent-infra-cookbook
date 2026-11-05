"""Canonical public-runtime records distinguish model work, source publication and independent usage."""

import json
from pathlib import Path
import shutil
import subprocess

import pytest

from scripts.compaction_job_learning import record

ROOT = Path(__file__).resolve().parents[1]


def test_summary_lesson_records_actual_fallback_publication_and_authority_boundaries():
    fixture = json.loads((ROOT / 'book/learn/compaction-jobs-fixture.json').read_text())
    assert fixture == record()
    cases = {case['key']: case for case in fixture['cases']}
    assert len(cases) == 11 and sum(len(case['frames']) for case in cases.values()) == 40
    frozen, live, foreground, fallback, ready, published, reopened, recovered, done = cases['composed']['frames']
    assert frozen['calls'] == [] and not frozen['source']['markers'] and not frozen['children']
    assert live['job']['phase'] == 'prefix' and live['job']['status'] == 'running'
    assert live['scheduler'] == {'active_slots': 1, 'local_live': 1}
    assert foreground['source']['roles'][-2:] == ['assistant', 'notice']
    assert foreground['frozen'] == frozen['frozen'] and len(foreground['calls']) == 2
    assert fallback['job']['phase'] == 'transcript' and fallback['children'][0]['steps'][0]['known_response']
    assert ready['job']['phase'] == 'publish' and ready['job']['artifact'] and not ready['source']['markers']
    assert published['source']['publication'] == 'published' and published['job']['status'] == 'running'
    assert published['source']['markers'][0]['added'] == 2
    assert reopened['source'] == published['source'] and reopened['scheduler']['local_live'] == 0
    assert recovered['job']['status'] == 'ready' and done['job']['status'] == 'completed'
    assert all(frame['calls'] == ['prefix', 'foreground', 'transcript']
               and frame['budget']['spent'] == 21 for frame in cases['composed']['frames'][4:])
    assert sum(report['reported_usage']['total_tokens'] for report in done['job']['reports']) == 14
    assert cases['fallback']['answer'] == 'fallback' and cases['fallback']['frames'][0] == fallback
    known = cases['known']['frames']
    assert known[0]['responses'][0]['complete'] and known[0]['children'][0]['steps'][0]['state'] == 'active'
    assert known[-1]['source']['publication'] == 'published' and all(len(frame['calls']) == 1 for frame in known)
    unknown = cases['unknown']['frames'][-1]
    assert unknown['job']['status'] == 'uncertain' and unknown['budget']['uncertain'] == 1
    assert unknown['children'][0]['steps'][0]['state'] == 'held' and not unknown['source']['markers']
    cancelled = cases['cancel']['frames']
    assert cancelled[1]['job']['status'] == 'cancelled' and cancelled[1]['scheduler']['local_live'] == 1
    assert cancelled[2]['responses'][0]['complete'] and not cancelled[2]['source']['markers']
    other = cases['target']['frames'][-1]
    assert other['source']['extends_snapshot'] and not other['source']['same_identity']
    assert other['observation']['type'] == 'ValueError' and not other['source']['markers']
    for key in ('superseded', 'stale'):
        assert cases[key]['frames'][-1]['source']['publication'] == key
        assert not cases[key]['frames'][-1]['source']['markers']
    archive = cases['archive']['frames'][-1]
    assert archive['observation']['type'] == 'ConfigError' and not archive['children']
    assert archive['responses'][0]['complete'] and len(archive['calls']) == 1
    guard = cases['guard']['frames']
    assert not guard[0]['calls'] and not guard[0]['responses']
    assert guard[-1]['source']['publication'] == 'published' and len(guard[-1]['calls']) == 1
    capped = cases['cap']['frames']
    assert capped[-2]['job']['status'] == 'uncertain' and capped[-2]['source']['publication'] == 'published'
    assert capped[-1]['job']['attempts'] == capped[-2]['job']['attempts'] == 1
    assert capped[-1]['job']['status'] == 'completed' and len(capped[-1]['calls']) == 1


@pytest.mark.skipif(shutil.which('node') is None, reason='Node.js is needed for the exportable figure contract')
def test_each_actual_summary_frame_has_an_exportable_owner_and_commit_diagram():
    code = r'''
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compactionFigure} from './book/learn/compaction-jobs-model.mjs';
const fixture=JSON.parse(readFileSync('book/learn/compaction-jobs-fixture.json'));
for(const scenario of fixture.cases)for(const frame of scenario.frames){
 const svg=compactionFigure(scenario,frame);
 assert.match(svg,/aria-labelledby="compaction-title compaction-desc"/);
 assert.match(svg,/A \/ FOREGROUND SOURCE/);
 assert.match(svg,/B \/ DURABLE SUMMARY JOB/);
 assert.match(svg,/C \/ CHILD \+ MODEL EVIDENCE/);
 assert.match(svg,/TWO PUBLICATION COMMITS/);
 assert.match(svg,new RegExp('Disposition: '+(frame.source.publication??'not committed')));
 if(!frame.frozen.requests.prefix){
  assert.doesNotMatch(svg,/Both requests were frozen/);
  assert.match(svg,/The transcript was frozen/);
 }
}
'''
    result = subprocess.run(['node', '--input-type=module', '-e', code], cwd=ROOT,
                            text=True, capture_output=True, timeout=15)
    assert result.returncode == 0, result.stdout + result.stderr
