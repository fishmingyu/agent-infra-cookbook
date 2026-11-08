// Presentation over checked-in traces of public Python operations. No runtime or model runs in the browser.
export const escape = value => String(value ?? '').replace(/[&<>"']/g,
  c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));

export function validateDispatchFixture(data) {
  if (data?.version !== 1 || !data.actions || !Array.isArray(data.cases) || !data.cases.length)
    throw new Error('Missing authored dispatch cases.');
  const ids = new Set();
  for (const c of data.cases) {
    if (typeof c.id !== 'string' || ids.has(c.id) || !c.title || !c.description || !c.nodes?.[c.start])
      throw new Error('Invalid dispatch case identity or entry.');
    ids.add(c.id);
    for (const node of Object.values(c.nodes)) {
      const s = node.state;
      if (!s || !Number.isInteger(s.capacity) || !Number.isInteger(s.held) || s.held < 0 || s.held > s.capacity ||
          !Number.isInteger(s.model_starts) || !Number.isInteger(s.source_starts) || s.model_starts < 0 ||
          !Array.isArray(s.tasks) || !s.tasks.some(t => t.id === 'a') || !s.tasks.some(t => t.id === 'join') ||
          !Array.isArray(s.dispatches) || !Array.isArray(s.children) || !s.artifacts?.a ||
          typeof s.owner_alive !== 'boolean' || !Array.isArray(node.edges) || !Array.isArray(node.probes))
        throw new Error('Invalid recorded checkpoint.');
      const actions = new Set();
      for (const edge of [...node.edges, ...node.probes]) {
        if (!data.actions[edge.action]?.label || !data.actions[edge.action]?.api || actions.has(edge.action) ||
            typeof edge.explanation !== 'string' || ('target' in edge && !c.nodes[edge.target]))
          throw new Error('Invalid recorded transition.');
        actions.add(edge.action);
      }
    }
    const visiting = new Set(), visited = new Set();
    const walk = key => {
      if (visiting.has(key)) throw new Error('Recorded replay cannot contain cycles.');
      if (visited.has(key)) return;
      visiting.add(key);
      for (const edge of c.nodes[key].edges) walk(edge.target);
      visiting.delete(key); visited.add(key);
    };
    walk(c.start);
    if (visited.size !== Object.keys(c.nodes).length) throw new Error('Unreachable recorded checkpoint.');
  }
  if (!data.cases.find(c => c.id === data.prediction?.case)?.nodes[data.prediction?.node])
    throw new Error('Missing prediction checkpoint.');
  return data;
}

export function dispatchView(state) {
  const source = state.tasks.find(t => t.id === 'a'), dependent = state.tasks.find(t => t.id === 'join');
  const dispatch = state.dispatches.filter(d => d.task === 'a').at(-1) || null;
  const child = dispatch ? state.children.find(c => c.dispatch === dispatch.id) || null : null;
  const input = child?.inputs.find(i => i.id === dispatch.input) || child?.inputs[0] || null;
  const expired = source.status === 'running' && source.deadline !== null && state.clock >= source.deadline;
  const readiness = dependent.status === 'completed' ? 'completed' : dependent.ready
    ? state.held === state.capacity ? 'ready · pool occupied' : 'ready · slot available' : 'blocked by source A';
  return {source, dependent, dispatch, child, input, expired, readiness,
    facts: [!!dispatch, !!dispatch?.claim_receipt, !!child, !!input?.attempts, !!child?.outcomes,
      !!dispatch?.result, !!dispatch?.publication, dispatch?.status === 'released']};
}

export function chooseDispatchAction(fixture, caseId, nodeId, action) {
  const c = fixture.cases.find(c => c.id === caseId), node = c?.nodes[nodeId];
  if (!node) throw new Error('Unknown replay checkpoint.');
  const edge = node.edges.find(e => e.action === action), probe = node.probes.find(e => e.action === action);
  if (!edge && !probe) throw new Error('This action is outside the recorded scenario.');
  return {node: edge?.target || nodeId, advanced: !!edge, explanation: (edge || probe).explanation,
    error: probe?.error || null};
}

const styles = `<style>
text{font:16px "Lab Sans","Lab Sans Fallback",Arial,sans-serif;fill:var(--ink,#14171c)}
.small{font-size:13px;fill:var(--muted,#4a5261)}.label{font-size:12px;letter-spacing:1px}
.node{fill:var(--paper,#ffffff);stroke:var(--stroke,#c6ccd5);stroke-width:1.5}
.region{fill:var(--region,#f4f5f7)}.good{fill:var(--accent,#1a4fc4)}.bad{fill:var(--danger,#b3261e)}
.route{fill:none;stroke:var(--muted,#4a5261);stroke-width:1.5;marker-end:url(#dispatch-arrow)}
.known{fill:var(--accent,#1a4fc4);stroke:var(--accent,#1a4fc4)}.empty{fill:var(--paper,#ffffff);stroke:var(--stroke,#c6ccd5)}
</style>`;

