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
const box = (x, y, width, height, cls = 'paper', radius = 12) =>
  `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="${radius}" class="${cls}"/>`;
const appearance = task => !task ? 'quiet' : task.status === 'running' ? 'live' :
  task.status === 'cancelled' || task.status === 'failed' ? 'warn' :
  task.status === 'waiting' || task.status === 'completing' ? 'held' : task.settled ? 'known' : 'paper';

export function dependencyFigure(scenario, frame) {
  const tasks = Object.fromEntries(frame.tasks.map(task => [task.id, task]));
  const parent = tasks.parent, left = tasks.left, right = tasks.right;
  const active = frame.slots.filter(slot => slot.status === 'active');
  if (!parent || frame.tasks.length > 3 || active.length > 1) throw new Error('Invalid one-worker dependency record');
  const reservation = active[0], local = frame.local.find(item => item.id === reservation?.id);
  const worker = reservation ? `${reservation.id} / ${reservation.task}` : 'Free for the next runnable phase';
  const waiting = parent.status === 'waiting';
  const selected = frame.wait?.selection;
  const count = frame.inputs.filter(input => input.status === 'completed').length;
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1320" height="1080" viewBox="0 0 1320 1080"
    role="img" aria-labelledby="dependency-title dependency-desc">
  <title id="dependency-title">${xml(scenario.title)}: ${xml(frame.title)}</title>
  <desc id="dependency-desc">${xml(frame.note)} Solid arrows show immutable ownership. Dashed arrows show
  committed wait dependencies. A parked parent owns its children without occupying the only worker.
  Cancellation needs invocation-end evidence before dependency settlement. This is a saved offline record.</desc>
  <defs>
    <marker id="owner-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0 0L8 4L0 8Z" fill="var(--warn,#8a5300)"/></marker>
    <marker id="wait-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
      <path d="M0 0L8 4L0 8Z" fill="var(--accent,#1a4fc4)"/></marker>
  </defs>
  <style>
    text{font:14px "Lab Sans","Lab Sans Fallback",Arial,sans-serif;fill:var(--ink,#14171c)}.display{font-size:30px;font-weight:600}
    .heading{font-size:18px;font-weight:600}.label{font-size:11px;letter-spacing:1.1px;fill:var(--muted,#4a5261)}
    .small{font-size:13px;fill:var(--muted,#4a5261)}.strong{font-weight:600}.status{font-size:13px;font-weight:600}
    rect{stroke:var(--line-strong,#c6ccd5);stroke-width:1}.paper{fill:var(--paper,#ffffff)}.region{fill:var(--sunken,#f4f5f7)}
    .quiet{fill:var(--sunken,#f4f5f7);stroke-dasharray:4 4}.known{fill:var(--ok-pale,#e3f3e9);stroke:var(--ok,#11703c)}
    .live{fill:var(--accent-pale,#e8eefb);stroke:var(--accent,#1a4fc4)}.held{fill:var(--warn-pale,#fbf0da);stroke:var(--warn,#8a5300)}
    .warn{fill:var(--danger-pale,#fbe9e7);stroke:var(--danger,#b3261e)}.owner{fill:none;stroke:var(--warn,#8a5300);stroke-width:2;marker-end:url(#owner-arrow)}
    .wait{fill:none;stroke:var(--accent,#1a4fc4);stroke-width:2;stroke-dasharray:6 5;marker-end:url(#wait-arrow)}
    .guide{fill:none;stroke:var(--line-strong,#c6ccd5);stroke-width:1.5}.flow{fill:none;stroke:var(--warn,#8a5300);stroke-width:1.5;
      marker-end:url(#owner-arrow)}
  </style>
  <rect width="1320" height="1080" fill="var(--paper,#ffffff)" stroke="none"/>
  ${text(36, 36, 'OWNED TASKS / DEPENDENCY WAITS / ONE PHYSICAL WORKER', 'label', 145)}
  ${text(36, 83, 'Keep the checkpoint. Give the worker back.', 'display', 100)}
  ${text(36, 116, 'Ownership survives a return. Waiting, cancellation and a finished worker ' +
    'each prove different things.',
    'body', 145)}
  ${box(36, 144, 786, 490, 'region')}
  ${text(60, 176, 'A / WHO OWNS THE WORK? WHAT IS THE PARENT WAITING FOR?', 'label', 90)}
  <path class="owner" d="M60 198H102"/>${text(114, 202, 'Immutable owner', 'small', 24)}
  <path class="wait" d="M325 198H367"/>${text(380, 202, 'Committed wait', 'small', 24)}
  ${text(596, 202, waiting ? frame.wait.policy : 'No active wait', 'small', 24)}
  ${box(267, 238, 324, 114, appearance(parent))}
  ${text(285, 268, `parent · ${parent.phase}`, 'heading', 30)}
  ${text(285, 297, `${parent.status} · revision ${parent.revision}`, 'strong', 39)}
  ${text(285, 327, parent.status === 'completing' ? `Decided ${parent.outcome_status}; owned work remains` :
    parent.status === 'waiting' ? 'Checkpoint saved; no parent worker' :
    parent.settled ? 'Outcome is settled' : `Started attempts at checkpoint: ${parent.attempts}`, 'small', 43)}`;
  for (const [task, x] of [[left, 100], [right, 470]]) {
    if (task) svg += `<path class="owner" d="M429 353V384Q429 397 ${x + 142} 397V432"/>`;
  }
  svg += text(389, 381, 'owns', 'small', 12);
  if (waiting) {
    svg += `<path class="wait" d="M267 290H76Q60 290 60 306V468H98"/>
      <path class="wait" d="M591 290H786Q802 290 802 306V468H756"/>`;
  }
  for (const [id, task, x] of [['left', left, 100], ['right', right, 470]]) {
    svg += box(x, 434, 284, 112, appearance(task))
      + text(x + 18, 466, `${id}${task ? ` · ${task.phase}` : ''}`, 'heading', 29)
      + text(x + 18, 496, task ? `${task.status} · revision ${task.revision}` : 'Not admitted yet', 'strong', 32)
      + text(x + 18, 526, task ? `Dependency settled: ${task.settled ? 'yes' : 'no'}` : 'No owner or accepted input',
        'small', 34);
    svg += text(x, 574, task ? `Claim: ${task.invocation ?? 'none'} · end: ${task.end ?? 'not recorded'}` :
      'No invocation exists.', 'small', 37);
    svg += text(x, 601, task?.cancel_requested ? 'Cancellation intent is durable.' :
      task?.status === 'completing' ? 'A decided outcome is held.' :
        'Observe the actual journal boundary.', 'small', 38);
  }
  svg += box(846, 144, 438, 490)
    + text(870, 176, 'B / WHAT OCCUPIES THE ONLY WORKER?', 'label', 54)
    + box(870, 198, 390, 70, reservation ? 'live' : 'known')
    + text(888, 227, `${active.length} / 1 reserved`, 'heading', 35)
    + text(888, 253, worker, 'small', 47)
    + text(870, 297, reservation ? local && !local.done ? 'Actual local invocation: live' :
      'Cold or ended owner: reconciliation required' : 'No parent stack or sleeping thread is held.', 'small', 52)
    + text(870, 333, 'EXACT ACCEPTED CHILD INPUTS', 'label', 53);
  if (!frame.inputs.length) {
    svg += text(870, 366, scenario.key === 'fail-fast' ? 'Phase-only failure fixture; no model is called.' :
      'No child input has been admitted yet.', 'small', 51);
  } else {
    frame.inputs.forEach((input, i) => {
      svg += box(870, 351 + i * 46, 390, 36, input.status === 'completed' ? 'known' : 'paper')
        + text(884, 374 + i * 46, `${input.task} / input ${input.input} / ${input.status}`, 'small', 48);
    });
  }
  svg += `<path class="guide" d="M870 457H1260"/>`
    + text(870, 488, `${frame.requests} physical model requests`, 'heading', 37)
    + text(870, 517, `${frame.budget.spent} settled fixture tokens · ${frame.budget.held} held · ` +
      `${frame.budget.uncertain} uncertain`, 'small', 51)
    + text(870, 557, 'HOST WAKE ADVICE / PASSIVE', 'label', 53)
    + text(870, 583, `active ${frame.wake.active} · recovery ${frame.wake.recovery.join(', ') || 'none'}`, 'small', 50)
    + text(870, 610, `next sleep deadline: ${frame.wake.at ?? 'none'}`, 'small', 50)
    + text(36, 677, 'THREE DURABLE BOUNDARIES / ORDERING, WITHOUT MEASURED DURATIONS', 'label', 150);
  const stages = [
    ['01 / Commit and return', frame.wait ? `Wait at revision ${frame.wait.revision}` :
      parent.status === 'completing' ? 'The parent outcome is decided' : 'No dependency wait is stored',
    'Save owner edges and the next checkpoint. End the invocation to release capacity.', frame.wait ? 'held' : 'paper'],
    ['02 / Preserve child output', `${count} accepted model inputs completed`,
    'Child, model and token journals keep their own receipts. A phase retry is not a paid retry.',
    count ? 'known' : 'paper'],
    ['03 / Select and resume', selected ? selected.map(row => `${row.id}: ${row.status}`).join(' / ') :
      scenario.key === 'held' ? parent.status === 'completed' ? 'The original held result finalized' :
        'Wait for owned work to settle' : 'No dependency selection yet',
    scenario.key === 'held' ? 'Keep the decided outcome until owned work settles. ' +
      'Finalize directly; no parent handler runs.' :
      'Commit the exact ordered selection and ready phase together. The host then invokes the next phase.',
    selected || parent.settled ? 'known' : 'paper'],
  ];
  stages.forEach(([title, state, body, cls], i) => {
    const x = 36 + i * 426;
    svg += box(x, 698, 396, 180, cls)
      + text(x + 20, 731, title, 'heading', 36)
      + text(x + 20, 766, state, 'strong', 43)
      + text(x + 20, 813, body, 'small', 47);
    if (i < 2) svg += `<path class="flow" d="M${x + 398} 790H${x + 421}"/>`;
  });
  svg += box(36, 906, 1248, 115, 'region')
    + text(58, 938, frame.title, 'heading', 122)
    + text(58, 970, frame.note, 'body', 160)
    + text(36, 1055, 'SAVED PUBLIC-RUNTIME EVIDENCE · ALIASED IDENTITIES · AUTHORED REPLIES AND TOKEN COUNTS · ' +
      'NO LIVE LATENCY OR MODEL-QUALITY CLAIM', 'label', 175) + '</svg>';
  return svg;
}

export function explainTask(frame, identity) {
  const task = frame.tasks.find(task => task.id === identity);
  if (!task) return `${identity} is not admitted at this boundary. No owner edge or invocation exists.`;
  if (task.status === 'waiting') return 'The parent stored its next checkpoint and wait set. It owns the children ' +
    'without holding a worker. The host must record a settled dependency selection before the next phase runs.';
  if (task.status === 'completing') return `The ${task.outcome_status} outcome is already decided. ` +
    'Owned work must settle before publication. Reinstalling or running the parent handler is unnecessary.';
  if (task.status === 'cancelled') return task.settled ? 'Cancellation is durable and the invocation has joined. ' +
    'This cancelled outcome can now be selected; a saved model answer does not replace it.' :
    'Cancellation fenced the checkpoint. The invocation still lacks checked end evidence, ' +
    'so the parent cannot collect it.';
  if (task.status === 'running') return 'This phase claimed a revision and invocation token. ' +
    'A saved child model answer ' +
    'is separate from its phase checkpoint; a cold phase requires explicit stopped-owner reconciliation.';
  return task.settled ? 'This terminal outcome is settled. A dependency selection may consume it ' +
    'without another handler ' +
    'or model call.' : 'The phase may run only after the host reserves capacity and rechecks its exact checkpoint. ' +
    'Readiness and a free worker grant no paid model retry.';
}
