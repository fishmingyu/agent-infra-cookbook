"""The browser replays public runtime evidence, with honest completion and accounting boundaries."""

import json
from pathlib import Path
import shutil
import subprocess

import pytest

from scripts.response_learning import record

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = ROOT / 'book' / 'learn' / 'response-fixture.json'


def test_fixture_matches_public_runtime_and_preserves_independent_evidence():
    fixture = json.loads(FIXTURE.read_text())
    assert fixture == record()
    cases = {case['key']: case for case in fixture['cases']}
    assert len(cases) == 9
    assert sum(len(case['frames']) for case in cases.values()) == 19
    before, after = cases['history']['frames']
    assert before['history'] == ['user'] and after['history'] == ['user', 'assistant']
    assert before['calls'] == after['calls'] == 1
    assert before['attempts'][0]['complete'] and before['budget']['spent'] == 7
    assert not cases['partial']['frames'][-1]['attempts'][0]['complete']
    assert cases['done']['frames'][0]['attempts'][0]['state'] == 'active'
    assert cases['done']['frames'][-1]['attempts'][0]['state'] == 'recovered'
    assert cases['done']['frames'][-1]['budget']['uncertain'] == 1
    assert cases['done']['frames'][-1]['calls'] == 1
    assert cases['overflow']['frames'][-1]['attempts'][0]['overflow']
    assert cases['changed']['frames'][-1]['error'] == 'ValueError'
    assert cases['admission']['frames'][-1]['calls'] == 0
    assert cases['http_error']['frames'][-1]['error'] == 'InternalServerError'
    known, reused = cases['accounting']['frames']
    assert known['attempts'][0]['complete'] and known['budget']['held'] > 0
    assert known['budget'] == reused['budget'] and reused['calls'] == 1
    allowed, denied = cases['guard']['frames']
    assert allowed['effects'] == denied['effects'] == 1
    assert denied['history'] == ['user', 'assistant', 'tool']
    assert all('elapsed_ns' not in chunk for case in cases.values() for frame in case['frames']
               for attempt in frame['attempts'] for chunk in attempt['chunks'])


@pytest.mark.skipif(shutil.which('node') is None, reason='Node.js is needed for SVG renderer contract checks')
def test_every_record_renders_an_exportable_figure_and_static_asset_matches():
    script = r'''
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {captureGate,responseFigure} from './book/learn/response-model.mjs';
const fixture=JSON.parse(readFileSync('book/learn/response-fixture.json'));
for(const scenario of fixture.cases)for(const frame of scenario.frames){
 const svg=responseFigure(scenario,frame);
 assert.match(svg, /<title id="response-title">/);
 assert.match(svg, /PUBLIC OFFLINE RUNTIME/);
 assert.match(svg, /No network fallback/);
 const first=frame.attempts[0];
 if(first.state==='active'&&first.complete)assert.equal(captureGate(first),'Stop and reconcile the owner');
 if(!first.complete)assert.equal(captureGate(first),'Hold incomplete evidence');
}
assert.equal(readFileSync('docs/assets/response-records.svg','utf8'),
 responseFigure(fixture.cases[0],fixture.cases[0].frames[0]));
'''
    result = subprocess.run(['node', '--input-type=module', '-e', script], cwd=ROOT,
                            capture_output=True, text=True, timeout=15)
    assert result.returncode == 0, result.stdout + result.stderr


def test_scoped_response_source_review_preserves_broader_pins():
    registry = json.loads((ROOT / 'scripts' / 'frontier_sources.json').read_text())
    dsh = next(source for source in registry['repositories'] if source['repository'].startswith('deepseek'))
    assert dsh['commit'] == '8bd073392eef6f54e921a093b95076248eb08cbb'
    [review] = [item for item in registry['scoped_reviews'] if item['scope'].startswith('generative')]
    assert review['commit'] == 'fcc0ad462172522aaf5c93a7b2e01f6b9f0b0159'
    assert review['documents'] == ['docs/architecture.md', 'docs/subsystems/conversation.md']
