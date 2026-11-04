"""The browser's policy, calibration and native contract examples agree with public Python decision interfaces."""

import json
from pathlib import Path
import shutil
import subprocess
import xml.etree.ElementTree as ET

import pytest

from agent.ext.decisions import ChoicePolicy, evaluate_choices
from agent.model.decisions import Answer, PROVIDERS, Question, decision_request, parse_decision

ROOT = Path(__file__).resolve().parents[1]
FIXTURE = json.loads((ROOT / 'book/learn/decision-fixture.json').read_text())
QUESTION = Question(FIXTURE['question']['name'], 'choice', FIXTURE['question']['instructions'],
                    choices=FIXTURE['question']['choices'])
pytestmark = pytest.mark.skipif(shutil.which('node') is None, reason='Node is needed for browser/Python conformance')


def node(script, data):
    result = subprocess.run(['node', '--input-type=module', '-e', script], cwd=ROOT,
                            input=json.dumps(data), capture_output=True, text=True, timeout=30, check=True)
    return json.loads(result.stdout)


def labeled_samples(traffic):
    samples = []
    for row in FIXTURE['samples']:
        if row.get('refused') or traffic == 'abstain':
            answer = Answer(QUESTION.name, 'choice', None, {}, refused=True)
        else:
            answer = Answer(QUESTION.name, 'choice', max(row['probabilities'], key=row['probabilities'].get),
                            row['probabilities'], row['confidence'])
        copies = 3 if traffic == 'harder' and row.get('difficult') else 1
        samples.extend([(answer, row['truth'])] * copies)
    return samples


def test_every_slider_operating_point_matches_python_policy_and_calibration():
    vectors, expected = [], []
    for traffic in ('original', 'harder', 'abstain'):
        samples = labeled_samples(traffic)
        for threshold in (i / 100 for i in range(101)):
            for margin in (0, 0.2, 0.5, 1):
                for bins in (3, 5, 10):
                    policy = ChoicePolicy(threshold, margin)
                    vectors.append({'traffic': traffic, 'threshold': threshold, 'margin': margin, 'bins': bins})
                    report = evaluate_choices(samples, policy, bins=bins)
                    report['errors'] = sum(policy.accepts(a) and a.value != truth for a, truth in samples)
                    report['reviewed'] = len(samples) - report['accepted']
                    report['routes'] = [policy.select(a) for a, _ in samples]
                    expected.append(report)
    script = """import {readFileSync} from 'node:fs';
import {decisionSamples,evaluatePolicy,validateDecisionFixture} from './book/learn/decision-model.mjs';
const fixture=validateDecisionFixture(JSON.parse(readFileSync('book/learn/decision-fixture.json','utf8')));
const input=[];for await(const data of process.stdin)input.push(data);
const reports=JSON.parse(input.join('')).map(options=>{
 const r=evaluatePolicy(decisionSamples(fixture,options.traffic),options);
 return {samples:r.samples,answered:r.answered,accepted:r.accepted,coverage:r.coverage,accuracy:r.accuracy,
  selective_error:r.selective_error,brier:r.brier,ece:r.ece,errors:r.errors,reviewed:r.reviewed,
  routes:r.rows.map(row=>row.route)};
});console.log(JSON.stringify(reports));"""
    actual = node(script, vectors)
    for vector, observed, wanted in zip(vectors, actual, expected, strict=True):
        assert observed.keys() == wanted.keys(), vector
        for key, value in wanted.items():
            if isinstance(value, float):
                assert observed[key] == pytest.approx(value, abs=1e-12), (vector, key)
            else:
                assert observed[key] == value, (vector, key)


