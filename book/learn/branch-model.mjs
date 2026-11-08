const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const wrap = (text, length = 43, limit = 2) => {
  const lines = [''];
  for (const word of String(text || '').split(/\s+/)) {
    if (lines.at(-1).length + word.length + 1 > length && lines.at(-1)) lines.push('');
    lines[lines.length - 1] += (lines.at(-1) ? ' ' : '') + word;
  }
  return lines.slice(0, limit).map((line, i) => i === limit - 1 && lines.length > limit ? line.slice(0, length - 1) + '…' : line);
};

export function branchGroups(state, name) {
  const lookup = new Map(state.nodes.map(node => [node.id, node]));
  const path = state.paths[name];
  const cut = path.indexOf(state.base) + 1;
  const groups = [];
  for (const id of path.slice(cut)) {
    const node = lookup.get(id);
    if (node.position === 0 || !groups.length) groups.push([]);
    groups.at(-1).push(node);
  }
  return groups;
}

export function branchFigure(state, {dark = false} = {}) {
  const p = dark ? {paper:'#171b21',ink:'#e9ecf1',muted:'#adb5c2',line:'#7a8494',region:'#0c0f13',accent:'#8ab0ff',note:'#33270f'}
    : {paper:'#ffffff',ink:'#14171c',muted:'#4a5261',line:'#8a93a1',region:'#f4f5f7',accent:'#1a4fc4',note:'#fbf0da'};
  const parts = [];
  const text = (x,y,value,cls='small') => `<text x="${x}" y="${y}" class="${cls}">${esc(value)}</text>`;
  const card = (x,y,w,h,title,lines = [],kind='plain') => {
    parts.push(`<g class="card"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" class="${kind}"/>`);
    parts.push(text(x+16,y+27,title,'title'));
    lines.forEach((line,i) => parts.push(text(x+16,y+51+i*22,line)));
    parts.push('</g>');
  };
  const route = d => parts.push(`<path class="route" d="${d}"/>`);
  parts.push(text(35,28,`CONTEXT BRANCHES / ${state.case_title || 'Recorded handoff state'}`,'eyebrow'));
  card(400,60,400,80,`Shared prefix · ${state.base}`,['Same committed nodes in both branches.','Forking copies a cursor, not external state.'],'strong');
  parts.push(text(60,187,'CACHE / SOURCE','eyebrow'),text(810,187,'BARRIER / TARGET','eyebrow'));
  const selected = new Set(state.job?.selected || []), positions = new Map();
  const columns = [['cache',60,225],['barrier',810,975]];
  for (const [name,x,center] of columns) {
    const groups = branchGroups(state,name);
    if (!groups.length) card(x,220,330,80,`Cursor at ${state.base}`,['No independent tail at this point.','Older recorded nodes remain inspectable.']);
    groups.forEach((group,i) => {
      const y=220+i*100, first=group[0].item;
      const marker=first.role==='branch_summary', tool=group.some(n=>n.item.tool_calls?.length);
      const type=marker?'Branch handoff':tool?'Call + checked result':first.role==='user'?'User request':'Answer';
      const ids=group.map(n=>n.id).join(' + ');
      const raw=group.map(n=>typeof n.item.content==='string'?n.item.content:n.item.tool_calls?.map(c=>c.function.name).join(', ')||'').filter(Boolean).join(' · ');
      const lines=wrap(raw);
      if(tool) lines[1]='Two messages; one atomic batch.';
      if(name==='cache'&&state.job&&!group.some(n=>selected.has(n.id))) lines[1]='Outside the prepared source snapshot.';
      card(x,y,330,82,`${type} · ${ids}`,lines,marker?'strong':group.some(n=>selected.has(n.id))?'selected':'plain');
      group.forEach(n=>positions.set(n.id,{x,y,center,mid:y+41}));
      if(i) route(`M ${center} ${y-18} V ${y-1}`);
    });
    route(`M ${name==='cache'?500:700} 140 V 165 H ${center} V 219`);
  }
  const job=state.job, target=state.branches.find(b=>b.name==='barrier').head;
  const publication=job?.published_node?state.nodes.find(node=>node.id===job.published_node):null;
  card(435,220,330,200,job?`Handoff · ${job.state}`:'Handoff not prepared',job?[
    `source ${job.source} · ancestor ${job.ancestor ?? 'none'}`,
    `prepared target ${job.prepared_target}`,
    `current cursor ${target}`,
    `${job.selected.length} source messages · ${job.omitted_batches} batches omitted`,
    `publication ${job.published_node?`${job.published_node} after ${publication?.parent??'unknown'}`:'not committed'}`
  ]:['No summary call has started.','The two tails are already independent.'],'strong');
  card(435,465,330,150,job?.raw_saved?'Complete body saved':'No complete body saved',[
    ...wrap(job?.text || (job?'Recovery must retain uncertainty.':'Prepare an immutable intent first.'),43,2),
    job?.cancelled?'Known evidence; publication closed.':job?.raw_saved?'Stored text is context, not tool authority.':'No timer can manufacture a paid response.'
  ],job?.cancelled?'warning':'plain');
  route('M 600 420 V 464');
  if(job&&positions.has(job.source)) {
    const source=positions.get(job.source);
    route(`M 390 ${source.mid} H 412 V 275 H 434`);
  }
  if(job&&positions.has(job.prepared_target)) {
    const frozen=positions.get(job.prepared_target);
    route(`M 810 ${frozen.mid} H 787 V 315 H 766`);
  }
  if(job?.published_node&&positions.has(job.published_node)) {
    route(`M 765 540 H 787 V ${positions.get(job.published_node).mid} H 809`);
  }
  card(35,705,1130,96,state.action,wrap(state.explanation,153,2),'warning');
  parts.push(text(35,818,'OFFLINE PUBLIC RUNTIME SNAPSHOT · CANONICAL IDS · AUTHORED REPLIES · NO BROWSER MODEL OR TOOL EXECUTION','eyebrow'));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1200 830" role="img" aria-labelledby="branch-title branch-desc">
  <title id="branch-title">${esc(state.case_title)}: ${esc(state.action)}</title>
  <desc id="branch-desc">Recorded Python fixture state. History nodes stay immutable. Shared prefix ${esc(state.base)}; summary state ${esc(job?.state||'not prepared')}; ${state.summary_calls} summary calls and ${state.source_effects} source tool effects.</desc>
  <defs><marker id="branch-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="6" markerHeight="6" orient="auto"><path d="M0 0L10 5L0 10z" fill="${p.accent}"/></marker></defs>
  <style>text{font-family:'Lab Sans','Lab Sans Fallback',Arial,sans-serif;fill:${p.ink}}.title{font-size:15px;font-weight:600}.small{font-size:13px;fill:${p.muted}}.eyebrow{font-size:12px;letter-spacing:.4px;fill:${p.muted}}rect{stroke:${p.line};stroke-width:1.3}.plain{fill:${p.paper}}.strong,.selected{fill:${p.region};stroke:${p.accent}}.selected{stroke-width:2}.warning{fill:${p.note}}.route{fill:none;stroke:${p.accent};stroke-width:1.4;marker-end:url(#branch-arrow)}</style>
  <rect width="1200" height="830" fill="${p.paper}" stroke="none"/>${parts.join('')}</svg>`;
}
