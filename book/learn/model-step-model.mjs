const xml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function words(value, limit = 38) {
  const lines = []; let line = '';
  for (const word of String(value).split(/\s+/)) {
    if (line && `${line} ${word}`.length > limit) { lines.push(line); line = word; }
    else line += (line ? ' ' : '') + word;
  }
  if (line) lines.push(line); return lines;
}
function text(x, y, value, cls = 'body', limit = 38) {
  return words(value, limit).map((line, i) =>
    `<text x="${x}" y="${y + i * 20}" class="${cls}">${xml(line)}</text>`).join('');
}
function box(x, y, w, h, tone = 'paper') {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="9" class="${tone}"/>`;
}
function panel(x, y, w, title, first, second, tone = 'paper') {
  return box(x, y, w, 164, tone) + text(x + 18, y + 30, title, 'heading', 48)
    + text(x + 18, y + 64, first, 'body', 41) + text(x + 18, y + 119, second, 'small', 44);
}
export function stepTone(step) {
  return step.state === 'known' ? 'known' : step.state === 'active' ? 'live' : 'held';
}
export function modelStepFigure(scenario, frame) {
  if (frame.steps.length > 2) throw new Error('This lesson displays at most two model origins.');
  const latest = frame.steps.at(-1), budget = frame.budget;
  const blocked = frame.steps.some(step => step.state === 'held');
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1240" height="1020" viewBox="0 0 1240 1020"
    role="img" aria-labelledby="model-step-title model-step-desc">
  <title id="model-step-title">${xml(scenario.title)}</title><desc id="model-step-desc">${xml(frame.note)}
  Read left to right: accepted input and complete history identify a logical step; its frozen request binds
  physical receipts. Recovery then passes through current authority, tool checkpoints and separate accounting.</desc>
  <defs><marker id="step-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
  <path d="M0 0L8 4L0 8Z" fill="var(--muted,#4a5261)"/></marker></defs>
  <style>text{font:14px "Lab Sans","Lab Sans Fallback",Arial,sans-serif;fill:var(--ink,#14171c)}.heading{font-size:16px;font-weight:600}
  .display{font-size:26px;font-weight:600}.label{font-size:11px;letter-spacing:1.2px;fill:var(--muted,#4a5261)}
  .small{font-size:13px;fill:var(--muted,#4a5261)}.mono{font:13px "Lab Mono",ui-monospace,monospace;fill:var(--muted,#4a5261)}
  rect{stroke:var(--line-strong,#c6ccd5);stroke-width:1}.paper{fill:var(--paper,#ffffff)}.known{fill:var(--ok-pale,#e3f3e9);stroke:var(--ok,#11703c)}
  .live{fill:var(--accent-pale,#e8eefb);stroke:var(--accent,#1a4fc4)}.held{fill:var(--warn-pale,#fbf0da);stroke:var(--warn,#8a5300)}.subtle{fill:var(--sunken,#f4f5f7)}
  .arrow{fill:none;stroke:var(--muted,#4a5261);stroke-width:1.5;marker-end:url(#step-arrow)}
  .rule{stroke:var(--line,#e3e6eb);stroke-width:1}.dash{stroke-dasharray:5 5}</style>
  <rect width="1240" height="1020" fill="var(--paper,#ffffff)" stroke="none"/>
  ${text(42, 35, 'DURABLE MODEL STEPS / RECONSTRUCT FROM COMMITTED EVIDENCE', 'label', 130)}
  ${text(42, 77, 'A result belongs to an input and a history point.', 'display', 100)}
  ${text(42, 110, `${frame.title} · Child state: ${frame.child_state}`, 'body', 140)}
  <path class="rule" d="M42 137H1198"/>
  ${text(42, 172, '1 / SAVED ORIGIN', 'label')}${text(378, 172, '2 / LOGICAL STEP', 'label')}
  ${text(650, 172, 'FROZEN REQUEST', 'label')}${text(920, 172, 'PHYSICAL RECEIPTS', 'label')}`;
  frame.steps.forEach((step, index) => {
    const y = 195 + index * 157, tone = stepTone(step);
    svg += box(42, y, 300, 130, 'subtle')
      + text(58, y + 27, `Input ${step.input} · ${step.purpose}`, 'heading')
      + text(58, y + 55, step.history.join(' → '), 'body', 35)
      + text(58, y + 111, `history ${step.point}`, 'mono')
      + box(378, y, 236, 130, tone)
      + text(394, y + 27, `${step.id} · ${step.state}`, 'heading')
      + text(394, y + 56, `revision ${step.revision} · occurrence ${step.ordinal}`, 'small', 29)
      + text(394, y + 108, step.retry_kind ? `retry: ${step.retry_kind}` :
        step.response ? `result: ${step.response}` : 'No logical result linked', 'small', 29)
      + box(650, y, 234, 130)
      + text(666, y + 27, step.request.model, 'heading', 24)
      + text(666, y + 57, `${step.target} · ${step.policy}`, 'small', 27)
      + text(666, y + 108, 'Complete body must match', 'small')
      + box(920, y, 278, 130, tone);
    step.attempts.forEach((attempt, a) => {
      const receipt = frame.responses.find(row => row.id === attempt.response);
      svg += text(936, y + 29 + a * 44, `${attempt.id} → ${attempt.response ?? 'unlinked'}`, 'heading')
        + text(936, y + 49 + a * 44, receipt ?
          `${receipt.state} · ${receipt.complete ? 'complete output' : 'output unknown'}` :
          `${attempt.state} · no receipt linked`, 'small', 33);
    });
    if (!step.attempts.length) svg += text(936, y + 56, 'No physical admission', 'body');
    for (const [from, to] of [[342, 378], [614, 650], [884, 920]])
      svg += `<path class="arrow" d="M${from} ${y + 63}H${to - 4}"/>`;
  });
  if (frame.steps.length === 1) svg += box(42, 352, 1156, 130, 'subtle')
    + text(60, 385, 'The next model point is not invented on reopen.', 'heading', 120)
    + text(60, 417, 'Current history, purpose and input identify it when the runtime actually requests a model.',
      'body', 130)
    + text(60, 454, blocked ? 'Unresolved prior model work blocks fresh dispatch in this input.' :
      'Known output, first dispatch and repeated unknown work have different admission rules.', 'small', 135);
  svg += box(42, 521, 1156, 82, blocked ? 'held' : 'known')
    + text(60, 550, 'RECOVERY DECISION', 'label')
    + text(60, 580, blocked ? 'Missing output: hold before fresh dispatch.' :
      latest?.state === 'active' ? 'Stop the owner, then reconcile its exact revision.' :
      latest?.state === 'retry' ? 'Retry permission remains bounded and subject to current policy.' :
      'A matching known result can bypass model dispatch; current runtime checks still apply.', 'heading', 125)
    + `<path class="arrow" d="M1055 482V507H225V521"/>
       <path class="arrow" d="M225 603V638"/>`;
  svg += panel(42, 647, 356, '3 / Current runtime',
    'Rebuild today’s request, guards and approval.',
    frame.error ? 'The inspector retains the observed refusal or failure.' :
      'A saved proposal grants no effect authority.',
    frame.error ? 'held' : 'paper');
  svg += panel(428, 647, 356, 'Tool checkpoint / saved history',
    `${frame.effects} observed fixture effect${frame.effects === 1 ? '' : 's'}. Reuse committed tool results.`,
    'Unsafe attempt, missing result: report Interrupted.');
  svg += panel(814, 647, 384, 'Independent allowance', budget ?
    `${budget.spent} settled · ${budget.held} held · ${budget.uncertain} uncertain` :
      'No allowance bound to this case.',
    'Model replay never settles the old reservation.', 'held');
  svg += `<path class="arrow" d="M398 727H424"/><path class="arrow dash" d="M784 727H810"/>`;
  svg += box(42, 851, 1156, 104, 'subtle')
    + text(60, 881, frame.note, 'heading', 119)
    + text(60, 930, `Observed model dispatches: ${frame.calls}. ` +
      `Saved origin: ${frame.history_point.join(' → ') || 'none'}.`,
      'small', 145)
    + text(42, 992, 'PUBLIC OFFLINE JOURNALS · AUTHORED REPLIES · IDENTITIES ALIASED · ' +
      'NO LIVE PERFORMANCE OR BILLING CLAIM',
      'label', 145) + '</svg>';
  return svg;
}
