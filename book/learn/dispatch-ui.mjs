import {validateDispatchFixture, dispatchView, dispatchFigure, chooseDispatchAction, escape} from './dispatch-model.mjs';

const byId = id => document.getElementById(id);
let fixture = null, exploring = false, caseId = 'publish', nodeId = 'start', guess = null, history = [];
let actionFeedback = '', lastAPI = '';
const selectedCase = () => fixture.cases.find(c => c.id === caseId);

function selectCase(id, node = null) {
  caseId = id; nodeId = node || selectedCase().start; history = []; actionFeedback = ''; lastAPI = '';
  byId('scenario').value = id;
}

function render() {
  byId('run').disabled = !fixture || !document.querySelector('input[name="guess"]:checked');
  byId('experiment').hidden = !exploring;
  if (!fixture || !exploring) { byId('feedback').textContent = ''; return; }
  const c = selectedCase(), node = c.nodes[nodeId], s = node.state, view = dispatchView(s), d = view.dispatch;
  byId('scenario-description').textContent = c.description;
  byId('held').textContent = `${s.held} / ${s.capacity}`;
  byId('source-starts').textContent = s.source_starts;
  byId('request-count').textContent = `${s.model_starts} total fixture starts · ${s.comparison_starts} for comparison`;
  byId('artifact').textContent = s.artifacts.a.revision ? `revision ${s.artifacts.a.revision}` : 'not published';
  byId('receipt-count').textContent = d?.publication ? `Producing receipt: revision ${d.publication.revision}` : 'No publication receipt for this claim';
  byId('dependent').textContent = view.dependent.status === 'completed' ? 'completed' : view.dependent.ready ? 'ready' : 'blocked';
  byId('dependent-detail').textContent = view.readiness;
  byId('diagram').innerHTML = dispatchFigure(s);
  byId('checkpoint-summary').textContent = s.owner_alive
    ? 'The old invocation is still running. A task can become pending while its original dispatch keeps the only worker slot.'
    : d?.publication && s.held
      ? 'The source publication is committed and its dependency is satisfied. Its dispatch slot still needs settlement before the comparison can obtain capacity.'
      : d?.status === 'active' && view.input?.answer_saved
        ? 'The original child answer is saved. The host has not collected it into the active dispatch record.'
        : `Source A is ${view.source.status}; its original input is ${view.input?.status || 'not admitted'}. ` +
          `The source has started ${s.source_starts} fixture request${s.source_starts === 1 ? '' : 's'}.`;
  const choices = [...node.edges, ...node.probes].sort((a,b) => {
    const rank = action => [...nodeId + action].reduce((sum,c) => sum + c.charCodeAt(0),0) % 29;
    return rank(a.action)-rank(b.action) || a.action.localeCompare(b.action);
  });
  byId('actions').innerHTML = choices.map(choice => `<button class="secondary" data-action="${escape(choice.action)}">${escape(fixture.actions[choice.action].label)}</button>`).join('');
  byId('action-feedback').textContent = actionFeedback;
  byId('last-api').textContent = lastAPI || 'Choose an action to inspect its exact Python API.';
  byId('evidence').textContent = JSON.stringify(s, null, 2);
  byId('back').disabled = history.length === 0;
  byId('terminal').textContent = node.edges.length ? '' : view.dependent.status === 'completed'
    ? 'This branch finished with a verified comparison. Explore another failure or return to an earlier checkpoint.'
    : view.source.status === 'completed'
      ? 'This branch ends here. The existing source publication remains valid; the separate comparison has not run.'
      : 'This branch closed admission without manufacturing source success. The dependent comparison remains blocked.';
  byId('feedback').textContent = guess
    ? view.source.status === 'completed' && d?.status === 'released'
      ? `${guess === 'reuse' ? 'Correct.' : 'A second source request was not required.'} ` +
        `The source finished with ${s.source_starts} fixture request start. Its committed receipt survived the lost return. Comparison requests are counted separately.`
      : 'Prediction recorded. Inspect the surviving evidence and finish the source dispatch; watch its request counter.'
    : 'Exploring the authored scenario; no prediction is scored.';
}

function start(prediction) {
  if (!fixture) return;
  guess = prediction ? document.querySelector('input[name="guess"]:checked')?.value : null;
  if (prediction && !guess) return;
  selectCase(fixture.prediction.case, prediction ? fixture.prediction.node : null);
  exploring = true; render(); byId('experiment-title').focus();
}

byId('prediction').addEventListener('change', () => {
  exploring = false; guess = null; history = []; actionFeedback = ''; lastAPI = ''; render();
});
byId('run').addEventListener('click', () => start(true));
byId('skip').addEventListener('click', () => start(false));
byId('scenario').addEventListener('change', () => { guess = null; selectCase(byId('scenario').value); render(); });
byId('reset').addEventListener('click', () => { guess = null; selectCase(caseId); render(); });
byId('actions').addEventListener('click', event => {
  const button = event.target.closest('button[data-action]');
  if (!button) return;
  const result = chooseDispatchAction(fixture, caseId, nodeId, button.dataset.action);
  if (result.advanced) history.push({nodeId, actionFeedback, lastAPI});
  nodeId = result.node;
  actionFeedback = `${result.advanced ? '' : 'No transition. '}${result.explanation}`;
  lastAPI = `${fixture.actions[button.dataset.action].api}${result.error ? ' → ' + result.error : ''}`;
  render(); byId('choose-title').focus({preventScroll:true});
});
byId('back').addEventListener('click', () => {
  const previous = history.pop();
  if (!previous) return;
  ({nodeId, actionFeedback, lastAPI} = previous); render();
});
byId('download').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([dispatchFigure(selectedCase().nodes[nodeId].state)], {type:'image/svg+xml'}));
  const link = document.createElement('a');link.href = url;link.download = `swarm-dispatch-${caseId}.svg`;link.click();
  setTimeout(() => URL.revokeObjectURL(url),1000);
});
byId('debug').addEventListener('click', event => {
  const button = event.target.closest('button[data-line]');
  if (!button) return;
  for (const line of byId('debug').querySelectorAll('button')) line.setAttribute('aria-pressed',String(line === button));
  byId('debug-feedback').textContent = button.dataset.line === '1'
    ? 'This is the first unsupported inference. Expiry fences publication; it does not prove that old execution stopped or release its slot.'
    : button.dataset.line === '0' ? 'This authority check is valid. Inspect the next claim about physical execution and capacity.'
      : 'The replacement is a consequence. Find the earlier inference that manufactured a free slot.';
});

async function load() {
  try {
    const response = await fetch(new URL('./dispatch-fixture.json', import.meta.url));
    if (!response.ok) throw new Error('checkpoints unavailable');
    fixture = validateDispatchFixture(await response.json());
    for (const c of fixture.cases) {
      const option = document.createElement('option');option.value = c.id;option.textContent = c.title;
      byId('scenario').append(option);
    }
    byId('loading').hidden = true;byId('skip').disabled = false;render();
  } catch {
    byId('loading').setAttribute('role','alert');
    byId('loading').textContent = 'Could not load the authored checkpoints. Reload this page or read the dispatch contract below.';
  }
}
load();
