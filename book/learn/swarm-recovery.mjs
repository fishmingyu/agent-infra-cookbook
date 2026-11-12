// Deterministic claim-recovery experiment. Public Python Board traces pin these states in tests.
export const recoveryStages = ["Admit", "Expire", "Recover", "Reassign", "Verify + publish", "Old claim check"];

export function recoveryState({ stage = 0, replaySafe = true, verified = true, oldAlive = true } = {}) {
  stage = Math.max(0, Math.min(5, Math.trunc(Number(stage) || 0)));
  const recovered = stage >= 2;
  const reassigned = stage >= 3 && replaySafe;
  const published = stage >= 4 && replaySafe && verified;
  const revision = published ? 4 : reassigned ? 3 : recovered ? 2 : 1;
  const status = published ? "completed" : reassigned ? "running" : recovered ? (replaySafe ? "pending" : "uncertain") : "running";
  const explanations = [
    "Admission commits Ada's ownership and attempt before work starts. The claim expires at time 110.",
    "Time reaches 110. The lease is expired; the journal still says running until the host recovers it. Expiry does not stop a process.",
    replaySafe
      ? "The host declared the whole task safe to repeat. Recovery returns it to pending at revision 2 and fences claim 1."
      : "The task may have had an external effect. Recovery records uncertain at revision 2; no replacement may claim it.",
    replaySafe
      ? "Bo claims pending revision 2 and receives claim 3. Only that ownership revision can publish."
      : "Reassignment remains blocked. The host must reconcile the effect and record a resolution first.",
    published
      ? "The independent verifier accepts. Artifact publication, task completion and attempt settlement commit together."
      : replaySafe
        ? "The verifier rejects the candidate. No artifact or completion commits, and the dependent comparison stays blocked."
        : "Uncertainty is not completion. Neither an artifact nor a dependency release is manufactured.",
    "Claim 1 cannot publish: its lease expired and recovery advanced ownership. Process liveness is separate; even a replay of the old claim is refused.",
  ];
  return { stage, replaySafe, verified, oldAlive, revision, status,
    owner: reassigned ? "bo" : recovered ? null : "ada",
    ready: status === "pending", deadline: status === "running" ? (reassigned ? 120 : 110) : null,
    artifactRevision: published ? 1 : 0, dependentReady: published,
    oldPublishAllowed: stage === 0 && verified, explanation: explanations[stage] };
}

