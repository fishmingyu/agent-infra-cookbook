const xml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function text(x, y, value, cls = 'body', limit = 44) {
  const lines = []; let line = '';
  for (const word of String(value).split(/\s+/)) {
    if (line && `${line} ${word}`.length > limit) { lines.push(line); line = word; }
    else line += (line ? ' ' : '') + word;
  }
  if (line) lines.push(line);
  return lines.map((line, i) => `<text x="${x}" y="${y + 20 * i}" class="${cls}">${xml(line)}</text>`).join('');
}
const box = (x, y, w, h, cls = 'paper') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="10" class="${cls}"/>`;
export function schedulerFigure(scenario, frame) {
  if (frame.tasks.length > 2 || frame.slots.length > 5) throw new Error('Scheduler lesson exceeds its two-task/five-slot layout.');
  const active = frame.slots.filter(slot => slot.status === 'active').length;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1320" height="1120" viewBox="0 0 1320 1120"
    role="img" aria-labelledby="scheduler-title scheduler-desc">
  <title id="scheduler-title">${xml(scenario.title)}</title><desc id="scheduler-desc">${xml(frame.note)}
  Task claims and invocation tokens commit together before handlers. Worker reservations and completion receipts
  live in a different store. A sleeping deadline occupies no worker after settlement; capacity grants no replay consent.</desc>
  <defs><marker id="scheduler-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
  <path d="M0 0L8 4L0 8Z" fill="var(--muted,#4a5261)"/></marker></defs>
  <style>text{font:14px "Lab Sans","Lab Sans Fallback",Arial,sans-serif;fill:var(--ink,#14171c)}.display{font-size:28px;font-weight:600}
  .heading{font-size:16px;font-weight:600}.label{font-size:11px;letter-spacing:1px;fill:var(--muted,#4a5261)}
  .small{font-size:13px;fill:var(--muted,#4a5261)}.mono{font:12px "Lab Mono",ui-monospace,monospace;fill:var(--muted,#4a5261)}
  rect{stroke:var(--line-strong,#c6ccd5);stroke-width:1}.paper{fill:var(--paper,#ffffff)}.region{fill:var(--sunken,#f4f5f7)}
  .known{fill:var(--ok-pale,#e3f3e9);stroke:var(--ok,#11703c)}.live{fill:var(--accent-pale,#e8eefb);stroke:var(--accent,#1a4fc4)}
  .held{fill:var(--warn-pale,#fbf0da);stroke:var(--warn,#8a5300)}.quiet{fill:var(--sunken,#f4f5f7)}
  .arrow{fill:none;stroke:var(--muted,#4a5261);stroke-width:1.5;marker-end:url(#scheduler-arrow)}
  .dash{stroke-dasharray:5 5}</style>
  <rect width="1320" height="1120" fill="var(--paper,#ffffff)" stroke="none"/>
  ${text(40, 35, 'DURABLE PHASE SCHEDULER / RESERVATION IS NOT INVOCATION OWNERSHIP', 'label', 130)}
  ${text(40, 78, 'Persist the checkpoint. Release the worker.', 'display', 100)}
  ${box(40, 112, 1240, 66, 'region')}
  ${text(60, 138, `INJECTED CLOCK ${frame.clock} / ${active} OF ${frame.workers} SLOTS RESERVED`, 'label', 95)}
  ${text(60, 164, `Physical model dispatches: ${frame.requests}. Local Futures are observations, not durable checkpoints.`,
    'body', 135)}

  ${box(40, 208, 624, 440)}
  ${text(60, 240, 'A / TASK JOURNAL', 'label', 65)}
  ${text(60, 266, 'A running claim and its invocation token commit together.', 'body', 75)}
  ${box(704, 208, 576, 440, 'region')}
  ${text(724, 240, 'B / SCHEDULER JOURNAL', 'label', 65)}
  ${text(724, 266, 'Reserve before submit. Settle after the handler ends.', 'body', 66)}`;
  frame.tasks.forEach((task, i) => {
    const y = 289 + i * 108;
    svg += box(60, y, 584, 91, task.status === 'running' ? 'live' : task.status === 'uncertain' ||
      task.status === 'cancelled' ? 'held' : task.status === 'sleeping' ? 'quiet' : 'known')
      + text(78, y + 27, `${task.id} / ${task.phase} / ${task.status}`, 'heading', 60)
      + text(78, y + 52, `revision ${task.revision} · attempts ${task.attempts} · ` +
        (task.until === null ? 'no sleep deadline' : `wake at ${task.until}`), 'small', 76)
      + text(78, y + 76, `Source invocation: ${task.invocation ?? 'no running claim'}`, 'small', 76);
  });
  svg += box(60, 518, 584, 111, 'quiet')
    + text(78, 546, 'HOST WAKEUP ADVICE', 'label', 65)
    + text(78, 572, `active ${frame.wake.active} · next deadline ${frame.wake.at ?? 'none'} · ` +
      `reconcile ${frame.wake.recovery.join(', ') || 'none'}`, 'body', 78)
    + text(78, 603, frame.wake.blocked.length ?
      `Blocked: ${frame.wake.blocked.map(item => `${item.task}/${item.reason}`).join(', ')}` :
      'No blocked definition or unowned running phase.', 'small', 75);
  frame.slots.forEach((slot, i) => {
    const y = 289 + i * 65, local = frame.local.find(item => item.id === slot.id);
    const observed = local ? local.done ? 'local ended' : 'local live' : 'no local Future';
    svg += box(724, y, 536, 55, slot.status === 'active' ? local?.done ? 'held' : 'live' : 'known')
      + text(740, y + 22, `${slot.id} → task ${slot.task} · ${slot.status} · ${observed}`, 'body', 69)
      + text(740, y + 44, `source r${slot.before.revision} → ` +
        (slot.checkpoint ? `r${slot.checkpoint.revision} / ${slot.checkpoint.status}` : 'no completion receipt') +
        ` · token ${slot.checkpoint?.invocation ?? 'none'}`, 'small', 72);
  });
  if (!frame.slots.length) svg += text(724, 326, 'No worker reservation has been admitted.', 'body', 65);
  svg += `<path class="arrow dash" d="M665 454H699"/>`
    + text(40, 688, 'THE TWO-STORE CRASH WINDOW / EACH ARROW IS A SEPARATE BOUNDARY', 'label', 145);
  const stages = [
    ['1 / Reserve', 'Freeze task revision and durable capacity.', 'Scheduler DB'],
    ['2 / Claim', 'Commit running + invocation token.', 'Task DB / atomic'],
    ['3 / Invoke', 'Run one handler on its own connection.', 'Local worker'],
    ['4 / Checkpoint', 'Commit Continue, sleep or Complete.', 'Task DB'],
    ['5 / Receipt', 'Record observed end; release capacity.', 'Scheduler DB'],
  ];
  stages.forEach(([title, body, store], i) => {
    const x = 40 + i * 254;
    svg += box(x, 709, 224, 138, i === 1 ? 'live' : 'paper')
      + text(x + 15, 739, title, 'heading', 24)
      + text(x + 15, 773, body, 'body', 26)
      + text(x + 15, 825, store, 'small', 26);
    if (i < 4) svg += `<path class="arrow" d="M${x + 225} 778H${x + 249}"/>`;
  });
  svg += box(40, 884, 357, 152, 'held')
    + text(60, 914, 'INDEPENDENT ALLOWANCE', 'label', 42)
    + text(60, 946, frame.budget ? `${frame.budget.spent} settled fixture tokens` :
      'No model allowance in this case.', 'heading', 38)
    + text(60, 976, frame.budget ? `${frame.budget.held} held · ${frame.budget.uncertain} uncertain` :
      'Phase effects are offline fixtures.', 'small', 39)
    + text(60, 1010, 'A free slot grants no replay authority.', 'small', 42)
    + box(427, 884, 853, 152, 'region')
    + text(447, 918, frame.title, 'heading', 90)
    + text(447, 953, frame.note, 'body', 104)
    + text(447, 1009, 'Inspect the saved token before recovering any running phase.', 'small', 102)
    + text(40, 1083, 'PUBLIC OFFLINE JOURNALS · INJECTED CLOCK · INVOCATION IDS ALIASED · ' +
      'NO PYTHON IN BROWSER / NO LIVE QUALITY, SPEED OR BILLING CLAIM', 'label', 160) + '</svg>';
  return svg;
}
