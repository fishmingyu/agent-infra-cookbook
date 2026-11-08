// Authored decision experiments. Python's ChoicePolicy/evaluate_choices and native parsers pin these calculations.
export const decisionDefaults = { threshold: 0.85, margin: 0.2, traffic: "original", bins: 5 };

const bounded = (value, fallback) => Number.isFinite(+value) ? Math.max(0, Math.min(1, +value)) : fallback;
const topOptions = (sample) => Object.entries(sample.probabilities || {}).sort((a, b) => b[1] - a[1]);

export function validateDecisionFixture(fixture) {
  const labels = Object.keys(fixture.question?.choices || {});
  if (labels.length < 2 || !fixture.question?.name || !fixture.question?.instructions ||
      !Array.isArray(fixture.samples) || !fixture.samples.length ||
      !['jev', 'pplx', 'openai'].every(name => typeof fixture.models?.[name] === 'string')) {
    throw new Error('The authored fixture needs a closed choice question, models and labeled cases.');
  }
  const ids = new Set();
  for (const row of fixture.samples) {
    if (!row.id || ids.has(row.id) || typeof row.text !== 'string' || !labels.includes(row.truth)) {
      throw new Error('Authored cases need unique ids, text and labels within the answer space.');
    }
    ids.add(row.id);
    if (row.refused) continue;
    const entries = Object.entries(row.probabilities || {});
    if (entries.length !== labels.length || !entries.every(([key, p]) => labels.includes(key) &&
        Number.isFinite(p) && p >= 0 && p <= 1) ||
        Math.abs(entries.reduce((sum, [, p]) => sum + p, 0) - 1) > 1e-9 ||
        !Number.isFinite(row.confidence) || row.confidence < 0 || row.confidence > 1) {
      throw new Error('Authored distributions must cover the closed labels and sum to one.');
    }
  }
  return fixture;
}

export function decisionSamples(fixture, traffic = "original") {
  return fixture.samples.flatMap((sample) => {
    if (traffic === "abstain") return [{ ...sample, refused: true, probabilities: null, confidence: null }];
    const count = traffic === "harder" && sample.difficult ? 3 : 1;
    return Array.from({ length: count }, (_, i) => ({ ...sample, occurrence: i + 1 }));
  });
}

export function evaluatePolicy(samples, options = {}) {
  if (!samples.length) throw new Error('Policy evaluation needs labeled samples.');
  const threshold = bounded(options.threshold, decisionDefaults.threshold);
  const margin = bounded(options.margin, decisionDefaults.margin);
  const bins = [3, 5, 10].includes(+options.bins) ? +options.bins : decisionDefaults.bins;
  let answered = 0, accepted = 0, errors = 0, correct = 0, brier = 0;
  const buckets = Array.from({ length: bins }, (_, index) => ({ index, count: 0, sumProbability: 0, sumCorrect: 0 }));
  const rows = samples.map((sample) => {
    if (sample.refused) return { ...sample, selected: null, accepted: false, route: "review", top: null, gap: null };
    const sorted = topOptions(sample), [selected, top] = sorted[0], gap = top - sorted[1][1];
    const admitted = top > sorted[1][1] && top >= threshold && gap >= margin;
    const hit = selected === sample.truth;
    answered += 1; correct += Number(hit); accepted += Number(admitted); errors += Number(admitted && !hit);
    brier += sorted.reduce((sum, [label, p]) => sum + (p - Number(label === sample.truth)) ** 2, 0);
    const bucket = buckets[Math.min(Math.floor(top * bins), bins - 1)];
    bucket.count += 1; bucket.sumProbability += top; bucket.sumCorrect += Number(hit);
    return { ...sample, selected, accepted: admitted, route: admitted ? selected : "review", top, gap, hit };
  });
  const count = samples.length;
  return { threshold, margin, bins, rows, buckets: buckets.filter(b => b.count).map(b => ({ ...b,
      probability: b.sumProbability / b.count, accuracy: b.sumCorrect / b.count })),
    samples: count, answered, accepted, errors, reviewed: count - accepted,
    coverage: count ? accepted / count : null, accuracy: count ? correct / count : null,
    selective_error: accepted ? errors / accepted : null,
    brier: answered ? brier / answered : null,
    ece: answered ? buckets.reduce((sum, b) => sum + Math.abs(b.sumProbability - b.sumCorrect), 0) / answered : null };
}

