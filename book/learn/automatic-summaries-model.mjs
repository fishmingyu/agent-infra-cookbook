const xml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function text(x, y, value, cls = 'body', limit = 42) {
  const lines = []; let line = '';
  for (const word of String(value).split(/\s+/)) {
    if (line && `${line} ${word}`.length > limit) { lines.push(line); line = word; }
    else line += (line ? ' ' : '') + word;
  }
  if (line) lines.push(line);
  return lines.map((line, i) => `<text x="${x}" y="${y + 23 * i}" class="${cls}">${xml(line)}</text>`).join('');
}
const box = (x, y, w, h, cls = 'paper') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" class="${cls}"/>`;
export function automaticFigure(scenario, frame) {
  const c = frame.control, j = frame.job, s = frame.source;
  const names = ['read A', 'read B', 'read C', 'finish', 'answer'];
  const marker = s.markers.at(-1);
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="1180" viewBox="0 0 1440 1180"
    role="img" aria-labelledby="automatic-title automatic-desc">
  <title id="automatic-title">${xml(scenario.title)}</title><desc id="automatic-desc">${xml(frame.note)}
  The foreground retains five generation turns. A separate summary child overlaps generation four.
  Source publication, task completion, collection acknowledgement and foreground decisions are separate records.
  The figure shows ordering and ownership, without measured durations.</desc>
  <defs><marker id="auto-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
  <path d="M0 0L8 4L0 8" fill="none" stroke="var(--muted,#4a5261)" stroke-width="1.5"/></marker>
  <pattern id="auto-held" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
  <rect width="8" height="8" fill="var(--warn-pale,#fbf0da)"/><path d="M0 0V8" stroke="var(--series-2,#e3b26b)" stroke-width="2"/>
  </pattern></defs>
  <style>text{font:16px "Lab Sans","Lab Sans Fallback",Arial,sans-serif;fill:var(--ink,#14171c)}.display{font-size:31px;font-weight:700}
  .heading{font-size:19px;font-weight:700}.label{font-size:12px;letter-spacing:1px;fill:var(--muted,#4a5261)}
  .small{font-size:14px;fill:var(--muted,#4a5261)}.paper{fill:var(--paper,#ffffff);stroke:var(--line-strong,#c6ccd5)}.region{fill:var(--sunken,#f4f5f7);stroke:var(--line-strong,#c6ccd5)}
  .live{fill:var(--accent-pale,#e8eefb);stroke:var(--accent,#1a4fc4)}.known{fill:var(--ok-pale,#e3f3e9);stroke:var(--ok,#11703c)}.held{fill:var(--warn-pale,#fbf0da);stroke:var(--warn,#8a5300)}
  .frozen{fill:var(--sunken,#f4f5f7);stroke:var(--line-strong,#c6ccd5);stroke-dasharray:5 4}.worker{fill:var(--sunken,#f4f5f7);stroke:var(--actor-session,#6a48bd)}
  .pending{fill:url(#auto-held);stroke:var(--warn,#8a5300)}rect{stroke-width:1.3}
  .arrow{fill:none;stroke:var(--muted,#4a5261);stroke-width:1.6;marker-end:url(#auto-arrow)}
  .gate{stroke:var(--danger,#b3261e);stroke-width:1.7;stroke-dasharray:5 5}</style>
  <rect width="1440" height="1180" fill="var(--paper,#ffffff)" stroke="none"/>
  ${text(40, 38, 'AUTOMATIC DURABLE SUMMARIES / THRESHOLDS, OWNERS AND CHECKPOINTS', 'label', 150)}
  ${text(40, 83, 'Let the work overlap. Keep the decision durable.', 'display', 100)}
  ${box(40, 110, 1360, 140, 'region')}
  ${text(60, 143, frame.title, 'heading', 122)}
  ${text(60, 179, 'START / 80% = 40k', 'label', 29)}
  ${text(60, 209, 'Admit one frozen job.', 'body', 30)}
  ${text(410, 179, 'WAIT / 90% = 45k', 'label', 29)}
  ${text(410, 209, 'Wait for pending work.', 'body', 31)}
  <rect x="800" y="176" width="480" height="16" rx="8" fill="var(--sunken,#f4f5f7)" stroke="none"/>
  <path d="M1184 176H1232V192H1184Z" fill="var(--series-1,#8db4e8)"/>
  <path d="M1232 176H1280V192H1232Z" fill="var(--series-2,#e3b26b)"/>
  <path d="M1184 169V200M1232 169V200" stroke="var(--muted,#4a5261)" stroke-width="1.5"/>
  ${text(800, 222, 'Configured policy · 50k context window', 'small', 56)}
  ${text(40, 282, 'REQUEST ORDER / EACH GENERATION PUBLISHES ITS WHOLE BATCH', 'label', 145)}
  ${text(60, 328, 'FOREGROUND', 'label', 23)}
  ${text(60, 359, 'One owned input.', 'body', 23)}
  ${text(60, 389, 'Five turns total.', 'small', 23)}`;
  names.forEach((name, i) => {
    const x = 280 + 218 * i, actual = frame.model_steps.foreground[i];
    const state = actual ?? (c.phase === 'ready' && c.logical_turn === i + 1 ? 'prepared' : 'not admitted');
    const style = state === 'known' ? 'known' : state === 'held' || state === 'retry' ? 'held' :
      state === 'active' ? 'live' : 'paper';
    svg += box(x, 304, 198, 108, style)
      + text(x + 14, 333, `G${i + 1} / ${name}`, 'heading', 22)
      + text(x + 14, 363, state, 'body', 22)
      + text(x + 14, 390, i < frame.calls.foreground ? 'Physical call sent' : 'No physical dispatch', 'small', 23);
    if (i < 4) svg += `<path class="arrow" d="M${x + 200} 356H${x + 213}"/>`;
  });
  const gate = scenario.key === 'prepared' ? 924 : 1142;
  svg += `<path class="gate" d="M${gate} 290V550"/>`
    + text(60, 468, 'BACKGROUND', 'label', 23)
    + text(60, 499, 'Separate child.', 'body', 23)
    + box(280, 446, 634, 96, 'frozen')
    + text(298, 476, 'FROZEN INPUT AFTER G3', 'label', 65)
    + text(298, 508, `${frame.frozen.entries} complete entries + prepared prefix · independent model ownership`,
      'body', 73)
    + '<path class="arrow" d="M815 414V439"/>'
    + '<path class="arrow" d="M916 494H928"/>'
    + box(934, 446, 198, 96, frame.model_steps.summary.includes('held') ? 'pending' :
      j.status === 'completed' || j.artifact ? 'known' : 'worker')
    + text(948, 476, 'Summary child', 'heading', 22)
    + text(948, 508, frame.model_steps.summary.join(', ') || 'Not dispatched', 'body', 21)
    + box(1152, 446, 198, 96, j.pending_collection ? 'paper' : 'known')
    + text(1166, 476, 'Coordinator', 'heading', 20)
    + text(1166, 508, j.pending_collection ? 'Result still pending' : 'Outcome collected', 'small', 23)
    + text(280, 578, 'Ordering only · no duration scale · the worker never owns the live Source Session', 'small', 130)
    + text(40, 627, 'USEFUL PUBLICATION PATH / FIVE RECORDS WITH INDEPENDENT OWNERS', 'label', 150);
  const boundaries = [
    ['1 / Foreground reports', c.handle_saved ? `Handle: saved\nConsumed: ${c.reports_consumed ? 'yes' : 'no'}` :
      'Handle: cleared with\nforeground decision', c.reports_consumed || !c.handle_saved ? 'live' : 'paper'],
    ['2 / Source transaction', `Marker: ${marker ? 'present' : 'absent'}\nReceipt: ${s.receipt ?? 'none'}`,
      s.receipt ? 'known' : 'paper'],
    ['3 / Task checkpoint', `State: ${j.status}\nResult: ${j.result ?? 'none'}`,
      j.status === 'completed' ? 'known' : 'paper'],
    ['4 / Collection record', `Pending: ${j.pending_collection ? 'yes' : 'no'}\nSummary calls: ${frame.calls.summary}`,
      j.pending_collection ? 'paper' : 'known'],
    ['5 / Foreground decision', c.gave_up.length ? 'gave_up: window 50k\nDo not buy it again.' :
      `Turn: ${c.logical_turn} of 5\nSource current: ${c.matches_source ? 'yes' : 'no'}`,
      c.gave_up.length || c.matches_source ? 'known' : 'held'],
  ];
  boundaries.forEach(([label, body, style], i) => {
    const x = 40 + i * 276;
    svg += box(x, 650, 256, 167, style)
      + text(x + 16, 681, label, 'heading', 23);
    body.split('\n').forEach((line, n) => { svg += text(x + 16, 737 + 30 * n, line, 'body', 27); });
    if (i < 4) svg += `<path class="arrow" d="M${x + 258} 728H${x + 271}"/>`;
  });
  svg += text(40, 850, 'An unhelpful result skips Source publication; gave_up commits with descriptor clearing.',
      'small', 160)
    + box(40, 880, 650, 178, 'region')
    + text(60, 911, 'READ THE ACTUAL CHECKPOINT', 'label', 75)
    + text(60, 945, `${c.history_entries} checkpoint entries / ${s.entries} Source entries · phase ${c.phase}`,
      'body', 70)
    + text(60, 976, `Same input owner: ${c.owner_matches_job ? 'yes' : 'no'} · ` +
      `later entries retained: ${marker?.added ?? 0}`, 'body', 71)
    + text(60, 1013, frame.note, 'small', 78)
    + box(720, 880, 680, 178, 'region')
    + text(740, 911, 'PHYSICAL SPEND / CURRENT RUN COLLECTION', 'label', 79)
    + text(740, 945, `${frame.budget.spent} settled fixture tokens · ${frame.budget.held} held`, 'heading', 63)
    + text(740, 976, `${frame.budget.uncertain} uncertain · foreground calls ${frame.calls.foreground}` +
      ` · summary calls ${frame.calls.summary}`, 'body', 74)
    + text(740, 1013, frame.outcome ?
      `Current activation: ${frame.outcome.status} · summary reports consumed: ${frame.outcome.current_summary_reports}` :
      'No current activation outcome is committed at this boundary.', 'small', 80)
    + text(40, 1110, 'ACTUAL OFFLINE AGENT + PUBLIC JOURNALS · IDS CHECKED THEN ALIASED · AUTHORED REPLIES AND USAGE',
      'label', 160)
    + text(40, 1141, 'Controls select recorded boundaries. No live cache, latency or model-quality result is claimed.',
      'small', 155) + '</svg>';
  return svg;
}
