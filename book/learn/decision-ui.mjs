import {decisionDefaults, decisionExperiment, decisionFlow, decisionCharts, nativeDecision,
  validateDecisionFixture, escape} from './decision-model.mjs';

const byId = id => document.getElementById(id);
const percentage = value => value === null ? 'Unmeasured' : `${(100 * value).toFixed(1)}%`;
let fixture = null, exploring = false, guess = null;
const settings = () => ({threshold: +byId('threshold').value, margin: +byId('margin').value,
  traffic: byId('traffic').value, bins: +byId('bins').value});

function reset() {
  for (const [key, value] of Object.entries(decisionDefaults)) byId(key).value = value;
  byId('sample').value = '09';
}

function metric(id, value) {
  byId(id).textContent = value;
  byId(id).classList.toggle('unmeasured', value === 'Unmeasured');
}

function render() {
  byId('run').disabled = !fixture || !document.querySelector('input[name="guess"]:checked');
  byId('experiment').hidden = !exploring;
  if (!fixture || !exploring) return;
  const report = decisionExperiment(fixture, settings());
  const row = report.rows.find(sample => sample.id === byId('sample').value);
  byId('threshold-value').textContent = report.threshold.toFixed(2);
  byId('margin-value').textContent = report.margin.toFixed(2);
  metric('coverage', percentage(report.coverage));
  metric('selective-error', percentage(report.selective_error));
  metric('brier', report.brier === null ? 'Unmeasured' : report.brier.toFixed(3));
  metric('ece', percentage(report.ece));
  byId('coverage-count').textContent = `${report.accepted} / ${report.samples} observations accepted`;
  byId('error-count').textContent = `${report.errors} wrong / ${report.accepted} accepted`;
  byId('ece-count').textContent = `${report.answered} answered observations · ${report.bins} bins`;
  byId('traffic-summary').textContent = report.traffic === 'harder'
    ? '16 observations from 12 distinct tickets. Difficult cases 05 and 09 each have weight 3; no new labels were collected.'
    : report.traffic === 'abstain' ? '12 application-level missing decisions. No vendor-specific refusal format is simulated.'
      : '12 distinct authored tickets: 11 distributions and 1 application-level missing decision. No model was measured.';
  byId('metric-status').textContent = `${report.accepted} of ${report.samples} accepted; selective error ${percentage(report.selective_error)}.`;
  byId('charts').innerHTML = decisionCharts(report);
  byId('flow').innerHTML = decisionFlow(report, row);
  byId('ticket').textContent = row.text;
  byId('case-evidence').textContent = row.refused ? 'No usable distribution or confidence is available for this observation.'
    : `Top probability ${row.top.toFixed(2)} · lead ${row.gap.toFixed(2)} · separate confidence field ${row.confidence.toFixed(2)}.`;
  byId('flow-explanation').textContent = row.refused ? 'No distribution: this observation goes to review at every threshold.'
    : `${row.accepted ? 'The gate accepts' : 'The gate reviews'} ticket ${row.id}. Its evaluation label is ${row.truth}; ` +
      `${row.hit ? 'the predicted label matches' : 'the predicted label is wrong'}. The gate never reads that label.`;
  const distinct = new Map();
  for (const sample of report.rows) {
    const previous = distinct.get(sample.id);
    if (previous) previous.weight += 1;
    else distinct.set(sample.id, {...sample, weight: 1});
  }
  byId('cases').innerHTML = [...distinct.values()].map(sample => `<tr class="${sample.id === row.id ? 'current' : ''}">
    <td><button class="secondary" data-case="${escape(sample.id)}" aria-pressed="${sample.id === row.id}">Case ${escape(sample.id)}</button></td>
    <td>${sample.weight}</td><td>${escape(sample.truth)}</td><td>${escape(sample.selected || 'unavailable')}</td>
    <td>${sample.top === null ? '—' : sample.top.toFixed(2)}</td><td>${sample.gap === null ? '—' : sample.gap.toFixed(2)}</td>
    <td>${escape(sample.route)}</td><td>${sample.refused ? 'no decision' : sample.hit ? 'matches label' : 'wrong label'}</td></tr>`).join('');
  const native = nativeDecision(fixture, byId('provider').value, row);
  byId('endpoint').textContent = `POST ${native.endpoint} · Authorization: Bearer $${native.key}`;
  byId('native-note').textContent = native.note;
  byId('request-json').textContent = JSON.stringify(native.request, null, 2);
  byId('response-json').textContent = native.response ? JSON.stringify(native.response, null, 2)
    : 'No native response is asserted for this application-level missing decision.';
}

