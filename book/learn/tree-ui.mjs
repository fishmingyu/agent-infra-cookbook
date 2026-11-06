import {treeFigure} from './tree-model.mjs';
const byId=id=>document.getElementById(id);
let fixture=null, exploring=false, guess=null;
const selected=()=>fixture?.cases.find(c=>c.key===byId('scenario').value);
const state=()=>selected().frames[+byId('stage').value];
function reset(){exploring=false;guess=null;byId('stage').value=0;byId('feedback').textContent='';render();}
function render(){
  if(!fixture)return;
  const current=selected(), frame=state(), count=current.frames.length;
  byId('condition').textContent=current.intro;
  byId('decision-question').textContent=current.question;
  byId('stage').max=count-1;
  byId('stage').disabled=!exploring;
  byId('back').disabled=!exploring||+byId('stage').value===0;
  byId('next').disabled=!exploring||+byId('stage').value===count-1;
  byId('run').disabled=!document.querySelector('input[name="guess"]:checked');
  byId('step-name').textContent=frame.action;
  byId('diagram').innerHTML=treeFigure(frame,{dark:matchMedia('(prefers-color-scheme:dark)').matches});
  byId('explanation').textContent=frame.explanation;
  byId('calls').textContent=frame.requests.length;
  byId('effects').textContent=frame.effects.length;
  byId('occupied').textContent=frame.slots.filter(s=>s.state!=='released').length;
  byId('evidence').textContent=JSON.stringify(frame,null,2);
  byId('feedback').textContent=exploring&&guess?(guess===current.outcome?'Correct. ':'Revisit the boundary. ')+current.feedback:'';
}
function start(prediction){exploring=true;guess=prediction?document.querySelector('input[name="guess"]:checked')?.value:null;
  byId('stage').value=prediction?selected().frames.length-1:0;render();}
byId('prediction').addEventListener('change',reset);
byId('scenario').addEventListener('change',()=>{for(const radio of document.querySelectorAll('input[name="guess"]'))radio.checked=false;reset();});
byId('run').addEventListener('click',()=>start(true));byId('skip').addEventListener('click',()=>start(false));
byId('stage').addEventListener('input',render);
byId('back').addEventListener('click',()=>{byId('stage').value=Math.max(0,+byId('stage').value-1);render();});
byId('next').addEventListener('click',()=>{byId('stage').value=Math.min(selected().frames.length-1,+byId('stage').value+1);render();});
matchMedia('(prefers-color-scheme:dark)').addEventListener('change',render);
byId('debug').addEventListener('click',event=>{const button=event.target.closest('button[data-line]');if(!button)return;
  for(const line of byId('debug').querySelectorAll('button'))line.setAttribute('aria-pressed',String(line===button));
  byId('debug-feedback').textContent=button.dataset.line==='1'?'This is the first unsupported step. Resolving a name locates a member; cancellation still needs the actual caller’s ancestor authority.'
    :button.dataset.line==='0'?'Resolving the stable member identity is correct. Inspect the next step.':'Closing a peer without authority is also wrong; find the earlier step that invented that authority.';});
byId('download').addEventListener('click',()=>{const url=URL.createObjectURL(new Blob([treeFigure(state(),{dark:matchMedia('(prefers-color-scheme:dark)').matches})],{type:'image/svg+xml'}));
  const link=document.createElement('a');link.href=url;link.download='child-tree.svg';link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);});
try{
  const response=await fetch('./tree-fixture.json');if(!response.ok)throw new Error('fixture unavailable');
  const data=await response.json();
  if(data.version!==1||!Array.isArray(data.cases)||!data.cases.length||data.cases.some(c=>!c.key||!c.frames?.length))throw new Error('invalid fixture');
  fixture=data;
  for(const current of fixture.cases){const option=document.createElement('option');option.value=current.key;option.textContent=current.title;byId('scenario').append(option);}
  byId('scenario').disabled=false;byId('skip').disabled=false;byId('download').disabled=false;render();
}catch(error){
  fixture=null;
  for(const id of ['scenario','run','skip','stage','back','next','download'])byId(id).disabled=true;
  byId('diagram').replaceChildren();byId('evidence').textContent='';byId('step-name').textContent='Replay unavailable';
  for(const id of ['calls','effects','occupied'])byId(id).textContent='—';
  byId('load-error').textContent='The offline replay could not load. Reload this page to try again; no result has been inferred.';
}
