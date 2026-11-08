const esc=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const clip=(text,n=43)=>String(text||'').length>n?String(text).slice(0,n-1)+'…':String(text||'');
const modeLabel=mode=>mode==='steering'?'Steering':'Follow-up';
export function inputGroups(history){
  const groups=[];
  for(let i=0;i<history.length;i++){
    const entry=history[i], calls=entry.tool_calls||[];
    groups.push(calls.length?history.slice(i,i+calls.length+1):[entry]);
    i+=calls.length;
  }
  return groups;
}
export function inputFigure(state,{dark=false}={}){
  const p=dark?{paper:'#171b21',ink:'#e9ecf1',muted:'#adb5c2',line:'#7a8494',region:'#0c0f13',accent:'#8ab0ff',note:'#33270f'}
    :{paper:'#ffffff',ink:'#14171c',muted:'#4a5261',line:'#8a93a1',region:'#f4f5f7',accent:'#1a4fc4',note:'#fbf0da'};
  const parts=[],positions=new Map();
  const text=(x,y,value,kind='small')=>`<text x="${x}" y="${y}" class="${kind}">${esc(value)}</text>`;
  const card=(x,y,w,h,title,lines=[],kind='plain')=>{
    parts.push(`<g class="card"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="6" class="${kind}"/>`,text(x+15,y+25,title,'title'));
    lines.forEach((line,i)=>parts.push(text(x+15,y+49+i*21,line)));parts.push('</g>');
  };
  const route=(d,queued=false)=>parts.push(`<path class="route${queued?' queued':''}" d="${d}"/>`);
  parts.push(text(35,29,`INPUT DELIVERY / ${state.case_title||'Steering and follow-up'}`,'eyebrow'));
  parts.push(text(35,67,`Epoch ${state.active_epoch??'idle'} · ${state.requests.length} scripted requests started · ${state.effects.length} fixture effects`,'title'));
  parts.push(text(650,67,'Dashed: waiting · solid: claimed or saved'));
  parts.push(text(35,111,'DURABLE ADMISSION','eyebrow'),text(430,111,'TWO DELIVERY POINTS','eyebrow'),text(825,111,'SAVED CONVERSATION','eyebrow'));
  for(const [i,item] of state.inputs.entries()){
    const y=130+i*118;
    card(35,y,330,98,`${item.request} · ${item.state}`,[`${modeLabel(item.mode)} · input ${item.id}`,clip(item.prompt)],
      item.state==='cancelled'?'warning':item.state==='selected'||item.state==='delivered'?'strong':'plain');
    if(item.state!=='cancelled'){
      const target=item.mode==='steering'?200:385, lane=item.mode==='steering'?390:405;
      route(`M 365 ${y+49} H ${lane} V ${target} H 419`,item.state==='queued');
    }
  }
  card(420,130,340,150,'Request boundary',['Finish any pending tool batch.','Select one steering input.','Then build the next request.'],'strong');
  card(420,315,340,150,'Idle boundary',['Start when no task is active.','Or commit a valid final answer.',
    'Steering first; otherwise one follow-up.','Keep the same activation budget.'],'strong');
  card(420,505,340,150,'Observed request inputs',state.requests.length?state.requests.map((r,i)=>`${i+1} · ${clip(r,37)}`):['No model invocation has started.']);
  for(const [i,group] of inputGroups(state.history).entries()){
    const first=group[0], y=130+i*78;
    const type=first.role==='input'?`${modeLabel(first.mode)} · ${first.request_id}`:first.tool_calls?.length?'Whole tool batch':'Assistant answer';
    const value=first.tool_calls?.length?`${first.tool_calls.length} calls + ${group.length-1} checked results`:clip(first.content,43);
    card(825,y,340,65,type,[value],first.role==='input'?'strong':'plain');
    if(first.role==='input')positions.set(first.mode,y+32);
    if(i)route(`M 995 ${y-13} V ${y-1}`);
  }
  if(!state.history.length)card(825,130,340,90,'No input receipt saved',['A selected input may still be waiting','for its history transaction.']);
  if(positions.has('steering'))route(`M 760 200 H 790 V ${positions.get('steering')} H 824`);
  if(positions.has('follow_up'))route(`M 760 385 H 805 V ${positions.get('follow_up')} H 824`);
  card(35,690,1130,75,state.pending_tools.length?'Pending tool checkpoint: '+state.pending_tools.join(' + '):'No unpublished tool batch',[
    state.pending_tools.length?'Partial execution stays in the tool journal. Complete history never contains half a tool batch.'
      :'Input receipts are typed user work. Their queue identity is stripped from provider messages.'
  ],state.pending_tools.length?'warning':'plain');
  const description=String(state.explanation).match(/.{1,143}(?:\s|$)/g)||[state.explanation];
  card(35,790,1130,100,state.action,description.slice(0,2).map(x=>x.trim()),'warning');
  parts.push(text(35,919,'OFFLINE PUBLIC RUNTIME SNAPSHOT · AUTHORED MODEL REPLIES · REAL SQLITE RECEIPTS · NO BROWSER MODEL OR TOOL EXECUTION','eyebrow'));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="935" viewBox="0 0 1200 935" role="img" aria-labelledby="input-title input-desc">
    <title id="input-title">${esc(state.case_title||'Steering and follow-up delivery')}</title><desc id="input-desc">${esc(state.action+'. '+state.explanation)}</desc>
    <defs><marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="${p.line}"/></marker></defs>
    <style>text{font:14px 'Lab Sans','Lab Sans Fallback',Arial,sans-serif;fill:${p.ink}}.title{font-weight:600}.small{font-size:13px;fill:${p.muted}}.eyebrow{font-size:11px;letter-spacing:.4px;fill:${p.muted}}rect{fill:${p.paper};stroke:${p.line}}rect.strong{fill:${p.region};stroke:${p.accent}}rect.warning{fill:${p.note}}.route{fill:none;stroke:${p.line};stroke-width:1.3;marker-end:url(#arrow)}.queued{stroke-dasharray:4 4}</style>
    <rect width="1200" height="935" rx="4" fill="${p.paper}"/>${parts.join('')}</svg>`;
}