function start(prediction) {
  if (!fixture) return;
  guess = prediction ? document.querySelector('input[name="guess"]:checked')?.value : null;
  if (prediction && !guess) return;
  reset(); exploring = true;
  if (prediction) {
    byId('threshold').value = 0.95;
    const baseline = decisionExperiment(fixture), stricter = decisionExperiment(fixture, {threshold: 0.95});
    byId('feedback').textContent = `${guess === 'rise' ? 'Correct.' : 'The accepted error rate rises here.'} ` +
      `On the original fixture with margin 0.20: ${baseline.accepted}/${baseline.samples} accepted and ` +
      `${baseline.errors}/${baseline.accepted} wrong become ${stricter.accepted}/${stricter.samples} accepted and ` +
      `${stricter.errors}/${stricter.accepted} wrong. Case 09 remains confidently wrong. This counterexample is not a vendor benchmark.`;
  } else byId('feedback').textContent = 'Explore the authored fixture; no prediction is scored.';
  render();
}

byId('prediction').addEventListener('change', () => {
  exploring = false; guess = null; byId('feedback').textContent = ''; render();
});
byId('run').addEventListener('click', () => start(true));
byId('skip').addEventListener('click', () => start(false));
for (const id of ['threshold', 'margin', 'traffic', 'bins', 'sample', 'provider']) byId(id).addEventListener('input', render);
byId('baseline').addEventListener('click', () => { byId('threshold').value = 0.85; render(); });
byId('stricter').addEventListener('click', () => { byId('threshold').value = 0.95; render(); });
byId('reset').addEventListener('click', () => { reset(); render(); });
byId('cases').addEventListener('click', event => {
  const button = event.target.closest('button[data-case]');
  if (button) { byId('sample').value = button.dataset.case; render(); }
});
byId('debug').addEventListener('click', event => {
  const button = event.target.closest('button[data-line]');
  if (!button) return;
  for (const line of byId('debug').querySelectorAll('button')) line.setAttribute('aria-pressed', String(line === button));
  byId('debug-feedback').textContent = button.dataset.line === '1'
    ? 'This is the first invalid calculation. Zero accepted supplies no denominator; selective error is unmeasured.'
    : button.dataset.line === '0' ? 'These counts are valid. Inspect how the denominator is later changed.'
      : 'The zero-error claim is a consequence. Find the earlier invented denominator.';
});
for (const kind of ['charts', 'flow']) byId(`download-${kind}`).addEventListener('click', () => {
  const report = decisionExperiment(fixture, settings());
  const svg = kind === 'charts' ? decisionCharts(report) : decisionFlow(report,
    report.rows.find(row => row.id === byId('sample').value));
  const url = URL.createObjectURL(new Blob([svg], {type: 'image/svg+xml'}));
  const link = document.createElement('a');
  link.href = url; link.download = kind === 'charts' ? 'decision-calibration.svg' : 'decision-routing-gate.svg'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

async function load() {
  try {
    const response = await fetch(new URL('./decision-fixture.json', import.meta.url));
    if (!response.ok) throw new Error('fixture unavailable');
    fixture = validateDecisionFixture(await response.json());
    for (const sample of fixture.samples) {
      const option = document.createElement('option');
      option.value = sample.id; option.textContent = `Case ${sample.id} · ${sample.text}`;
      byId('sample').append(option);
    }
    reset(); byId('loading').hidden = true; byId('skip').disabled = false; render();
  } catch {
    byId('loading').setAttribute('role', 'alert');
    byId('loading').textContent = 'Could not load the authored dataset. Reload this page or read the decision chapter below.';
  }
}
load();
