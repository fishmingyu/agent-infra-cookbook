"""Authored replay checkpoints and browser transitions agree with real public runtime operations."""

import json
from pathlib import Path
import shutil
import subprocess
import xml.etree.ElementTree as ET

import pytest

from scripts.dispatch_learning import build_fixture


ROOT = Path(__file__).resolve().parents[1]
FIXTURE = json.loads((ROOT / 'book/learn/dispatch-fixture.json').read_text())


def checkpoint(case, path):
    return next(c for c in FIXTURE['cases'] if c['id'] == case)['nodes'][path]['state']


def source(state):
    return next(d for d in reversed(state['dispatches']) if d['task'] == 'a')


def test_all_authored_checkpoints_and_no_change_probes_are_reproduced_by_public_python_runtime():
    assert build_fixture() == FIXTURE
    assert len(FIXTURE['cases']) == 9
    assert sum(len(c['nodes']) for c in FIXTURE['cases']) == 100
    assert all(node['state']['billing_usage'] is None for c in FIXTURE['cases'] for node in c['nodes'].values())


def test_lost_publication_return_and_later_overwrite_reuse_exact_producing_evidence():
    saved = checkpoint('publish', 'reserve/dispatch/settle')
    assert saved['held'] == 1 and saved['source_starts'] == 1
    assert source(saved)['status'] == 'returned' and source(saved)['publication']['revision'] == 1
    assert next(t for t in saved['tasks'] if t['id'] == 'join')['ready']
    final = checkpoint('publish', 'reserve/dispatch/settle/reopen/overwrite/settle/dependent')
    assert final['held'] == 0 and final['source_starts'] == 1 and final['comparison_starts'] == 1
    assert final['artifacts']['a']['revision'] == 2 and final['artifacts']['join']['content'] == 'Source A + Source B'
    join = next(d for d in final['dispatches'] if d['task'] == 'join')
    assert join['prompt']['dependencies'][0] == {'task': 'a', 'name': 'a', 'revision': 1, 'content': 'Source A'}


def test_replay_veto_and_explicit_host_grant_are_distinct_from_stopping_the_old_owner():
    safe = checkpoint('model', 'reserve/dispatch/reopen/recover')
    unsafe = checkpoint('unsafe', 'reserve/dispatch/reopen/recover')
    assert source(safe)['status'] == 'admitted' and source(unsafe)['status'] == 'blocked'
    assert unsafe['children'][0]['inputs'][0]['status'] == 'uncertain' and unsafe['source_starts'] == 1
    retried = checkpoint('unsafe', 'reserve/dispatch/reopen/recover/retry/dispatch')
    assert source(retried)['input'] == source(unsafe)['input']
    assert retried['children'][0]['inputs'][0]['attempts'] == 2 and retried['source_starts'] == 2


def test_saved_answer_cannot_accidentally_run_its_queued_followup():
    final = checkpoint('outcome', 'reserve/dispatch/reopen/followup/recover/settle/dependent')
    assert final['source_starts'] == 1 and final['comparison_starts'] == 1
    child = final['children'][0]
    assert [row['status'] for row in child['inputs']] == ['completed', 'queued']
    assert child['inputs'][1]['attempts'] == 0 and final['held'] == 0


def test_approval_and_reverification_do_not_fabricate_effects_or_new_inference():
    approved = checkpoint('approval', 'reserve/dispatch/settle/approve')
    assert approved['effects'] == 0 and approved['children'][0]['approvals'] == 0
    finished = checkpoint('approval', 'reserve/dispatch/settle/approve/retry/dispatch/settle/dependent')
    assert finished['effects'] == 1 and finished['children'][0]['inputs'][0]['attempts'] == 2
    verified = checkpoint('verifier', 'reserve/dispatch/settle/validate/retry/settle/dependent')
    assert verified['source_starts'] == 1 and verified['artifacts']['a']['revision'] == 1


def test_expiry_and_pending_board_work_do_not_release_a_live_dispatch_slot():
    fenced = checkpoint('lease', 'reserve/dispatch/expire/fence')
    assert fenced['owner_alive'] and fenced['held'] == 1
    assert next(t for t in fenced['tasks'] if t['id'] == 'a')['ready']
    joined = checkpoint('lease', 'reserve/dispatch/expire/fence/join/settle')
    assert not joined['owner_alive'] and joined['held'] == 1 and source(joined)['status'] == 'blocked'
    retired = checkpoint('lease', 'reserve/dispatch/expire/fence/join/settle/retire')
    assert retired['held'] == 0 and retired['artifacts']['a']['revision'] == 0


@pytest.mark.skipif(shutil.which('node') is None, reason='Node is needed for browser checkpoint conformance')
def test_every_browser_action_selects_its_recorded_python_checkpoint_and_exports_valid_svg():
    script = """import {readFileSync} from 'node:fs';
import {validateDispatchFixture,chooseDispatchAction,dispatchView,dispatchFigure}
 from './book/learn/dispatch-model.mjs';
const fixture=validateDispatchFixture(JSON.parse(readFileSync('book/learn/dispatch-fixture.json','utf8')));
const rows=[];
for(const c of fixture.cases)for(const [id,node] of Object.entries(c.nodes)){
 for(const edge of [...node.edges,...node.probes]){
  const result=chooseDispatchAction(fixture,c.id,id,edge.action);
  if(result.node!==(edge.target||id)||result.advanced!==('target'in edge))
   throw new Error('incorrect browser transition');
 }
 const view=dispatchView(node.state);
 rows.push({case:c.id,node:id,source:view.source.status,ready:view.dependent.ready,
  held:node.state.held,svg:dispatchFigure(node.state)});
}
let rejected=0;for(const mutate of [f=>f.cases[0].nodes.start.edges[0].target='missing',
 f=>f.cases[0].nodes.start.state.held=2,f=>f.cases[0].nodes.start.edges[0].target='start']){
 const copy=structuredClone(fixture);mutate(copy);try{validateDispatchFixture(copy);}catch{rejected++;}
}
if(rejected!==3)throw new Error('malformed fixture accepted');
console.log(JSON.stringify(rows));"""
    result = subprocess.run(['node', '--input-type=module', '-e', script], cwd=ROOT,
                            capture_output=True, text=True, timeout=15, check=True)
    rows = json.loads(result.stdout)
    assert len(rows) == 100
    for row in rows:
        wanted = checkpoint(row['case'], row['node'])
        assert row['held'] == wanted['held']
        assert row['source'] == next(t for t in wanted['tasks'] if t['id'] == 'a')['status']
        root = ET.fromstring(row['svg'])
        assert root.attrib['viewBox'] == '0 0 1280 740'
        assert root.find('{http://www.w3.org/2000/svg}title') is not None
        assert root.find('{http://www.w3.org/2000/svg}desc') is not None
        assert 'NaN' not in row['svg'] and 'Infinity' not in row['svg']
