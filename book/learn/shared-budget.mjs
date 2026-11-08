export const budgetStages = ['Start', 'Reserve A', 'Competing admission', 'Observe A', 'Retry B', 'Observe B'];

export function budgetState({stage = 0, outcome = 'known', resolved = false} = {}) {
  stage = Math.max(0, Math.min(5, Math.floor(Number(stage) || 0)));
  if (!['known', 'unknown', 'cancel', 'overrun'].includes(outcome)) throw new Error('Unknown outcome');
  const rows = [];
  if (stage >= 1) rows.push({id: 'A', state: 'reserved', revision: 0, reserved: 500, reported: null});
  const a = rows[0];
  if (stage >= 2) Object.assign(a, outcome === 'cancel'
    ? {state: 'released', revision: 1, reported: 0} : {state: 'active', revision: 1});
  if (stage >= 3 && outcome !== 'cancel') Object.assign(a, {
    state: outcome === 'unknown' ? 'uncertain' : 'settled', revision: 2,
    reported: outcome === 'overrun' ? 900 : 80,
  });
  if (stage >= 4) {
    if (outcome === 'unknown' && resolved) Object.assign(a, {state: 'settled', revision: 3, reported: 120});
    if (['released', 'settled'].includes(a.state) && a.reported <= 300) {
      rows.push({id: 'B', state: 'active', revision: 1, reserved: 500, reported: null});
    }
  }
  const b = rows[1];
  if (stage >= 5 && b) Object.assign(b, {state: 'settled', revision: 2, reported: 220});
  const pending = rows.filter(r => ['reserved', 'active', 'uncertain'].includes(r.state));
  const spent = rows.filter(r => r.state === 'settled').reduce((n, r) => n + r.reported, 0);
  const held = pending.reduce((n, r) => n + Math.max(r.reserved, r.reported || 0), 0);
  const uncertain = pending.filter(r => r.state === 'uncertain').length;
  const snapshot = {scope: 'demo', limit: 800, spent, held, available: Math.max(0, 800 - spent - held),
    uncertain, in_flight: pending.length, overrun: Math.max(0, spent + held - 800)};
  let explanation = [
    'A and B share one allowance of 800 tokens. Reading the balance does not reserve it.',
    'A reserves 500 in a SQLite transaction. The tokens are held; none has been reported spent.',
    outcome === 'cancel' ? 'A is cancelled before start(). Releasing an unstarted reservation returns all 500.'
      : 'A commits start() before dispatch. B cannot reserve 500 from the remaining 300; no B request is sent.',
    outcome === 'known' ? 'A reports 80 complete tokens. Settlement charges 80 and releases the unused 420.'
      : outcome === 'unknown' ? 'The stream stops after reporting 80. This is a lower bound, not final cost. Hold 500 and freeze admission.'
        : outcome === 'cancel' ? 'A never crossed the dispatch boundary. This is evidence for zero cost; a timeout after start would not be.'
          : 'A reports 900 despite reserving 500. Record all 900; the allowance has overrun by 100. Estimates are not a billing ceiling.',
    outcome === 'unknown' && !resolved ? 'Even a 20-token retry is blocked by unresolved usage. A balance of 300 is not spendable authority.'
      : outcome === 'overrun' ? 'B remains blocked: actual usage has exhausted the allowance.'
        : outcome === 'unknown' ? 'A trusted host reconciles A to 120 using external evidence. B can now reserve 500 and dispatch.'
          : 'B retries with a new reservation. Admission uses the current balance, not an earlier read.',
    b ? 'B reports 220 complete tokens. The unused portion of its reservation returns to this scope.'
      : 'No B request ran. Resolve uncertain usage or use a new, explicitly funded scope; no timer silently restores tokens.',
  ][stage];
  return {stage, outcome, resolved, rows, snapshot, explanation,
    aStarted: stage >= 2 && outcome !== 'cancel', bStarted: Boolean(b),
    bStatus: b ? b.state : stage >= 2 && outcome !== 'cancel' ? 'blocked' : 'not admitted'};
}

const escape = value => String(value).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[c]));
const text = (x, y, value, cls = '', anchor = 'start') =>
  `<text x="${x}" y="${y}" class="${cls}" text-anchor="${anchor}">${escape(value)}</text>`;

