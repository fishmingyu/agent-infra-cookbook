import {compactionFigure} from './compaction-jobs-model.mjs';
const $ = id => document.getElementById(id);
let fixture, current, index = 0, unlocked = false;
function render() {
  const frame = current.frames[index];
  $('stage').max = String(current.frames.length - 1); $('stage').value = String(index);
  $('step').textContent = `${index + 1} / ${current.frames.length}`;
  $('diagram').innerHTML = compactionFigure(current, frame);
  $('evidence').textContent = JSON.stringify(frame, null, 2);
  $('calls').textContent = String(frame.calls.length); $('markers').textContent = String(frame.source.markers.length);
  $('publication').textContent = frame.source.publication ?? 'none';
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
  const result = choice === current.answer ? 'Correct.' : 'Inspect the saved boundary.';
  $('feedback').textContent = `${result} ${current.explanation}`;
  unlock();
});
$('skip').addEventListener('click', unlock);
$('back').addEventListener('click', () => { index--; render(); });
$('next').addEventListener('click', () => { index++; render(); });
$('stage').addEventListener('input', () => { index = Number($('stage').value); render(); });
$('download').addEventListener('click', () => {
  const svg = compactionFigure(current, current.frames[index]);
  const url = URL.createObjectURL(new Blob([svg], {type: 'image/svg+xml'}));
  const link = document.createElement('a'); link.href = url;
  link.download = `summary-${current.key}-${index}.svg`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});
for (const button of document.querySelectorAll('#debug button')) button.addEventListener('click', () => {
  $('debug-feedback').textContent = button.dataset.line === '1' ?
    'Correct. Losing a Future does not erase paid output or a committed marker. ' +
    'Inspect their owners before continuing.' :
    'That rule preserves ownership. Keep task progress, source publication ' +
    'and physical model spend independently checked.';
});
try {
  const response = await fetch('compaction-jobs-fixture.json');
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  fixture = await response.json();
  if (fixture.version !== 1 || !Array.isArray(fixture.cases) || !fixture.cases.length ||
      fixture.cases.some(item => !Array.isArray(item.frames) || !item.frames.length ||
        !['collect', 'fallback', 'hold'].includes(item.answer) ||
        item.frames.some(frame => !frame.job || !frame.source || !frame.frozen ||
          !Array.isArray(frame.children) || !Array.isArray(frame.responses) || !Array.isArray(frame.calls))))
    throw new Error('Invalid summary fixture');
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
  $('load-error').textContent = 'The recorded summary evidence could not load. Reload to retry.';
}
