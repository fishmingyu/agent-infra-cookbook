"""Teaching checkpoints are public-runtime records; SVG export retains their exact scenario and scope."""

import json
from pathlib import Path
import shutil
import subprocess
from xml.etree import ElementTree

import pytest

from scripts.input_learning import build_fixture

ROOT = Path(__file__).resolve().parents[1]


def test_saved_input_replay_matches_real_public_runtime_snapshots():
    fixture = json.loads((ROOT / 'book/learn/input-fixture.json').read_text())
    assert fixture == build_fixture()
    assert len(fixture['cases']) == 6 and sum(len(c['frames']) for c in fixture['cases']) == 41
    cases = {case['key']: case for case in fixture['cases']}
    for key in ('normal', 'reopen', 'save_failure'):
        final = cases[key]['frames'][-1]
        assert final['effects'] == ['A', 'B']
        assert final['requests'] == ['Read both sources', 'Keep the answer brief', 'Summarize the answer']
        assert [m['request_id'] for m in final['history'] if m['role'] == 'input'] == ['root', 'steer', 'follow']
        assert all(item['state'] == 'delivered' for item in final['inputs'])
    assert cases['budget']['frames'][-1]['inputs'][-1]['state'] == 'queued'
    assert len(cases['budget']['frames'][-1]['requests']) == 2
    assert cases['cancel_queued']['frames'][-1]['inputs'][-1]['state'] == 'cancelled'
    assert cases['cancel_run']['frames'][-1]['effects'] == ['A']
    assert cases['cancel_run']['frames'][-1]['pending_tools'] == []
    for case in fixture['cases']:
        for frame in case['frames']:
            receipts = [m['input_id'] for m in frame['history'] if m['role'] == 'input']
            assert len(receipts) == len(set(receipts))
            for i, entry in enumerate(frame['history']):
                if entry.get('tool_calls'):
                    calls = entry['tool_calls']
                    results = frame['history'][i+1:i+1+len(calls)]
                    assert [m['tool_call_id'] for m in results] == [c['id'] for c in calls]


@pytest.mark.skipif(shutil.which('node') is None, reason='Node is optional for the browser source checks')
def test_all_input_figures_are_standalone_and_static_figure_is_the_same_runtime_projection():
    script = """
import fs from 'node:fs';
import {inputFigure} from './book/learn/input-model.mjs';
const data=JSON.parse(fs.readFileSync('./book/learn/input-fixture.json','utf8'));
const all=data.cases.flatMap(c=>c.frames.map(frame=>inputFigure(frame)));
if(inputFigure(data.cases[0].frames.at(-1))!==fs.readFileSync('./docs/assets/interactive-inputs.svg','utf8'))process.exit(2);
console.log(JSON.stringify(all));
"""
    result = subprocess.run(['node', '--input-type=module', '-e', script], cwd=ROOT,
                            capture_output=True, text=True, check=True)
    figures = json.loads(result.stdout)
    assert len(figures) == 41
    for figure in figures:
        svg = ElementTree.fromstring(figure)
        assert svg.attrib['viewBox'] == '0 0 1200 935'
        assert 'OFFLINE PUBLIC RUNTIME SNAPSHOT' in figure
        assert '<script' not in figure