export function budgetFigure(s) {
  const {spent, held, available, uncertain, overrun} = s.snapshot;
  const maximum = Math.max(800, spent + held);
  const width = value => 1136 * value / maximum;
  const a = s.rows[0], b = s.rows[1];
  const open = !uncertain && !overrun;
  const row = (r, y, id) => text(426, y, id, 'mono') + text(468, y, r?.state || 'not admitted', 'mono')
    + text(680, y, r?.reserved ?? '—', 'mono', 'end')
    + text(772, y, r?.reported ?? '—', 'mono', 'end');
  const wire = (y, label, admitted, explanation) => text(32, y + 5, label, 'heading')
    + `<path d="M220 ${y}H${admitted ? 1132 : 520}" class="wire ${admitted ? 'admitted' : 'blocked'}"/>`
    + (admitted ? `<circle cx="1140" cy="${y}" r="9" class="spent"/>`
      : `<path d="M510 ${y - 10}l20 20m0-20l-20 20" class="stop"/>`)
    + text(240, y + 28, explanation, 'small');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 700" role="img"
    aria-labelledby="budget-title budget-desc">
    <title id="budget-title">Two workers, one atomic token allowance</title>
    <desc id="budget-desc">${escape(s.explanation)} Spent ${spent}, held ${held}, available ${available}.</desc>
    <defs><pattern id="unknown-hatch" width="8" height="8" patternUnits="userSpaceOnUse">
      <path d="M-2 2l4-4M0 8l8-8M6 10l4-4" stroke="var(--danger,#b3261e)" opacity=".45"/>
    </pattern></defs>
    <style>
      text{font:15px "Lab Sans","Lab Sans Fallback",Arial,sans-serif;fill:var(--ink,#14171c)}
      .title{font-size:24px;font-weight:650}.heading{font-size:17px;font-weight:600}
      .small{font-size:13px;fill:var(--muted,#4a5261)}.mono{font:14px "Lab Mono",ui-monospace,monospace}
      .panel{fill:var(--paper,#ffffff);stroke:var(--stroke,#c6ccd5)}
      .region{fill:var(--region,#f4f5f7)}.spent{fill:var(--accent,#1a4fc4)}
      .held{fill:var(--held,#0f766e)}.wire{fill:none;stroke-width:3;stroke:var(--stroke,#c6ccd5)}
      .admitted{stroke:var(--held,#0f766e)}.blocked{stroke-dasharray:7 6}
      .stop{stroke:var(--danger,#b3261e);stroke-width:3;fill:none}
      .rule{stroke:var(--stroke,#c6ccd5)}
    </style>
    <rect width="1200" height="700" fill="var(--paper,#ffffff)"/>
    ${text(32, 44, 'Every dispatch needs its own reservation', 'title')}
    ${text(32, 76, 'ONE SHARED SCOPE · CHAT / SUMMARY / NATIVE DECISION / CHILD', 'small')}
    <rect x="32" y="112" width="1136" height="38" rx="4" class="region"/>
    <rect x="32" y="112" width="${width(spent)}" height="38" class="spent"/>
    <rect x="${32 + width(spent)}" y="112" width="${width(held)}" height="38" class="held"/>
    ${uncertain ? `<rect x="32" y="112" width="1136" height="38" fill="url(#unknown-hatch)"/>` : ''}
    <path d="M${32 + width(800)} 102v58" class="stop"/>
    ${text(Math.min(1168, 32 + width(800)), 96, 'allowance 800', 'small', 'end')}
    ${text(32, 188, `Reported spent  ${spent}`, 'heading')}
    ${text(325, 188, `Held  ${held}`, 'heading')}
    ${text(590, 188, `Headroom  ${available}`, 'heading')}
    ${text(880, 188, uncertain ? 'FROZEN · usage unresolved' : overrun ? `OVERRUN · ${overrun}` : 'Admission checks live state', 'small')}
    <path d="M32 218H1168" class="rule"/>
    <rect x="32" y="254" width="270" height="168" rx="7" class="panel"/>
    ${text(54, 288, 'Worker A', 'heading')}${text(54, 322, 'Request estimate: 500', 'small')}
    ${text(54, 356, a?.state || 'not admitted', 'heading')}
    ${text(54, 390, `Reported: ${a?.reported ?? 'not yet known'}`, 'small')}
    <rect x="900" y="254" width="268" height="168" rx="7" class="panel"/>
    ${text(922, 288, 'Worker B', 'heading')}${text(922, 322, 'Request estimate: 500', 'small')}
    ${text(922, 356, s.bStatus, 'heading')}
    ${text(922, 390, b ? `Reported: ${b.reported ?? 'not yet known'}` : 'No request admitted', 'small')}
    <path d="M302 348H390m-9-5l9 5-9 5" class="wire ${a ? 'admitted' : 'blocked'}"/>
    <path d="M900 348H810m9-5l-9 5 9 5" class="wire ${b ? 'admitted' : 'blocked'}"/>
    ${text(315, 330, 'reserve', 'small')}${text(820, 330, 'reserve', 'small')}
    <rect x="402" y="250" width="396" height="232" rx="7" class="panel"/>
    <rect x="403" y="251" width="394" height="52" rx="7" class="region"/>
    ${text(426, 284, 'SQLite · BEGIN IMMEDIATE', 'heading')}
    ${text(426, 328, 'id', 'small')}${text(468, 328, 'state', 'small')}
    ${text(680, 328, 'reserved', 'small', 'end')}${text(772, 328, 'reported', 'small', 'end')}
    ${row(a, 363, 'A')}${row(b, 398, 'B')}
    <path d="M426 418H774" class="rule"/>
    ${text(426, 449, open ? 'Check: spent + held + new ≤ 800' : uncertain
      ? 'Resolve uncertain usage before retry' : 'Allowance exhausted; dispatch denied', 'mono')}
    ${text(32, 461, 'Reserve is not spend. Release requires evidence.', 'small')}
    <path d="M32 507H1168" class="rule"/>
    ${text(32, 532, 'WIRE BOUNDARY · I/O may happen only after start() commits', 'small')}
    ${wire(566, 'A → provider', s.aStarted, s.aStarted ? 'Started: stopping the caller does not prove zero cost.' : 'No dispatch; an unstarted reservation can be released.')}
    ${wire(628, 'B → provider', s.bStarted, s.bStarted ? 'A new attempt owns its own reservation.' : 'Denied admission leaves the provider untouched.')}
    ${text(32, 685, 'Illustrative token counts · No model runs in this browser · Actual usage can exceed estimates.', 'small')}
  </svg>`;
}