export function decisionExperiment(fixture, options = {}) {
  const settings = { ...decisionDefaults, ...options };
  const samples = decisionSamples(fixture, settings.traffic);
  const report = evaluatePolicy(samples, settings);
  const thresholds = [...new Set([...Array.from({ length: 101 }, (_, i) => i / 100), report.threshold])].sort((a,b) => a-b);
  const curve = [];
  for (const threshold of thresholds) {
    const value = evaluatePolicy(samples, { ...settings, threshold });
    const previous = curve.at(-1);
    if (previous && previous.accepted === value.accepted && previous.errors === value.errors) {
      previous.max_threshold = threshold;
    } else {
      curve.push({ threshold, max_threshold: threshold, coverage: value.coverage,
        error: value.selective_error, accepted: value.accepted, errors: value.errors });
    }
  }
  return { ...report, traffic: settings.traffic, curve };
}

export function nativeDecision(fixture, provider, sample) {
  const config = {
    jev: { endpoint: "https://api.typesafe.ai/v1/systemone", key: "TYPESAFE_API_KEY" },
    pplx: { endpoint: "https://api.perplexity.ai/v1/decisions", key: "PERPLEXITY_API_KEY" },
    openai: { endpoint: "https://api.openai.com/v1/decisions", key: "OPENAI_API_KEY" },
  }[provider];
  const q = fixture.question, model = fixture.models[provider];
  const question = { type: "choice", instructions: q.instructions };
  const request = provider === "openai"
    ? { model, input: sample.text, questions: [{ name: q.name, ...question,
      choices: Object.entries(q.choices).map(([value, description]) => ({ value, description })) }] }
    : { model, state: sample.text, questions: { [q.name]: { ...question, criteria: { ...q.choices } } } };
  if (sample.refused) return { ...config, request, response: null,
    note: "Application-level abstention fixture. No vendor-specific refusal response is asserted here." };
  const answer = { type: "choice", choice: topOptions(sample)[0][0], confidence: sample.confidence,
    probabilities: provider === "openai"
      ? Object.entries(sample.probabilities).map(([value, probability]) => ({ value, probability }))
      : { ...sample.probabilities } };
  return { ...config, request, response: { model,
    answers: provider === "openai" ? [{ name: q.name, ...answer }] : { [q.name]: answer } },
    note: "Authored native-shaped response; no request is sent and usage is unmeasured. A model name is not build attestation." };
}

export const escape = (value) => String(value ?? "").replace(/[&<>"']/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"})[c]);
const percent = (value) => value === null ? "unmeasured" : `${(value * 100).toFixed(0)}%`;
const styles = `<style>
  text{font:15px "Lab Sans","Lab Sans Fallback",Arial,sans-serif;fill:var(--ink,#14171c)}.small{font-size:12px;fill:var(--muted,#4a5261)}
  .axis{stroke:var(--stroke,#c6ccd5);fill:none;stroke-width:1}.bar{fill:var(--accent,#1a4fc4)}
  .node{fill:var(--paper,#ffffff);stroke:var(--stroke,#c6ccd5)}.region{fill:var(--region,#f4f5f7)}
  .route{stroke:var(--muted,#4a5261);fill:none;stroke-width:1.5;marker-end:url(#decision-arrow)}
  .active{stroke:var(--accent,#1a4fc4);stroke-width:2}.bad{fill:var(--danger,#b3261e)}
  .muted{stroke:var(--muted,#4a5261);fill:none;stroke-dasharray:5 4}.point{fill:var(--paper,#ffffff);stroke:var(--accent,#1a4fc4);stroke-width:2}
  .gap{stroke:var(--danger,#b3261e);stroke-width:2;fill:none}.ideal{fill:var(--muted,#4a5261)}
</style>`;

