const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clip=(value,n=43)=>String(value??'').length>n?String(value).slice(0,n-1)+'…':String(value??'');
const wrap=(value,n=145)=>{
  const lines=[''];for(const word of String(value||'').split(/\s+/)){
    if(lines.at(-1).length+word.length+1>n&&lines.at(-1))lines.push('');
    lines[lines.length-1]+=(lines.at(-1)?' ':'')+word;
  }return lines;
};
export function treeFigure(state,{dark=false}={}){
  if(state.members.length>3||state.members.some(n=>n.depth>2))throw new Error('This authored figure requires its reviewer/checker fixture topology.');
  const p=dark?{paper:'#20241f',ink:'#e8ebe2',muted:'#b4bca9',line:'#6b795f',region:'#303b2c',accent:'#b8ce9e',note:'#493c2e',reply:'#d5ba91'}
    :{paper:'#fffefa',ink:'#28312a',muted:'#66705f',line:'#8b9b7d',region:'#eef1e8',accent:'#47623b',note:'#f8eee4',reply:'#99754c'};
  const parts=[];
  const text=(x,y,value,kind='small')=>`<text x="${x}" y="${y}" class="${kind}">${esc(value)}</text>`;
  const card=(x,y,w,h,title,lines=[],kind='plain')=>{
    parts.push(`<g class="card"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" class="${kind}"/>`,text(x+15,y+25,title,'title'));
    lines.forEach((line,i)=>parts.push(text(x+15,y+49+i*21,line)));parts.push('</g>');
  };
  const route=(d,reply=false)=>parts.push(`<path class="route${reply?' reply':''}" d="${d}"/>`);
  parts.push(text(35,29,`OWNED AGENT TREE / ${state.case_title}`,'eyebrow'));
  parts.push(text(35,67,'Solid: creation ancestry · dashed: frozen reply destination','small'));
  for(const [name,x] of [['A',35],['B',825]]){
    const results=state.deliveries.filter(d=>d.target_kind==='branch'&&d.target===name);
    const receipt=state.branch_receipts[name];
    card(x,100,340,105,`Root branch ${name} · reply target`,[
      `${results.length} known result${results.length===1?'':'s'} · ${results.filter(d=>!d.acked).length} unacknowledged`,
      `${receipt?.own||0} own receipt${receipt?.own===1?'':'s'} saved in this branch`
    ],results.length?'strong':'plain');
  }
  const receipts=state.branch_receipts[state.selected_view];
  card(430,100,340,105,`Displayed view · ${state.selected_view}`,[
    'Display selection grants no routing authority.',
    receipts?`${receipts.own} own receipts · ${receipts.inherited} inherited`:'This view cannot bind another database.'
  ],'warning');
  const active=state.slots.filter(s=>s.state!=='released');
  card(35,270,340,170,'One shared activation pool',[
    `${active.length} / ${state.capacity} unreconciled slots`,
    'The root consumes no worker slot.',
    ...state.slots.slice(-3).map(s=>clip(`${s.id} · ${s.member} · ${s.state} · r${s.revision}`,45))
  ],active.some(s=>s.state==='held')?'warning':'plain');
  const outputs=state.deliveries.flatMap(d=>[
    clip(`r${d.id} / ${d.input} → ${d.target_kind} ${d.target} · ${d.acked?'acked':'pending'}`,45),
    clip(d.answer||`${d.status}; no final answer captured`,45)
  ]);
  card(35,475,340,240,'Known destination outbox',outputs.length?outputs:['No outcome has been collected here.','Absence of a report is not completion.']);
  const nodes=[['lead',270,95],['reviewer',420,105],['reviewer/checker',590,105]];
  for(const [id,y,h] of nodes){
    const node=state.members.find(n=>n.id===id);
    if(!node){card(430,y,340,h,id==='reviewer'?'No reviewer admitted':'No checker admitted',['No member exists at this recorded point.']);continue;}
    card(430,y,340,h,node.id==='lead'?'Root identity · lead':node.id,[
      node.id==='lead'?'Both branch contexts belong to this root.':`creator: ${node.parent} · depth ${node.depth}`,
      node.id==='lead'?'One pool covers all descendant activations.':`${node.closed?'closed':'open'} · ${node.stage} · ${node.status||'no invocation'}`
    ],node.closed?'warning':'strong');
    if(node.depth)route(`M 600 ${node.depth===1?365:525} V ${y-1}`);
  }
  for(const [i,input] of state.inputs.entries()){
    const y=270+i*130;
    card(825,y,340,105,`${input.id} · ${input.member}`,[
      `requester: ${input.requester} · ${input.stage}`,
      `reply → ${input.target_kind} ${input.target}`
    ],'strong');
    if(input.target_kind==='branch'){
      const lane=input.target==='A'?810:795, level=input.target==='A'?230:220;
      const target=input.target==='A'?205:995;
      route(`M 825 ${y+53} H ${lane} V ${level} H ${target} V 206`,true);
    }else if(input.target==='reviewer'){
      route(`M 825 ${y+53} H 800 V 472 H 771`,true);
    }
  }
  const explanation=wrap(state.explanation).slice(0,2);
  if(state.error)explanation.push('Observed refusal: '+clip(state.error,137));
  card(35,780,1130,130,state.action,explanation,'warning');
  parts.push(text(35,950,'PUBLIC OFFLINE RUNTIME RECORD · AUTHORED REPLIES AND UI VIEW · CREATION, INVOCATION AND REPLY OWNERSHIP STAY DISTINCT','eyebrow'));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="970" viewBox="0 0 1200 970" role="img" aria-labelledby="tree-title tree-desc">
  <title id="tree-title">${esc(state.case_title)}</title><desc id="tree-desc">${esc(state.action+'. '+state.explanation)}</desc>
  <defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${p.line}"/></marker><marker id="reply-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${p.reply}"/></marker></defs>
  <style>text{font:14px Arial,sans-serif;fill:${p.ink}}.title{font-weight:600}.small{font-size:13px;fill:${p.muted}}.eyebrow{font-size:11px;letter-spacing:1px;fill:${p.muted}}rect{fill:${p.paper};stroke:${p.line}}rect.strong{fill:${p.region};stroke:${p.accent}}rect.warning{fill:${p.note}}.route{fill:none;stroke:${p.line};stroke-width:1.3;marker-end:url(#arrow)}.reply{stroke:${p.reply};stroke-dasharray:4 4;marker-end:url(#reply-arrow)}</style>
  <rect width="1200" height="970" rx="4" fill="${p.paper}"/>${parts.join('')}</svg>`;
}
