const xml=value=>String(value).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
function textLines(text,limit=31){
  const words=String(text).split(/\s+/),result=[];let line='';
  for(const word of words){if(line&&(line+' '+word).length>limit){result.push(line);line=word}else line+=(line?' ':'')+word}
  if(line)result.push(line);return result;
}
function label(x,y,text,cls='small',limit=31){return textLines(text,limit).map((line,i)=>`<text x="${x}" y="${y+i*20}" class="${cls}">${xml(line)}</text>`).join('')}
function card(x,y,w,h,title,lines,cls=''){
  return `<g class="card"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="7" class="${cls}"/>${label(x+15,y+27,title,'title',36)}${lines.map((line,i)=>label(x+15,y+57+i*42,line)).join('')}</g>`;
}
export function captureGate(record){
  if(!record?.complete||record.overflow)return 'Hold incomplete evidence';
  if(!['closed','recovered'].includes(record.state))return 'Stop and reconcile the owner';
  return 'Require the exact request';
}
export function responseFigure(scenario,frame){
  if(frame.attempts.length>2)throw new Error('This authored lesson supports at most two physical attempts.');
  const a=frame.attempts[0], budget=frame.budget;
  let out=`<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="1000" viewBox="0 0 1200 1000" role="img" aria-labelledby="response-title response-desc">
  <title id="response-title">${xml(scenario.title)}</title><desc id="response-desc">${xml(frame.note)} Public offline records; authored replies; no live performance claims.</desc>
  <defs><marker id="flow-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M 0 0 L 10 5 L 0 10 z" fill="var(--muted,#4a5261)"/></marker></defs>
  <style>text{font:14px "Lab Sans","Lab Sans Fallback",Arial,sans-serif;fill:var(--ink,#14171c)}.title{font-size:15px;font-weight:600}.small{font-size:13px;fill:var(--muted,#4a5261)}.eyebrow{font-size:11px;letter-spacing:.8px;fill:var(--muted,#4a5261)}rect{fill:var(--paper,#ffffff);stroke:var(--line-strong,#c6ccd5)}.strong{fill:var(--accent-pale,#e8eefb);stroke:var(--accent,#1a4fc4)}.warning{fill:var(--warn-pale,#fbf0da);stroke:var(--warn,#8a5300)}.muted{fill:var(--sunken,#f4f5f7)}.flow{fill:none;stroke:var(--muted,#4a5261);stroke-width:1.4;marker-end:url(#flow-arrow)}</style>
  <rect width="1200" height="1000" fill="var(--paper,#ffffff)"/><text x="35" y="33" class="eyebrow">RESPONSE EVIDENCE / ${xml(scenario.title)}</text>${label(35,67,'Capture completeness, conversation publication and accounting are separate facts.','small',120)}`;
  out+=card(35,110,245,195,'1 · Receive',[
    `${frame.calls} scripted model request${frame.calls===1?'':'s'}`,
    a?.payload_kind==='stream'?'Decoded SSE lines':a?.payload_kind==='http_error'?'HTTP error body':'Decoded response body',
    `${a?.bytes??0} committed UTF-8 bytes`]);
  out+=card(330,110,245,195,'2 · Commit evidence',[
    a?`${a.id} · revision ${a.revision}`:'No response receipt',
    a?.complete?'Complete captured payload':'Full output remains unknown',
    a?.request_digest?`Request ${a.request_digest}`:'No request captured'],a?.complete?'strong':'warning');
  out+=card(625,110,245,195,'3 · Replay gate',[
    captureGate(a),
    'No network fallback',
    'No accounting callback'],captureGate(a)==='Require the exact request'?'strong':'warning');
  out+=card(920,110,245,195,'4 · Current runtime',[
    'Parse the saved model output',
    'Check today’s tool policy',
    'Save complete history batches']);
  for(const x of [280,575,870])out+=`<path class="flow" d="M ${x} 207 H ${x+49}"/>`;
  out+=`<g class="card"><rect x="35" y="355" width="1130" height="220" rx="7"/><text x="50" y="383" class="title">Physical attempts stay separate</text><text x="50" y="406" class="small">Receipt order is shown below. Variable local callback times are omitted from this teaching fixture.</text>`;
  frame.attempts.forEach((attempt,i)=>{
    const y=438+i*66;
    out+=label(50,y,`${attempt.id} · ${attempt.payload_kind??'no output'}`,'small',26);
    out+=`<rect x="270" y="${y-18}" width="130" height="36" rx="4" class="muted"/>${label(285,y+4,'Request frozen')}`;
    const chunks=attempt.chunks.length;
    if(chunks){
      const count=Math.min(chunks,6),width=300/count;
      for(let n=0;n<count;n++)out+=`<rect x="${440+n*width}" y="${y-18}" width="${width-5}" height="36" rx="3" class="${attempt.complete?'strong':'warning'}"/>`;
      out+=label(450,y+4,`${chunks} committed SSE lines`);
    }else{
      out+=`<rect x="440" y="${y-18}" width="300" height="36" rx="4" class="${attempt.complete?'strong':'warning'}"/>${label(453,y+4,attempt.payload?'Complete body or excerpt':'No retained body')}`;
    }
    out+=label(790,y,`${attempt.state} · ${attempt.complete?'complete':'incomplete'}`,'small',43);
    out+=label(790,y+21,attempt.overflow?'Storage overflow is explicit':`Transport: ${attempt.outcome??'not settled'}`,'small',43);
  });
  out+='</g>';
  out+=card(35,620,350,170,'Allowance evidence',budget?[
    `${budget.spent} settled · ${budget.held} held`,
    `${budget.uncertain} uncertain reservations`,
    'Reading a capture settles none of these.']:['No allowance bound to this case','This panel makes no billing claim.'],'warning');
  out+=card(425,620,350,170,'Conversation publication',[
    `${frame.history.length} saved entries`,
    frame.history.join(' → ')||'No conversation entries in this case',
    `${frame.effects} observed fixture effects`]);
  out+=card(815,620,350,170,'Observed boundary',[
    frame.error?'The action was refused; inspect error':'No reported error in this frame',
    'Raw requests and output: record inspector',
    'Known output grants no tool authority.'],frame.error?'warning':'strong');
  out+=`<g class="card"><rect x="35" y="835" width="1130" height="105" rx="7" class="strong"/>${label(50,862,frame.title,'title',120)}${label(50,892,frame.note,'small',145)}</g><text x="35" y="978" class="eyebrow">PUBLIC OFFLINE RUNTIME · AUTHORED REPLIES · NO PAID REQUESTS · NO AUTOMATIC WORKFLOW OR BILLING RECOVERY</text></svg>`;
  return out;
}
