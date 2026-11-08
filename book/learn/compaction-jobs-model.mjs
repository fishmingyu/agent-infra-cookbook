const xml = value => String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;')
  .replaceAll('>', '&gt;').replaceAll('"', '&quot;');
function text(x, y, value, cls = 'body', limit = 44) {
  const lines = []; let line = '';
  for (const word of String(value).split(/\s+/)) {
    if (line && `${line} ${word}`.length > limit) { lines.push(line); line = word; }
    else line += (line ? ' ' : '') + word;
  }
  if (line) lines.push(line);
  return lines.map((line, i) => `<text x="${x}" y="${y + 22 * i}" class="${cls}">${xml(line)}</text>`).join('');
}
const box = (x, y, w, h, cls = 'paper') =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="12" class="${cls}"/>`;
export function compactionFigure(scenario, frame) {
  const source = frame.source, job = frame.job;
  const withPrefix = Boolean(frame.frozen.requests.prefix);
  if (frame.children.length > 2) throw new Error('The summary lesson supports at most two owned stage children.');
  let svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="1100" viewBox="0 0 1440 1100"
    role="img" aria-labelledby="compaction-title compaction-desc">
  <title id="compaction-title">${xml(scenario.title)}</title><desc id="compaction-desc">${xml(frame.note)}
  A worker owns a frozen child input and model output. The source stays on its coordinating thread.
  Its marker and publication receipt commit together; final task completion is a separate transaction.</desc>
  <defs><marker id="summary-arrow" markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
  <path d="M0 0L8 4L0 8" fill="none" stroke="var(--muted,#4a5261)" stroke-width="1.5"/></marker></defs>
  <style>text{font:16px "Lab Sans","Lab Sans Fallback",Arial,sans-serif;fill:var(--ink,#14171c)}.display{font-size:30px;font-weight:700}
  .heading{font-size:19px;font-weight:700}.label{font-size:12px;letter-spacing:1px;fill:var(--muted,#4a5261)}
  .small{font-size:14px;fill:var(--muted,#4a5261)}.paper{fill:var(--paper,#ffffff);stroke:var(--line-strong,#c6ccd5)}.region{fill:var(--sunken,#f4f5f7);stroke:var(--line-strong,#c6ccd5)}
  .live{fill:var(--accent-pale,#e8eefb);stroke:var(--accent,#1a4fc4)}.known{fill:var(--ok-pale,#e3f3e9);stroke:var(--ok,#11703c)}
  .held{fill:var(--warn-pale,#fbf0da);stroke:var(--warn,#8a5300)}.model{fill:var(--sunken,#f4f5f7);stroke:var(--actor-session,#6a48bd)}
  rect{stroke-width:1.3}.arrow{fill:none;stroke:var(--muted,#4a5261);stroke-width:1.6;marker-end:url(#summary-arrow)}</style>
  <rect width="1440" height="1100" fill="var(--paper,#ffffff)" stroke="none"/>
  ${text(40, 38, 'DURABLE SUMMARIES / SOURCE, JOB AND MODEL HAVE DIFFERENT OWNERS', 'label', 145)}
  ${text(40, 84, 'Follow the source. Keep the result’s owner.', 'display', 100)}
  ${box(40, 112, 1360, 87, 'region')}
  ${text(60, 144, frame.title, 'heading', 120)}
  ${text(60, 177, `${frame.calls.length} physical model calls · ${frame.scheduler.active_slots} reserved slots · ` +
    `${frame.scheduler.local_live} live local workers`, 'small', 140)}

  ${box(40, 230, 420, 275, 'live')}
  ${text(60, 259, 'A / FOREGROUND SOURCE', 'label', 50)}
  ${text(60, 293, source.same_identity ? 'Same source identity' : 'Different source identity', 'heading', 42)}
  ${text(60, 326, `${frame.frozen.messages} frozen entries → ${source.messages} stored entries`, 'body', 44)}
  ${text(60, 357, source.extends_snapshot ? 'Frozen history is still a prefix.' : 'The frozen source prefix changed.',
    'body', 44)}
  ${text(60, 394, `Compaction markers: ${source.markers.length}`, 'body', 43)}
  ${text(60, 426, `Source receipt: ${source.publication ?? 'none'}`, 'body', 43)}
  ${text(60, 471, 'Only the source coordinator can publish.', 'small', 47)}

  ${box(510, 230, 420, 275)}
  ${text(530, 259, 'B / DURABLE SUMMARY JOB', 'label', 48)}
  ${text(530, 293, `${job.phase} / ${job.status}`, 'heading', 40)}
  ${text(530, 326, `Revision ${job.revision} · started attempts ${job.attempts}`, 'body', 43)}
  ${text(530, 357, `Frozen phase cap: ${frame.frozen.attempt_limit}`, 'body', 43)}
  ${text(530, 394, `Known summary artifact: ${job.artifact ? 'yes' : 'no'}`, 'body', 43)}
  ${text(530, 426, `Final task result: ${job.result ?? 'none'}`, 'body', 43)}
  ${text(530, 471, withPrefix ? 'Both requests were frozen before work.' :
    'The transcript was frozen before work.', 'small', 49)}

  ${box(980, 230, 420, 275, 'model')}
  ${text(1000, 259, 'C / CHILD + MODEL EVIDENCE', 'label', 48)}`;
  frame.children.forEach((child, i) => {
    const y = 277 + i * 79;
    const state = child.steps.map(step => step.state).join(', ') || 'no model step';
    svg += box(1000, y, 380, 69, child.steps.some(step => step.known_response) ? 'known' : 'paper')
      + text(1015, y + 26, `${child.stage} / ${child.status}`, 'heading', 37)
      + text(1015, y + 51, `Model: ${state} · child attempts ${child.input_attempts}`, 'small', 45);
  });
  if (!frame.children.length) svg += text(1000, 312, 'No current child record.', 'body', 43);
  svg += text(1000, 472, `Complete raw responses: ${frame.responses.filter(item => item.complete).length}`,
    'small', 46);
  svg += text(40, 548, 'ONE FROZEN JOB / INDEPENDENT SUMMARY STAGES', 'label', 145);
  const childAt = stage => frame.children.find(child => child.stage === stage);
  const phases = [
    ['Freeze', withPrefix ? 'Source and both requests saved.' : 'Source and transcript saved.', true],
    ['Prefix', frame.frozen.requests.prefix ? `Prepared; child ${childAt('prefix')?.status ?? 'not admitted'}.` :
      'No prefix prepared for this job.', Boolean(childAt('prefix'))],
    ['Transcript', `Prepared; child ${childAt('transcript')?.status ?? 'not admitted'}.`,
      Boolean(childAt('transcript'))],
    ['Known artifact', job.artifact ? 'Useful owned summary is saved.' : 'No useful summary artifact saved.',
      job.artifact],
    ['Publish', source.publication ? `Source receipt: ${source.publication}.` : 'No source receipt committed.',
      source.publication !== null],
  ];
  phases.forEach(([label, body, present], i) => {
    const x = 40 + i * 278;
    svg += box(x, 570, 248, 124, present ? i === 4 ? 'known' : 'live' : 'paper')
      + text(x + 16, 602, `${i + 1} / ${label}`, 'heading', 25)
      + text(x + 16, 637, body, 'body', 27);
    if (i < 4) svg += `<path class="arrow" d="M${x + 250} 629H${x + 272}"/>`;
  });
  svg += text(40, 733, 'TWO PUBLICATION COMMITS / THE GAP IS RECOVERABLE', 'label', 145)
    + box(40, 753, 555, 104, source.publication ? 'known' : 'paper')
    + text(60, 786, source.publication === 'stale' || source.publication === 'superseded' ?
      'Source commit: discarded receipt' : 'Source commit: marker + receipt', 'heading', 54)
    + text(60, 819, `Disposition: ${source.publication ?? 'not committed'} · actual markers: ${source.markers.length}`,
      'body', 57)
    + box(630, 753, 170, 104, 'held')
    + text(646, 781, 'CRASH GAP', 'label', 15)
    + text(646, 811, 'Separate', 'body', 16) + text(646, 835, 'transactions', 'body', 16)
    + box(835, 753, 565, 104, job.status === 'completed' ? 'known' : 'paper')
    + text(855, 786, 'Task commit: completion', 'heading', 54)
    + text(855, 819, `Current state: ${job.status} · result: ${job.result ?? 'none'}`, 'body', 58)
    + '<path class="arrow" d="M597 806H623"/><path class="arrow" d="M802 806H828"/>'
    + box(40, 887, 420, 142, 'held')
    + text(60, 917, 'INDEPENDENT SHARED ACCOUNTING', 'label', 49)
    + text(60, 950, frame.budget ? `${frame.budget.spent} settled fixture tokens` : 'No shared ledger in this case.',
      'heading', 40)
    + text(60, 982, frame.budget ? `${frame.budget.held} held · ${frame.budget.uncertain} uncertain` :
      'Missing usage remains unknown.', 'body', 44)
    + box(510, 887, 890, 142, 'region')
    + text(530, 917, 'WHY THIS BOUNDARY MATTERS', 'label', 100)
    + text(530, 949, frame.note, 'body', 103)
    + text(40, 1070, 'ACTUAL OFFLINE JOURNALS · AUTHORED REPLIES AND TOKEN COUNTS · ' +
      'CONTROLS SELECT RECORDS · NO LIVE SPEED, CACHE OR QUALITY CLAIM', 'label', 160) + '</svg>';
  return svg;
}
