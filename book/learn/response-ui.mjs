import {responseFigure} from './response-model.mjs';
const $=id=>document.getElementById(id);
let fixture,current,index=0,unlocked=false;
const buttons=['run','skip','back','next','download'];
function reset(){index=0;unlocked=false;$('stage').disabled=true;$('run').disabled=true;$('feedback').textContent='';
  for(const radio of document.querySelectorAll('input[name="prediction"]'))radio.checked=false;
  $('decision-question').textContent=current.question;render();}
function render(){
  const frame=current.frames[index];$('stage').max=String(current.frames.length-1);$('stage').value=String(index);
  $('step').textContent=`${index+1} / ${current.frames.length}`;$('diagram').innerHTML=responseFigure(current,frame);
  $('evidence').textContent=JSON.stringify(frame,null,2);$('calls').textContent=String(frame.calls);
  $('history').textContent=String(frame.history.length);$('effects').textContent=String(frame.effects);
  $('back').disabled=!unlocked||index===0;$('next').disabled=!unlocked||index===current.frames.length-1;
  $('download').disabled=!unlocked;
}
function unlock(){unlocked=true;$('stage').disabled=false;render()}
$('scenario').addEventListener('change',()=>{current=fixture.cases.find(c=>c.key===$('scenario').value);reset()});
for(const radio of document.querySelectorAll('input[name="prediction"]'))radio.addEventListener('change',()=>{
  $('feedback').textContent='';index=0;unlocked=false;$('stage').disabled=true;$('run').disabled=false;render();
});
$('run').addEventListener('click',()=>{const value=document.querySelector('input[name="prediction"]:checked')?.value;
  if(!value)return;$('feedback').textContent=value===current.answer?
    'Correct. Inspect the evidence that supports that action. Reusing an HTTP error preserves the error.':
    'Revisit the boundary. A complete response, an allowed tool effect and a settled allowance require separate evidence.';
  unlock();
});
$('skip').addEventListener('click',unlock);$('back').addEventListener('click',()=>{index--;render()});
$('next').addEventListener('click',()=>{index++;render()});$('stage').addEventListener('input',()=>{index=Number($('stage').value);render()});
$('download').addEventListener('click',()=>{const url=URL.createObjectURL(new Blob([responseFigure(current,current.frames[index])],{type:'image/svg+xml'}));
  const a=document.createElement('a');a.href=url;a.download=`response-${current.key}-${index}.svg`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
});
for(const button of document.querySelectorAll('#debug button'))button.addEventListener('click',()=>{
  $('debug-feedback').textContent=button.dataset.line==='1'?'Correct. Response capture and allowance accounting commit independently.':
    'That step preserves the boundary. A saved output alone cannot establish token settlement.';
});
try{const response=await fetch('response-fixture.json');if(!response.ok)throw new Error(`HTTP ${response.status}`);
  fixture=await response.json();if(fixture.version!==1||!fixture.cases?.length)throw new Error('Invalid fixture');
  for(const item of fixture.cases){const option=document.createElement('option');option.value=item.key;option.textContent=item.title;$('scenario').append(option)}
  current=fixture.cases[0];$('scenario').disabled=false;$('prediction').disabled=false;$('skip').disabled=false;reset();
}catch(error){for(const id of buttons)$(id).disabled=true;$('stage').disabled=true;$('diagram').replaceChildren();
  $('evidence').textContent='';$('load-error').textContent='The recorded evidence could not load. Reload to retry.';}