def test_native_inspectors_match_encoders_and_all_native_responses_parse():
    script = """import {readFileSync} from 'node:fs';
import {nativeDecision} from './book/learn/decision-model.mjs';
const fixture=JSON.parse(readFileSync('book/learn/decision-fixture.json','utf8'));
console.log(JSON.stringify(['jev','pplx','openai'].flatMap(provider=>fixture.samples.map(sample=>
 ({provider,id:sample.id,...nativeDecision(fixture,provider,sample)})))));"""
    rows = node(script, None)
    samples = {row['id']: row for row in FIXTURE['samples']}
    parsed = {}
    for row in rows:
        sample = samples[row['id']]
        provider = row['provider']
        assert row['endpoint'] == PROVIDERS[provider][0] and row['key'] == PROVIDERS[provider][1]
        assert row['request'] == decision_request(provider, FIXTURE['models'][provider], sample['text'], [QUESTION])
        if sample.get('refused'):
            assert row['response'] is None and 'Application-level' in row['note']
            continue
        decision = parse_decision(json.dumps(row['response']), provider, [QUESTION])
        answer = decision.answers[QUESTION.name]
        assert answer.probabilities == sample['probabilities'] and answer.confidence == sample['confidence']
        assert decision.usage is None
        parsed[provider, sample['id']] = answer
    for sample in FIXTURE['samples']:
        if not sample.get('refused'):
            assert parsed['jev', sample['id']] == parsed['pplx', sample['id']] == parsed['openai', sample['id']]


def test_curve_threshold_ranges_have_real_python_operating_points_and_unmeasured_endpoints():
    vectors = [{'traffic': traffic, 'margin': margin, 'threshold': threshold}
               for traffic in ('original', 'harder', 'abstain') for margin in (0, 0.2, 1)
               for threshold in (0, 0.85, 0.95, 1)]
    script = """import {readFileSync} from 'node:fs';
import {decisionExperiment,decisionFlow,decisionCharts} from './book/learn/decision-model.mjs';
const fixture=JSON.parse(readFileSync('book/learn/decision-fixture.json','utf8'));
const input=[];for await(const data of process.stdin)input.push(data);
console.log(JSON.stringify(JSON.parse(input.join('')).map(options=>{
 const r=decisionExperiment(fixture,options);
 return {curve:r.curve,flow:decisionFlow(r,r.rows.find(row=>row.id==='09')),charts:decisionCharts(r)};
})));"""
    actual = node(script, vectors)
    for vector, report in zip(vectors, actual, strict=True):
        samples = labeled_samples(vector['traffic'])
        for point in report['curve']:
            for threshold in (point['threshold'], point['max_threshold']):
                wanted = evaluate_choices(samples, ChoicePolicy(threshold, vector['margin']), bins=5)
                assert point['accepted'] == wanted['accepted']
                assert point['error'] == wanted['selective_error']
                assert point['coverage'] == wanted['coverage']
        for kind, dimensions in [('flow', '0 0 1200 410'), ('charts', '0 0 1200 530')]:
            svg = ET.fromstring(report[kind])
            assert svg.attrib['viewBox'] == dimensions
            assert svg.find('{http://www.w3.org/2000/svg}title') is not None
            assert svg.find('{http://www.w3.org/2000/svg}desc') is not None
            assert 'NaN' not in report[kind] and 'Infinity' not in report[kind]
        if vector['traffic'] == 'abstain':
            assert all(point['error'] is None for point in report['curve'])
            assert 'Selective error is unmeasured.' in report['charts']
            assert 'Brier and ECE are unmeasured.' in report['charts']


def test_prediction_counterexample_and_calibration_population_are_explicit():
    samples = labeled_samples('original')
    baseline = evaluate_choices(samples, ChoicePolicy(0.85, 0.2), bins=5)
    stricter = evaluate_choices(samples, ChoicePolicy(0.95, 0.2), bins=5)
    assert baseline['accepted'] == 4 and baseline['selective_error'] == 0.25
    assert stricter['accepted'] == 2 and stricter['selective_error'] == 0.5
    assert baseline['brier'] == stricter['brier'] and baseline['ece'] == stricter['ece']
    assert all(ChoicePolicy(0, 0).select(answer) == 'review' for answer, _ in labeled_samples('abstain'))
