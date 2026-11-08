const xml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function text(x, y, value, cls = 'body', limit = 42) {
  const lines = []; let line = '';
  for (const word of String(value).split(/\s+/)) {
    if (line && `${line} ${word}`.length > limit) { lines.push(line); line = word; }
    else line += (line ? ' ' : '') + word;
  }
  if (line) lines.push(line);
  return lines.map((part, i) => `<text x="${x}" y="${y + i * 20}" class="${cls}">${xml(part)}</text>`).join('');
}
function box(x, y, width, height, cls = 'paper') {
  return `<rect x="${x}" y="${y}" width="${width}" height="${height}" rx="10" class="${cls}"/>`;
}
const role = {user: 'U', assistant: 'A', tool: 'T', notice: 'N', compaction: 'C'};
export function controlFigure(scenario, frame) {
  if (frame.steps.length > 6 || frame.responses.length > 6) throw new Error('Control lesson exceeds six model rows.');
  const control = frame.control, summary = control?.summary;
  const history = control?.history ?? [];
  if (history.length > 12) throw new Error('Control lesson exceeds twelve history entries.');
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="1100" viewBox="0 0 1280 1100"
    role="img" aria-labelledby="control-title control-desc">
  <title id="control-title">${xml(scenario.title)}</title>
  <desc id="control-desc">${xml(frame.note)} The atomic model and control store is separate from physical
  response capture, whole conversation batches and token accounting. Colored summary stages retain their exact occurrence.</desc>
  <defs><marker id="control-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
  <path d="M0 0L8 4L0 8Z" fill="var(--muted,#4a5261)"/></marker></defs>
  <style>text{font:14px "Lab Sans","Lab Sans Fallback",Arial,sans-serif;fill:var(--ink,#14171c)}.display{font-size:28px;font-weight:600}
  .heading{font-size:16px;font-weight:600}.label{font-size:11px;letter-spacing:1px;fill:var(--muted,#4a5261)}
  .small{font-size:13px;fill:var(--muted,#4a5261)}.mono{font:12px "Lab Mono",ui-monospace,monospace;fill:var(--muted,#4a5261)}
  rect{stroke:var(--line-strong,#c6ccd5);stroke-width:1}.paper{fill:var(--paper,#ffffff)}.region{fill:var(--sunken,#f4f5f7)}
  .known{fill:var(--ok-pale,#e3f3e9);stroke:var(--ok,#11703c)}.live{fill:var(--accent-pale,#e8eefb);stroke:var(--accent,#1a4fc4)}
  .held{fill:var(--warn-pale,#fbf0da);stroke:var(--warn,#8a5300)}.quiet{fill:var(--sunken,#f4f5f7)}.line{stroke:var(--line,#e3e6eb);stroke-width:1}
  .arrow{fill:none;stroke:var(--muted,#4a5261);stroke-width:1.5;marker-end:url(#control-arrow)}
  .dash{stroke-dasharray:5 5}</style>
  <rect width="1280" height="1100" fill="var(--paper,#ffffff)" stroke="none"/>
  ${text(40, 34, 'FOREGROUND RECOVERY / FOLLOW THE COMMITTED BOUNDARY', 'label', 130)}
  ${text(40, 78, 'Restore the decision, then continue the work.', 'display', 100)}
  ${box(40, 112, 1200, 70, frame.error ? 'held' : 'region')}
  ${text(58, 138, control ? `CONTROL #${control.sequence} / ${control.phase.toUpperCase()}` :
    'NO CAPTURED CONTROL / MODE WAS NOT ADMITTED', 'label', 100)}
  ${text(58, 165, control ? `Logical turn ${control.logical_turn} · ${control.turn_open ? 'still open' : 'published'} · ` +
    `overflow ${control.overflow_used ? 'used' : 'unused'} · child ${frame.child_state}` :
    `Child ${frame.child_state} · old decisions cannot be inferred`, 'heading', 100)}
  ${text(905, 139, `${frame.calls.length} PHYSICAL DISPATCHES`, 'label', 36)}
  ${text(905, 165, `${frame.reads.length} actual fixture page reads`, 'body', 36)}

  ${box(40, 216, 760, 456, 'region')}
  ${text(60, 246, 'A / MODEL + CONTROL STORE', 'label', 60)}
  ${text(60, 274, 'One transaction admits the model point and its control snapshot.', 'body', 80)}
  ${box(60, 294, 318, 356)}
  ${text(78, 323, 'Runtime cursor', 'heading')}
  ${text(78, 352, `Reported model: ${control?.answered_model ?? 'none'}`, 'small', 35)}
  ${text(78, 375, `Last tokens: ${control?.reported?.total_tokens ?? 'unknown'}`, 'small', 35)}
  ${text(78, 398, `Unhelpful windows: ${control?.gave_up.join(', ') || 'none'}`, 'small', 35)}
  ${text(78, 430, summary ? `Summary source: ${summary.source}` : 'No pending summary', 'heading', 32)}`;
  const stage = summary?.stage;
  svg += box(78, 449, 117, 44, stage === 'prefix' ? 'live' : 'quiet')
    + text(91, 477, '1 / prefix', 'body', 15)
    + box(222, 449, 138, 44, stage === 'transcript' ? 'live' : 'quiet')
    + text(235, 477, '2 / transcript', 'body', 16)
    + `<path class="arrow" d="M196 471H217"/>`
    + text(78, 525, summary ? `Frozen source: ${summary.history.length} entries` :
      control?.last_prefix ? 'Eligible prefix is retained' : 'No frozen prefix available', 'small', 35)
    + text(78, 553, summary ? `Saved prefix usage: ${summary.past_usage.reduce((n, u) => n + (u?.total_tokens ?? 0), 0)}` :
      'A new process keeps the old turn cap.', 'small', 35)
    + text(78, 600, 'Current request and provider window', 'small', 35)
    + text(78, 623, 'are revalidated before continuation.', 'small', 35)
    + box(398, 294, 382, 356)
    + text(416, 323, 'Logical model points', 'heading', 40)
    + text(416, 348, 'purpose / occurrence per point / result', 'small', 45);
  frame.steps.forEach((step, i) => {
    const y = 364 + i * 44;
    svg += box(414, y, 350, 35, step.state === 'known' ? 'known' : step.state === 'active' ? 'live' : 'held')
      + text(425, y + 23,
        `${step.id} ${step.purpose === 'summary' ? 'SUM' : 'GEN'} #${step.ordinal} ${step.state} → ` +
          `${step.response ?? '—'} · ${step.point.slice(0, 6)}`,
        'body', 44);
  });
  if (!frame.steps.length) svg += text(416, 399, 'No captured model-step identity.', 'body', 41);
  svg += box(864, 216, 376, 456, 'live')
    + text(884, 246, 'B / RESPONSE STORE', 'label', 42)
    + text(884, 274, 'A separate durable capture boundary.', 'body', 42)
    + text(884, 314, 'The physical body can outlive its link.', 'small', 43)
    + `<path class="arrow dash" d="M801 429H859"/>`
    + text(813, 407, 'I/O', 'label', 10);
  frame.responses.forEach((receipt, i) => {
    const y = 338 + i * 49;
    svg += box(883, y, 338, 39, receipt.complete ? 'known' : 'paper')
      + text(897, y + 25, `${receipt.id} · ${receipt.state} · ${receipt.complete ? 'complete' : 'output unknown'}`,
        'body', 42);
  });
  if (!frame.responses.length) svg += text(884, 370, 'No retained physical receipt.', 'body', 40);
  svg += `<path class="arrow dash" d="M420 673V704"/>`
    + box(40, 714, 760, 180)
    + text(60, 743, 'C / WHOLE HISTORY BATCHES', 'label', 68)
    + text(60, 770, control ? 'Latest checkpoint history; all source text remains in Python storage.' :
      'No controlled history snapshot was captured.', 'small', 88);
  history.forEach((entry, i) => {
    const x = 60 + i * 59;
    svg += box(x, 790, 49, 40, entry.role === 'compaction' ? 'known' : entry.role === 'notice' ? 'held' : 'quiet')
      + text(x + 18, 816, role[entry.role] ?? '?', 'heading', 2);
  });
  svg += text(60, 867, 'U user · A assistant · T tool · N notice · C compaction marker', 'small', 90)
    + box(864, 714, 376, 180, 'held')
    + text(884, 743, 'D / INDEPENDENT ACCOUNTING', 'label', 45)
    + text(884, 776, frame.budget ? `${frame.budget.spent} settled fixture tokens` : 'No allowance bound.', 'heading', 37)
    + text(884, 806, frame.budget ? `${frame.budget.held} held · ${frame.budget.uncertain} uncertain` : '', 'small', 40)
    + text(884, 848, 'Restoring state creates no new spend.', 'small', 40)
    + text(884, 872, 'Run metrics describe this invocation.', 'small', 40)
    + box(40, 934, 1200, 106, 'region')
    + text(60, 965, frame.title, 'heading', 120)
    + text(60, 994, frame.note, 'body', 143)
    + text(40, 1076, 'PUBLIC OFFLINE RECORDS · TEXT EXCERPTED / IDS ALIASED · NO PYTHON IN THE BROWSER · ' +
      'NO LIVE QUALITY, SPEED OR BILLING CLAIM', 'label', 155) + '</svg>';
  return svg;
}