export function recoveryFigure(state) {
  const { stage, revision, status, replaySafe, verified, oldAlive, artifactRevision, dependentReady } = state;
  const xs = [220, 390, 560, 730, 900, 1070];
  const record = (x, top, bottom, active = false) => `<g class="record ${active ? "active" : ""}">
    <rect x="${x - 62}" y="278" width="124" height="65" rx="5"/>
    <text x="${x}" y="302" text-anchor="middle">${top}</text>
    <text class="small" x="${x}" y="324" text-anchor="middle">${bottom}</text></g>`;
  const records = [record(xs[0], "claim 1", "Ada · until 110", stage === 0)];
  if (stage >= 1) records.push(record(xs[1], "deadline 110", "no state change", stage === 1));
  if (stage >= 2) records.push(record(xs[2], "revision 2", replaySafe ? "pending" : "uncertain", stage === 2));
  if (stage >= 3 && replaySafe) records.push(record(xs[3], "claim 3", "Bo · until 120", stage === 3));
  if (stage >= 4 && replaySafe) records.push(record(xs[4], verified ? "revision 4" : "claim 3", verified ? "completed" : "not verified", stage === 4));
  if (stage >= 5) records.push(record(xs[5], `revision ${revision}`, status, true));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 730" role="img" aria-labelledby="swarm-title swarm-desc">
    <title id="swarm-title">One task, two worker lifetimes and a persistent ownership fence</title>
    <desc id="swarm-desc">Events run left to right, without a duration scale. Worker lifetimes are separate from the journal.
    The selected step is ${recoveryStages[stage]}; task revision ${revision}, status ${status}, artifact revision ${artifactRevision}.
    A comparison depends on completed source A and source B.</desc>
    <defs><marker id="swarm-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0L10 5L0 10Z" fill="var(--muted,#66705f)"/></marker></defs>
    <style>
      text{font-family:var(--sans,"Lab Sans","Lab Sans Fallback",Arial,sans-serif);fill:var(--ink,#28312a);font-size:15px}
      .small{font-size:12px;fill:var(--muted,#66705f)}.label{font-size:12px;letter-spacing:1px;font-weight:650}
      .lane{stroke:var(--stroke,#d4d9cb);stroke-width:1}.region{fill:var(--region,#eef1e8)}
      .route{stroke:var(--muted,#66705f);stroke-width:1.5;fill:none;marker-end:url(#swarm-arrow);color:var(--muted,#66705f)}
      .record rect{fill:var(--paper,#fffefa);stroke:var(--stroke,#cdd2c3)}
      .record.active rect{stroke:var(--accent,#47623b);stroke-width:2}
      .bar{fill:var(--region,#eef1e8);stroke:var(--accent,#47623b)}
      .blocked{stroke:var(--danger,#b0473a);stroke-dasharray:5 4;fill:none}.bad{fill:var(--danger,#b0473a)}
      .good{fill:var(--accent,#47623b)}.node{fill:var(--paper,#fffefa);stroke:var(--stroke,#cdd2c3)}
      .ready{stroke:var(--accent,#47623b);stroke-width:2}.faint{opacity:.4}
    </style>
    <rect width="1200" height="730" fill="var(--paper,#fffefa)"/>
    <text class="label" x="30" y="33">EXECUTION LIFETIMES ≠ OWNERSHIP</text>
    <text class="small" x="30" y="57">Event order, not to scale · lease duration 10 · source B already verified</text>
    ${xs.map((x, i) => `<text class="small ${i > stage ? "faint" : ""}" x="${x}" y="96" text-anchor="middle">${recoveryStages[i]}</text>`).join("")}
    <rect class="region" x="150" y="245" width="1015" height="130" rx="8"/>
    <text class="label" x="30" y="175">ADA</text><text class="small" x="30" y="198">old worker</text>
    <text class="label" x="30" y="305">SQLITE</text><text class="small" x="30" y="328">task snapshots</text>
    <text class="label" x="30" y="455">BO</text><text class="small" x="30" y="478">replacement</text>
    <path class="lane" d="M150 220H1165M150 505H1165"/>
    <path class="blocked" d="M390 118V228"/><text class="small bad" x="399" y="135">110 · lease expires</text>
    <rect class="bar" x="220" y="160" width="170" height="45" rx="4"/>
    <text x="305" y="188" text-anchor="middle">claim 1</text>
    ${stage >= 1 ? `<path class="${oldAlive ? "blocked" : "lane"}" d="M390 182H${xs[stage]}"/>
      <text class="small" x="450" y="165">${oldAlive ? "Process may continue after its authority expires" : "Process exited; stack is gone"}</text>` : ""}
    <path class="route" d="M220 205V273"/>
    <path class="lane" d="M220 310H${xs[stage]}"/>
    ${records.join("")}
    ${stage >= 3 && replaySafe ? `<path class="route" d="M730 348V434"/>
      <rect class="bar" x="730" y="440" width="170" height="42" rx="4"/>
      <text x="815" y="467" text-anchor="middle">claim 3</text>` : ""}
    ${stage >= 4 && replaySafe ? `<path class="route" d="M900 440V350"/>
      <text class="small ${verified ? "good" : "bad"}" x="917" y="408">${verified ? "verify → commit" : "verifier refuses"}</text>` : ""}
    ${stage >= 5 ? `<path class="blocked" d="M1070 183V274"/>
      <text class="bad" x="1069" y="244" text-anchor="middle">×</text>` : ""}
    <text class="label" x="30" y="550">DEPENDENCY RELEASE</text>
    <rect class="node ready" x="180" y="585" width="215" height="70" rx="5"/>
    <text x="288" y="612" text-anchor="middle">Source B</text><text class="small good" x="288" y="636" text-anchor="middle">completed</text>
    <rect class="node ${dependentReady ? "ready" : ""}" x="465" y="585" width="215" height="70" rx="5"/>
    <text x="573" y="612" text-anchor="middle">Source A</text><text class="small" x="573" y="636" text-anchor="middle">${status} · revision ${revision}</text>
    <path class="route" d="M395 620H430V680H790V625H825"/>
    <path class="route" d="M680 620H825"/>
    <rect class="node ${dependentReady ? "ready" : ""}" x="830" y="585" width="310" height="70" rx="5"/>
    <text x="985" y="612" text-anchor="middle">Compare A + B</text>
    <text class="small ${dependentReady ? "good" : "bad"}" x="985" y="636" text-anchor="middle">${dependentReady ? "ready to claim" : "blocked · completion required"}</text>
    <text class="small" x="30" y="714">A publication fence protects the canonical artifact. External systems need their own idempotency or fencing contract.</text>
  </svg>`;
}