export function decisionFlow(report, row) {
  const xs = topOptions(row), active = row.accepted;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="410" viewBox="0 0 1200 410" role="img" aria-labelledby="decision-flow-title decision-flow-desc">
    <title id="decision-flow-title">A probability gate selects a route; authority remains a separate boundary</title>
    <desc id="decision-flow-desc">Case ${escape(row.id)}: ${row.refused ? "no usable decision" : `top probability ${row.top}, margin ${row.gap}`}. Route ${escape(row.route)}. The true label is available only in this evaluation fixture.</desc>
    <defs><marker id="decision-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10Z" fill="var(--muted,#4a5261)"/></marker></defs>${styles}
    <rect width="1200" height="410" fill="var(--paper,#ffffff)"/>
    <text x="30" y="33">CLOSED ANSWERS → HOST POLICY → WORKFLOW</text>
    <text class="small" x="30" y="57">Authored probabilities · the gate does not see the evaluation label</text>
    <text class="small" x="30" y="100">OPTION</text><text class="small" x="175" y="100">PROBABILITY</text>
    ${row.refused ? `<text class="bad" x="30" y="162">No probability distribution</text><text class="small" x="30" y="190">Abstention always goes to review.</text>` : xs.map(([label,p],i) => `<text x="30" y="${137+i*49}">${escape(label)}</text>
      <rect class="region" x="175" y="${120+i*49}" width="280" height="23" rx="3"/><rect class="bar" x="175" y="${120+i*49}" width="${280*p}" height="23" rx="3"/>
      <text class="small" x="470" y="${137+i*49}">${p.toFixed(2)}</text>`).join("")}
    <path class="muted" d="M${175+280*report.threshold} 110V270"/>
    <text class="small" x="175" y="290">τ = ${report.threshold.toFixed(2)} · margin μ = ${report.margin.toFixed(2)}</text>
    <path class="route" d="M525 180H580"/>
    <path class="node ${active ? "active" : ""}" d="M600 110H790L810 130V245L790 265H600L580 245V130Z"/>
    <text x="695" y="146" text-anchor="middle">Accept this route?</text>
    <text class="small" x="695" y="177" text-anchor="middle">p ≥ τ · Δ ≥ μ · unique top</text>
    <text x="695" y="214" text-anchor="middle">${active ? "Policy accepts" : "Escalate for review"}</text>
    <path class="route ${active ? "active" : ""}" d="M810 165H900V135H935"/>
    <path class="route ${!active ? "active" : ""}" d="M810 220H900V245H935"/>
    <rect class="node ${active ? "active" : ""}" x="940" y="100" width="220" height="70" rx="5"/>
    <text x="1050" y="129" text-anchor="middle">${active ? escape(row.route) : "Specialist workflow"}</text>
    <text class="small" x="1050" y="151" text-anchor="middle">${active ? "route only" : "not admitted"}</text>
    <rect class="node ${!active ? "active" : ""}" x="940" y="210" width="220" height="70" rx="5"/>
    <text x="1050" y="239" text-anchor="middle">Review / reasoning</text><text class="small" x="1050" y="261" text-anchor="middle">${active ? "not selected" : "abstention path"}</text>
    <path class="muted" d="M580 310H1160"/><text class="small" x="600" y="335">Execution still needs current capabilities, approval and tool checks.</text>
    <text class="small ${active && !row.hit ? "bad" : ""}" x="30" y="376">Evaluation-only label: ${escape(row.truth)} · ${row.refused ? "no prediction" : row.hit ? "predicted label matches" : "predicted label is wrong"} · admitted does not mean correct or authorized.</text>
  </svg>`;
}

export function decisionCharts(report) {
  const left = { x: 95, y: 135, w: 410, h: 255 }, right = { x: 705, y: 135, w: 410, h: 255 };
  const px = (plot, v) => plot.x + plot.w * v, py = (plot, v) => plot.y + plot.h * (1-v);
  const grid = (plot, xTitle, yTitle) => `<text x="${plot.x}" y="95" class="small">${yTitle}</text>
    ${[0,.25,.5,.75,1].map(v => `<path class="axis" d="M${plot.x} ${py(plot,v)}H${plot.x+plot.w}"/><text class="small" x="${plot.x-15}" y="${py(plot,v)+4}" text-anchor="end">${v.toFixed(2)}</text>
      <text class="small" x="${px(plot,v)}" y="${plot.y+plot.h+22}" text-anchor="middle">${v.toFixed(2)}</text>`).join("")}
    <path class="axis" d="M${plot.x} ${plot.y}V${plot.y+plot.h}H${plot.x+plot.w}"/>
    <text class="small" x="${plot.x+plot.w/2}" y="${plot.y+plot.h+52}" text-anchor="middle">${xTitle}</text>`;
  const points = report.curve.filter(p=>p.error!==null);
  const line = points.map((p,i)=>`${i?'L':'M'}${px(left,p.coverage)} ${py(left,p.error)}`).join(' ');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="530" viewBox="0 0 1200 530" role="img" aria-labelledby="decision-chart-title decision-chart-desc">
    <title id="decision-chart-title">Coverage versus accepted errors, beside a labeled reliability diagram</title>
    <desc id="decision-chart-desc">Current coverage ${percent(report.coverage)}, selective error ${percent(report.selective_error)}. Reliability includes all ${report.answered} answered examples, independently of the acceptance threshold.</desc>${styles}
    <rect width="1200" height="530" fill="var(--paper,#ffffff)"/>
    <text x="30" y="33">WHAT DOES THE THRESHOLD BUY?</text><text x="640" y="33">DO THE PROBABILITIES MATCH OUTCOMES?</text>
    <text class="small" x="30" y="60">Discrete policy settings · filled marker = current setting</text>
    <text class="small" x="640" y="60">Circle = observed bin · vertical segment = calibration gap</text>
    ${grid(left,'Coverage · accepted / all examples','Error rate among accepted examples')}
    ${grid(right,'Average top probability in each bin','Observed label accuracy in each bin')}
    <path class="muted" d="M${px(right,0)} ${py(right,0)}L${px(right,1)} ${py(right,1)}"/>
    ${points.length ? `<path class="muted" d="${line}"/>${points.map(p=>`<circle class="point" cx="${px(left,p.coverage)}" cy="${py(left,p.error)}" r="4"><title>threshold ${p.threshold.toFixed(2)}–${p.max_threshold.toFixed(2)} · ${p.errors}/${p.accepted} errors</title></circle>`).join('')}` : `<text x="300" y="255" text-anchor="middle">No accepted predictions</text><text class="small" x="300" y="280" text-anchor="middle">Selective error is unmeasured.</text>`}
    ${report.selective_error!==null ? `<circle class="bar" cx="${px(left,report.coverage)}" cy="${py(left,report.selective_error)}" r="8"/>` : ''}
    ${report.buckets.map(b=>`<path class="gap" d="M${px(right,b.probability)} ${py(right,b.probability)}V${py(right,b.accuracy)}"/><circle class="ideal" cx="${px(right,b.probability)}" cy="${py(right,b.probability)}" r="3"/><circle class="point" cx="${px(right,b.probability)}" cy="${py(right,b.accuracy)}" r="${6+Math.sqrt(b.count)*2}"><title>${b.count} observations · mean p ${b.probability.toFixed(3)} · observed accuracy ${b.accuracy.toFixed(3)}</title></circle><text class="small" x="${px(right,b.probability)-13}" y="${py(right,b.accuracy)-18}" text-anchor="end">n=${b.count}</text>`).join('')}
    ${!report.answered ? `<text x="910" y="255" text-anchor="middle">No probability distributions</text><text class="small" x="910" y="280" text-anchor="middle">Brier and ECE are unmeasured.</text>` : ''}
    <text class="small" x="30" y="498">Zero accepted means no error denominator; no zero-error point is drawn.</text>
    <text class="small" x="640" y="498">${report.bins} equal-width bins · answered cases only · tiny authored sample</text>
  </svg>`;
}
