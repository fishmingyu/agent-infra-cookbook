import {budgetFigure, budgetStages, budgetState} from './shared-budget.mjs';

const byId = id => document.getElementById(id);
let exploring = false, guess = null;
const state = () => budgetState({stage: byId('stage').value, outcome: byId('outcome').value,
  resolved: byId('resolved').checked});

function render() {
  const s = state();
  byId('diagram').innerHTML = budgetFigure(s);
  byId('explanation').textContent = s.explanation;
  byId('step-name').textContent = budgetStages[s.stage];
  byId('spent').textContent = s.snapshot.spent;
  byId('held').textContent = s.snapshot.held;
  byId('open').textContent = s.snapshot.uncertain ? 'no · unresolved usage' : s.snapshot.overrun
    ? 'no · overrun' : `up to ${s.snapshot.available} tokens`;
  byId('resolved').disabled = s.outcome !== 'unknown';
  byId('stage').disabled = !exploring;
  byId('back').disabled = !exploring || s.stage === 0;
  byId('next').disabled = !exploring || s.stage === 5;
  byId('run').disabled = !document.querySelector('input[name="guess"]:checked');
  byId('feedback').textContent = exploring && guess ? guess === 'one'
    ? 'Correct: both cannot reserve 500 from the same 800. The transaction decides who may dispatch.'
    : 'A separate balance check is not enough. At competing admission, B sees only the unreserved 300.' : '';
}
byId('prediction').addEventListener('change', () => {
  exploring = false; guess = null; byId('stage').value = 0; render();
});
function start(prediction) {
  exploring = true;
  guess = prediction ? document.querySelector('input[name="guess"]:checked')?.value : null;
  byId('stage').value = 2;
  render();
}
byId('run').addEventListener('click', () => start(true));
byId('skip').addEventListener('click', () => start(false));
for (const id of ['stage', 'outcome', 'resolved']) byId(id).addEventListener('input', render);
byId('back').addEventListener('click', () => { byId('stage').value = Math.max(0, +byId('stage').value - 1); render(); });
byId('next').addEventListener('click', () => { byId('stage').value = Math.min(5, +byId('stage').value + 1); render(); });
byId('debug').addEventListener('click', event => {
  const button = event.target.closest('button[data-line]');
  if (!button) return;
  for (const line of byId('debug').querySelectorAll('button')) line.setAttribute('aria-pressed', String(line === button));
  byId('debug-feedback').textContent = button.dataset.line === '1'
    ? 'This is the first invalid transition. A timeout cannot establish final usage or zero cost.'
    : button.dataset.line === '0' ? 'Keeping uncertainty is correct. Inspect how it is later resolved.'
      : 'The extra dispatch is a consequence. Find the earlier unsupported release.';
});
byId('download').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([budgetFigure(state())], {type: 'image/svg+xml'}));
  const link = document.createElement('a');
  link.href = url; link.download = 'shared-token-budget.svg'; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
render();