export function dispatchFigure(state) {
  const {source, dependent, dispatch: d, child, input, expired, readiness, facts} = dispatchView(state);
  const receipt = d?.publication;
  const field = (x,y,label,value,bad=false) => `<text class="small" x="${x}" y="${y}">${escape(label)}</text>
    <text class="${bad ? 'bad' : ''}" x="${x}" y="${y+23}">${escape(value)}</text>`;
  const phases = ['Reserve','Claim','Admit input','Start','Outcome','Candidate','Publish','Free slot'];
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="740" viewBox="0 0 1280 740" role="img" aria-labelledby="dispatch-title dispatch-desc">
  <title id="dispatch-title">Three journals separate worker capacity, publication authority and child execution</title>
  <desc id="dispatch-desc">Clock ${state.clock}. ${state.held} of ${state.capacity} worker slots held. Source A ${escape(source.status)}, fixture source request starts ${state.source_starts}. ${state.owner_alive ? 'The controlled old invocation is still running.' : 'No controlled invocation is running.'} Comparison ${escape(readiness)}. Billing usage is unmeasured.</desc>
  <defs><marker id="dispatch-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0L10 5L0 10Z" fill="var(--muted,#4a5261)"/></marker></defs>${styles}
  <rect width="1280" height="740" fill="var(--paper,#ffffff)"/>
  <text class="label" x="30" y="32">THREE JOURNALS · ONE DECLARED WORKER SLOT</text>
  <text class="small" x="30" y="58">Clock ${state.clock} · reopening count ${state.host_opens} · request starts count fixture invocations, not billed tokens</text>
  <rect class="node" x="30" y="92" width="370" height="295" rx="7"/>
  <rect class="node" x="455" y="92" width="370" height="295" rx="7"/>
  <rect class="node" x="880" y="92" width="370" height="295" rx="7"/>
  <text class="label" x="50" y="120">DISPATCH / CAPACITY</text>
  <text class="label" x="475" y="120">BOARD / AUTHORITY</text>
  <text class="label" x="900" y="120">CHILD / EXACT INPUT</text>
  ${field(50,153,'Latest source dispatch',d ? `${d.id} · ${d.status}` : 'not reserved')}
  ${field(50,214,'Persistent worker slots',`${state.held} / ${state.capacity} held`,state.held>0)}
  ${field(50,275,'Controlled old invocation',state.owner_alive ? 'still running' : 'stopped / not started',state.owner_alive)}
  <text class="small" x="50" y="355">${d?.cancelled ? 'Cancellation recorded; no automatic free slot.' : d?.child ? 'Child identity linked in dispatch record.' : child ? 'Child exists; its dispatch link was not saved.' : 'No child identity linked yet.'}</text>
  ${field(475,153,'Source A task',`${source.status} · revision ${source.revision}`,source.status==='uncertain')}
  ${field(475,214,'Current claim authority',expired ? 'expired · publication fenced' : source.status==='running' ? `worker ${source.owner} · until ${source.deadline}` : 'no current running claim',expired)}
  ${field(475,275,'Source artifact / publication receipt',`artifact v${state.artifacts.a.revision} · receipt ${receipt ? 'v'+receipt.revision : 'absent'}`)}
  <text class="small" x="475" y="355">${d?.claim_receipt ? 'A claim receipt proves past admission only.' : 'No named claim receipt for this dispatch.'}</text>
  ${field(900,153,'Discovered child / original input',child ? `${child.id} · input ${input.id}` : 'not admitted')}
  ${field(900,214,'Original input state',input ? `${input.status} · attempt ${input.attempts} / 3` : 'no original input',input?.status==='uncertain')}
  ${field(900,275,'Saved original answer',input?.answer_saved ? 'available · collect without regeneration' : 'no completed answer')}
  <text class="small" x="900" y="355">${child ? `${child.approvals} pending approvals · ${child.inputs.length-1} separate follow-ups` : 'No tool or model work admitted here.'}</text>
  <path class="route" d="M400 184H450"/><text class="small" x="426" y="169" text-anchor="middle">claim</text>
  <path class="route" d="M880 311H830"/><text class="small" x="852" y="296" text-anchor="middle">verify</text>
  <path class="route" d="M215 392V421H1065V392"/>
  <text class="small" x="640" y="410" text-anchor="middle">Stable dispatch request → one exact child input</text>
  <text class="label" x="30" y="457">DEPENDENCIES AND CAPACITY ARE SEPARATE GATES</text>
  <rect class="node" x="30" y="480" width="260" height="85" rx="6"/>
  <text x="50" y="510">Source B · host supplied</text><text class="small good" x="50" y="541">verified before this experiment</text>
  <rect class="node" x="355" y="480" width="300" height="85" rx="6"/>
  <text x="375" y="510">Source A · ${escape(source.status)}</text>
  <text class="small" x="375" y="541">${receipt ? `producing receipt v${receipt.revision} · current artifact v${state.artifacts.a.revision}` : 'no producing publication receipt'}</text>
  <rect class="node" x="880" y="480" width="370" height="85" rx="6"/>
  <text x="900" y="510">Compare source revisions</text>
  <text class="small ${dependent.ready||dependent.status==='completed' ? 'good' : 'bad'}" x="900" y="541">${escape(readiness)}</text>
  <path class="route" d="M290 523H322V588H846V536H875"/>
  <path class="route" d="M655 510H875"/>
  <text class="label" x="30" y="628">COMMITTED FACTS FOR THE CURRENT SOURCE DISPATCH</text>
  <path d="M95 655H1180" stroke="var(--stroke,#c6ccd5)"/>
  ${phases.map((label,i)=>`<circle class="${facts[i]?'known':'empty'}" cx="${95+i*155}" cy="655" r="7"/>
    <text class="small" x="${95+i*155}" y="687" text-anchor="middle">${label}</text>`).join('')}
  <text class="small" x="30" y="725">Filled markers record facts, not elapsed time or permission. Retiring a slot does not manufacture task success.</text>
  </svg>`;
}
