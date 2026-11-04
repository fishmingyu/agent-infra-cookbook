"""The branch replay is generated from public Python records, with portable, escaped SVG projections."""

import json
from pathlib import Path
import shutil
import subprocess
import xml.etree.ElementTree as ET

import pytest

from scripts.branch_learning import build_fixture


ROOT = Path(__file__).resolve().parents[1]


def test_branch_fixture_matches_real_runtime_and_preserves_publication_boundaries():
    actual = json.loads((ROOT / 'book/learn/branch-fixture.json').read_text())
    assert actual == build_fixture()
    expected = {'unchanged': 'published', 'advanced': 'held', 'adopt': 'published', 'rewound': 'held',
                'cancelled': 'blocked', 'captured': 'published', 'missing': 'blocked', 'reopen': 'published',
                'source_advanced': 'published', 'partial': 'blocked'}
    for case in actual['cases']:
        assert case['outcome'] == expected[case['key']]
        frames = case['frames']
        assert all(frame['source_effects'] == 1 for frame in frames)
        assert frames[0]['summary_calls'] == 0 and frames[-1]['summary_calls'] == (0 if case['key'] == 'partial' else 1)
        for frame in frames:
            nodes = {node['id']: node for node in frame['nodes']}
            for path in frame['paths'].values():
                assert all(nodes[node]['parent'] == (path[i-1] if i else None) for i, node in enumerate(path))
            assert all(message['role'] in ('user', 'assistant', 'tool') for message in frame['model_view'])
            job = frame['job']
            if job is not None:
                selected = set(job['selected'])
                source_nodes = [nodes[id] for id in frame['paths']['cache'] if id in selected]
                assert source_nodes[0]['position'] == 0
                assert source_nodes[-1]['position'] == source_nodes[-1]['size'] - 1
                if job['published_node']:
                    marker = nodes[job['published_node']]['item']
                    assert marker['role'] == 'branch_summary' and marker['source_head'] == job['source']
                    assert marker['prepared_target'] == job['prepared_target']
        if case['key'] == 'missing':
            assert frames[-1]['budget']['uncertain'] == 1 and not frames[-1]['job']['raw_saved']
        if case['key'] == 'cancelled':
            assert frames[-1]['job']['raw_saved'] and frames[-1]['job']['cancelled']


@pytest.mark.skipif(shutil.which('node') is None, reason='Node is needed to validate the browser projection')
def test_every_recorded_branch_frame_has_a_self_contained_labeled_svg():
    fixture = json.loads((ROOT / 'book/learn/branch-fixture.json').read_text())
    frames = [frame for case in fixture['cases'] for frame in case['frames']]
    script = """import {branchFigure} from './book/learn/branch-model.mjs';
const chunks=[];for await(const chunk of process.stdin)chunks.push(chunk);
console.log(JSON.stringify(JSON.parse(chunks.join('')).map(frame=>branchFigure(frame))));"""
    result = subprocess.run(['node', '--input-type=module', '-e', script], cwd=ROOT,
                            input=json.dumps(frames), capture_output=True, text=True, check=True, timeout=15)
    rendered = json.loads(result.stdout)
    assert len(rendered) == len(frames)
    for frame, raw in zip(frames, rendered, strict=True):
        svg = ET.fromstring(raw)
        assert svg.attrib['viewBox'] == '0 0 1200 830'
        assert svg.find('{http://www.w3.org/2000/svg}title') is not None
        assert svg.find('{http://www.w3.org/2000/svg}desc') is not None
        assert frame['action'] in ''.join(svg.itertext())
        assert '<script' not in raw and 'http://' not in raw.replace('http://www.w3.org/2000/svg', '')
