"""The ownership lesson replays real journals; fixed UI views never become runtime routing authority."""

import json
from pathlib import Path
import shutil
import subprocess
from xml.etree import ElementTree

import pytest

from scripts.tree_learning import build_fixture

ROOT = Path(__file__).resolve().parents[1]


def test_owned_tree_fixture_matches_public_runtime_and_preserves_distinct_ownership():
    saved = json.loads((ROOT / 'book/learn/tree-fixture.json').read_text())
    assert saved == build_fixture()
    assert len(saved['cases']) == 9 and sum(len(c['frames']) for c in saved['cases']) == 36
    cases = {c['key']: c for c in saved['cases']}
    for case in saved['cases']:
        bound = {}
        for frame in case['frames']:
            for item in frame['inputs']:
                identity = item['member'], item['requester'], item['target_kind'], item['target']
                assert bound.setdefault(item['id'], identity) == identity
            assert sum(s['state'] != 'released' for s in frame['slots']) <= frame['capacity']
            assert not any(s['member'] == 'lead' for s in frame['slots'])
            for member in frame['members']:
                if member['id'] == 'reviewer/checker':
                    assert member['parent'] == 'reviewer' and member['depth'] == 2
    switched = cases['switched']['frames'][-1]
    assert switched['selected_view'] == 'B' and switched['deliveries'][0]['target'] == 'A'
    later = cases['later_request']['frames'][-1]
    assert [(i['id'], i['target']) for i in later['inputs']] == [('i1', 'A'), ('i2', 'reviewer'), ('i3', 'B')]
    assert later['deliveries'][-1]['answer'] == 'Confirmed 42 samples'
    assert later['effects'] == ['read_fixture'] and len(later['requests']) == 5
    inherited = cases['inherited']['frames'][-1]
    assert inherited['branch_receipts']['Inherited'] == {'own': 0, 'inherited': 1}
    assert inherited['deliveries'][0]['acked'] is False
    capacity = cases['capacity']['frames'][-1]
    assert len(capacity['slots']) == 1 and capacity['slots'][0]['member'] == 'reviewer'
    assert 'checker' not in capacity['requests'] and capacity['error']
    cancelled = cases['cancel']['frames'][-1]
    recovered = cases['recover']['frames'][-1]
    assert cancelled['slots'][-1]['state'] == 'held'
    assert recovered['slots'][-1]['state'] == 'released'
    assert cancelled['requests'] == recovered['requests']
    assert all(m['closed'] for m in recovered['members'] if m['id'] != 'lead')
    assert cases['stale']['frames'][-1]['error'] == 'stale tree caller activation'
    assert cases['copied_store']['frames'][-1]['deliveries'][0]['acked'] is False


@pytest.mark.skipif(shutil.which('node') is None, reason='Node is optional for browser source checks')
def test_all_owned_tree_figures_are_standalone_and_static_figure_matches_the_recorded_projection():
    script = """
import fs from 'node:fs';
import {treeFigure} from './book/learn/tree-model.mjs';
const data=JSON.parse(fs.readFileSync('./book/learn/tree-fixture.json','utf8'));
const figures=data.cases.flatMap(c=>c.frames.map(frame=>treeFigure(frame)));
const final=data.cases.find(c=>c.key==='later_request').frames.at(-1);
if(treeFigure(final)!==fs.readFileSync('./docs/assets/child-tree.svg','utf8'))process.exit(2);
console.log(JSON.stringify(figures));
"""
    result = subprocess.run(
        ['node', '--input-type=module', '-e', script], cwd=ROOT, capture_output=True, text=True, check=True
    )
    figures = json.loads(result.stdout)
    assert len(figures) == 36
    for figure in figures:
        root = ElementTree.fromstring(figure)
        assert root.attrib['viewBox'] == '0 0 1200 970'
        assert 'PUBLIC OFFLINE RUNTIME RECORD' in figure and '<script' not in figure
