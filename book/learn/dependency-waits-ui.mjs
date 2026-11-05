import {dependencyFigure, explainTask} from './dependency-waits-model.mjs';
const $ = id => document.getElementById(id);
let fixture, current, index = 0, unlocked = false, selectedTask = 'parent';
function render() {
  const frame = current.frames[index];
  $('stage').max = String(current.frames.length - 1); $('stage').value = String(index);
  $('step').textContent = `${index + 1} / ${current.frames.length}`;
  $('diagram').innerHTML = dependencyFigure(current, frame);
  $('evidence').textContent = JSON.stringify(frame, null, 2);
  $('slots').textContent = `${frame.slots.filter(slot => slot.status === 'active').length} / 1`;
  $('calls').textContent = String(frame.requests); $('spent').textContent = String(frame.budget.spent);
  $('task-detail').textContent = explainTask(frame, selectedTask);
  $('back').disabled = !unlocked || index === 0;
  $('next').disabled = !unlocked || index === current.frames.length - 1;
  $('download').disabled = !unlocked;
  for (const button of document.querySelectorAll('[data-task]')) {
    button.disabled = !unlocked; button.setAttribute('aria-pressed', String(button.dataset.task === selectedTask));
  }
}
function reset() {
  index = 0; unlocked = false; selectedTask = 'parent';
  $('stage').disabled = true; $('run').disabled = true;
  $('feedback').textContent = ''; $('task-detail').textContent = '';
  $('debug-feedback').textContent = ''; $('decision-question').textContent = current.question;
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
  const result = choice === current.answer ? 'Correct.' : 'Inspect the saved boundary.';
  $('feedback').textContent = `${result} ${current.explanation}`;
  unlock();
});
$('skip').addEventListener('click', unlock);
$('back').addEventListener('click', () => { index--; render(); });
$('next').addEventListener('click', () => { index++; render(); });
$('stage').addEventListener('input', () => { index = Number($('stage').value); render(); });
for (const button of document.querySelectorAll('[data-task]')) button.addEventListener('click', () => {
  selectedTask = button.dataset.task; render();
});
$('download').addEventListener('click', () => {
  const svg = dependencyFigure(current, current.frames[index]);
  const url = URL.createObjectURL(new Blob([svg], {type: 'image/svg+xml'}));
  const link = document.createElement('a'); link.href = url;
  link.download = `dependency-${current.key}-${index}.svg`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
for (const button of document.querySelectorAll('#debug button')) button.addEventListener('click', () => {
  $('debug-feedback').textContent = button.dataset.line === '1' ?
    'Correct. Cancellation fences writes; it does not prove that the invocation ended or the owned subtree drained.' :
    'That rule preserves the join boundary. A cancelled status alone cannot establish actual settlement.';
});
try {
  const response = await fetch('dependency-waits-fixture.json');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  fixture = await response.json();
  if (fixture.version !== 1 || !Array.isArray(fixture.cases) || !fixture.cases.length ||
      fixture.cases.some(item => !Array.isArray(item.frames) || !item.frames.length || item.frames.some(frame =>
        !Array.isArray(frame.tasks) || !Array.isArray(frame.slots) || !Array.isArray(frame.inputs) ||
        !Array.isArray(frame.local) || !frame.budget || !frame.wake))) throw new Error('Invalid dependency fixture');
  for (const item of fixture.cases) for (const frame of item.frames) dependencyFigure(item, frame);
  for (const item of fixture.cases) {
    const option = document.createElement('option'); option.value = item.key;
    option.textContent = item.title; $('scenario').append(option);
  }
  current = fixture.cases[0]; $('scenario').disabled = false; $('prediction').disabled = false;
  $('skip').disabled = false; reset();
} catch {
  for (const id of ['run', 'skip', 'back', 'next', 'download', 'stage', 'scenario', 'prediction']) {
    $(id).disabled = true;
  }
  for (const button of document.querySelectorAll('[data-task]')) button.disabled = true;
  $('diagram').replaceChildren(); $('evidence').textContent = ''; $('task-detail').textContent = '';
  $('load-error').textContent = 'The dependency evidence could not load. Reload to retry.';
}
