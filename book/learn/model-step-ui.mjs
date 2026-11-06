import {modelStepFigure} from './model-step-model.mjs';
const $ = id => document.getElementById(id);
let fixture, current, index = 0, unlocked = false;
function render() {
  const frame = current.frames[index];
  $('stage').max = String(current.frames.length - 1); $('stage').value = String(index);
  $('step').textContent = `${index + 1} / ${current.frames.length}`;
  $('diagram').innerHTML = modelStepFigure(current, frame); $('evidence').textContent = JSON.stringify(frame, null, 2);
  $('calls').textContent = String(frame.calls); $('models').textContent = String(frame.steps.length);
  $('effects').textContent = String(frame.effects);
  $('back').disabled = !unlocked || index === 0;
  $('next').disabled = !unlocked || index === current.frames.length - 1;
  $('download').disabled = !unlocked;
}
function reset() {
  index = 0; unlocked = false; $('stage').disabled = true; $('run').disabled = true;
  $('feedback').textContent = ''; $('decision-question').textContent = current.question;
  for (const radio of document.querySelectorAll('input[name="prediction"]')) radio.checked = false;
  render();
}
function unlock() { unlocked = true; $('stage').disabled = false; render(); }
$('scenario').addEventListener('change', () => {
  current = fixture.cases.find(item => item.key === $('scenario').value); reset();
});
for (const radio of document.querySelectorAll('input[name="prediction"]')) radio.addEventListener('change', () => {
  index = 0; unlocked = false; $('stage').disabled = true; $('run').disabled = false;
  $('feedback').textContent = ''; render();
});
$('run').addEventListener('click', () => {
  const choice = document.querySelector('input[name="prediction"]:checked')?.value;
  if (!choice) return;
  $('feedback').textContent = choice === current.answer ?
    'Correct. Follow the recorded identities and check which journal owns the remaining decision.' :
    'Inspect the evidence: known output, fresh dispatch, unknown effects and current authority ' +
    'need different decisions.';
  unlock();
});
$('skip').addEventListener('click', unlock);
$('back').addEventListener('click', () => { index--; render(); });
$('next').addEventListener('click', () => { index++; render(); });
$('stage').addEventListener('input', () => { index = Number($('stage').value); render(); });
$('download').addEventListener('click', () => {
  const url = URL.createObjectURL(new Blob([modelStepFigure(current, current.frames[index])], {type: 'image/svg+xml'}));
  const link = document.createElement('a'); link.href = url;
  link.download = `model-step-${current.key}-${index}.svg`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
for (const button of document.querySelectorAll('#debug button')) button.addEventListener('click', () => {
  $('debug-feedback').textContent = button.dataset.line === '1' ?
    'Correct. Identical prompts can belong to different accepted inputs and saved-history points.' :
    'That rule preserves ownership. Prompt equality alone cannot identify a workflow result.';
});
try {
  const response = await fetch('model-step-fixture.json');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  fixture = await response.json();
  if (fixture.version !== 1 || !Array.isArray(fixture.cases) || !fixture.cases.length ||
      fixture.cases.some(item => !Array.isArray(item.frames) || !item.frames.length ||
        item.frames.some(frame => !Array.isArray(frame.steps) || !Array.isArray(frame.responses))))
    throw new Error('Invalid model-step fixture');
  for (const item of fixture.cases) {
    const option = document.createElement('option'); option.value = item.key;
    option.textContent = item.title; $('scenario').append(option);
  }
  current = fixture.cases[0]; $('scenario').disabled = false; $('prediction').disabled = false;
  $('skip').disabled = false; reset();
} catch {
  for (const id of ['run', 'skip', 'back', 'next', 'download', 'stage', 'scenario', 'prediction'])
    $(id).disabled = true;
  $('diagram').replaceChildren(); $('evidence').textContent = '';
  $('load-error').textContent = 'The recorded model-step evidence could not load. Reload to retry.';
}
