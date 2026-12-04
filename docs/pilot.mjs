import {ComparisonViewer} from './cleanup/viewer.mjs';
const $=id=>document.getElementById(id);
$('data-info').onclick=()=>$('scene-info').showModal();
$('scene-info').addEventListener('click',event=>{
  const dialog=$('scene-info'),bounds=dialog.getBoundingClientRect();
  if(event.target===dialog&&(event.clientX<bounds.left||event.clientX>bounds.right||event.clientY<bounds.top||event.clientY>bounds.bottom))dialog.close();
});
let worker,controller,source,result,reference,generation=0,objectURLs=[],downloadURL,viewer,selectedNames,filtered,task=null,isBusy=false;
const controlled=['load','folder','select','reference','clean','download','votes','alignment','ply-file','alignment-file','preview-camera','zoom'];
function updateButtons(){
  $('clean').disabled=isBusy||!selectedNames||!source?.ply||!source?.cameras;
  $('download').disabled=isBusy||!filtered;
}
function busy(value){isBusy=value;for(const id of controlled)$(id).disabled=value;document.querySelectorAll('.weight').forEach(input=>input.disabled=value);$('cancel').hidden=!value;updateButtons();}
function invalidate(){filtered=null;$('output').hidden=true;$('cleanup-status').textContent='';updateButtons();}
function clear(){
  worker?.terminate();controller?.abort();generation++;task=null;
  objectURLs.forEach(URL.revokeObjectURL);objectURLs=[];if(downloadURL)URL.revokeObjectURL(downloadURL);downloadURL=null;
  viewer?.dispose();viewer=null;result=null;reference=null;selectedNames=null;source=null;
  $('results').hidden=true;$('reference').hidden=true;$('comparison').textContent='';delete $('comparison').dataset.parity;
  $('choice').textContent='';invalidate();busy(false);
}
function mediaURL(value){if(value instanceof Blob){const url=URL.createObjectURL(value);objectURLs.push(url);return url;}return value;}
function inspect(){
  objectURLs.forEach(URL.revokeObjectURL);objectURLs=[];
  const name=$('view').value,stem=name.replace(/\.[^.]+$/,''),view=result.views.find(v=>v.name===name);
  $('view-details').textContent=`Mask coverage ${(view.coverage*100).toFixed(1)}% · reliability ${view.a.toFixed(3)} · border contacts ${view.touch}`;
  for(const [id,value] of [['photo',source.photos[stem]],['mask',source.masks[stem]]]){
    const img=$(id);img.hidden=!value;
    if(value){img.src=mediaURL(value);img.alt=id==='photo'?`Capture ${name}`:`Target mask for ${name}`;}
    else img.removeAttribute('src');
  }
  $('mask').closest('figure').classList.toggle('mask-only',!source.photos[stem]);
  $('mask').closest('figure').querySelector('figcaption').textContent=source.photos[stem]?'Capture image and target mask':'Target mask. Capture photographs are not required for cleanup and are omitted from this sample.';
}
function highlight(index,label){
  invalidate();selectedNames=result.subsets[index];
  [...$('triples').children].forEach((tr,i)=>tr.classList.toggle('chosen',i===index));
  $('choice').textContent=`${label}: ${selectedNames.join(', ')}`;
  $('view').value=selectedNames[0];inspect();updateButtons();
}
async function compare(token){
  try{
    const response=await fetch('pilot-reference.json',{signal:controller.signal});
    if(!response.ok)throw Error('Python selection reference unavailable. Run scripts/prepare_pilot.py to enable comparison.');
    const oracle=await response.json();if(token!==generation)return;
    const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
    let maxError=0;
    if(!same(result.pool,oracle.pool)||!same(result.subsets,oracle.subsets)||!same(result.front,oracle.front))throw Error('Python comparison failed: candidate pool, triples or Pareto front differs.');
    for(const key of ['raw','normalized'])for(let i=0;i<oracle[key].length;i++)for(let j=0;j<4;j++)maxError=Math.max(maxError,Math.abs(oracle[key][i][j]-result[key][i][j]));
    if(!Number.isFinite(maxError)||maxError>1e-9)throw Error(`Python comparison failed: objective difference ${maxError}.`);
    const byName=new Map(oracle.views.map(v=>[v.name,v])),eligible=result.views.filter(v=>v.eligible);
    if(eligible.length!==oracle.eligible||result.registered!==oracle.registered)throw Error('Python comparison failed: view counts differ.');
    for(const view of eligible){const expected=byName.get(view.name);if(!expected)throw Error('Python comparison failed: eligible view differs.');for(const key of ['coverage','a','touch','margin','boxW','boxH'])if(Math.abs(view[key]-expected[key])>1e-12)throw Error(`Python comparison failed: ${key} for ${view.name}.`);}
    reference=oracle;$('reference').hidden=false;$('comparison').dataset.parity='true';
    $('comparison').textContent=`Python comparison passed: ${eligible.length} eligible views, ${oracle.subsets.length} triple scores and ${oracle.front.length} Pareto entries agree (maximum objective difference ${maxError.toExponential(2)}).`;
  }catch(error){if(token===generation){$('comparison').dataset.parity='false';$('comparison').textContent=error.message;}}
}
function render(data){
  result=data;$('results').hidden=false;task=null;busy(false);
  $('summary').textContent=`${data.registered} registered views · ${data.matched} matching masks · ${data.eligible} eligible views · ${data.pool.length} candidates · ${data.subsets.length} triples · ${data.front.length} on the Pareto front`;
  $('status').textContent='View scores computed in your browser. Select a vote threshold and run cleanup.';
  $('view').replaceChildren(...data.pool.map(name=>new Option(name,name)));
  const front=new Set(data.front);
  $('triples').replaceChildren(...data.subsets.map((names,i)=>{const row=document.createElement('tr');for(const text of [names.join(', '),...data.normalized[i].map(v=>v.toFixed(3)),front.has(i)?'Yes':'—']){const cell=document.createElement('td');cell.textContent=text;row.append(cell);}return row;}));
  $('alignment').value=source.alignment?'training':'raw';
  $('input-summary').textContent=`Gaussian PLY: ${source.ply?'available':'add a PLY below'} · calibrated cameras: ${source.cameras?'available':'missing cameras.bin'} · training transform: ${source.alignment?'available':'not supplied'}`;
  inspect();selectViews();if(source.pilot&&source.selectionReference!==false)compare(generation);
}
function preview(){
  if(!filtered)return;task='preview';busy(true);$('preview-status').textContent='Rendering original and cleaned Gaussian previews…';
  worker.postMessage({type:'preview',name:$('preview-camera').value,alignment:filtered.alignment,zoom:Number($('zoom').value)});
}
function launch(){
  worker=new Worker(new URL('selection/worker.mjs',import.meta.url),{type:'module'});task='load';
  worker.onerror=()=>{$('status').textContent='The computation worker could not run. Reload the page or try another browser.';task=null;busy(false);};
  worker.onmessage=({data})=>{
    if(data.type==='progress')$(task==='load'?'status':'cleanup-status').textContent=data.message;
    else if(data.type==='loaded')render(data);
    else if(data.type==='selected'){task=null;busy(false);highlight(data.index,'Browser selection');}
    else if(data.type==='filtered'){
      filtered=data;task=null;busy(false);$('output').hidden=false;
      $('cleanup-status').textContent=`Cleanup complete. Kept Gaussians with at least ${data.minViews} of 3 mask votes. No retraining performed.`;
      $('counts').replaceChildren(...[['Original',data.count],['Kept',data.kept],['Removed',data.removed]].map(([label,n])=>{const box=document.createElement('div'),strong=document.createElement('strong'),span=document.createElement('span');strong.textContent=n.toLocaleString();span.textContent=label;box.append(strong,span);return box;}));
      $('preview-camera').replaceChildren(...data.names.map(name=>new Option(name,name)));preview();
    }else if(data.type==='preview'){
      task=null;busy(false);
      try{if(!viewer)viewer=new ComparisonViewer($('viewer'));viewer.set(data.before,data.after);viewer.draw(Number($('split').value));$('preview-status').textContent='Drag the comparison slider. Choose another capture camera or a wider field of view.';}
      catch(error){$('preview-status').textContent=error.message;}
    }else if(data.type==='export'){
      task=null;busy(false);if(downloadURL)URL.revokeObjectURL(downloadURL);downloadURL=URL.createObjectURL(new Blob([data.buffer],{type:'application/octet-stream'}));
      const link=document.createElement('a');link.href=downloadURL;link.download='cleangs-cleaned.ply';link.click();$('cleanup-status').textContent='Cleaned PLY downloaded. Original vertex properties are preserved.';
    }else if(data.type==='error'){
      const target=task==='load'?'status':task==='preview'?'preview-status':task==='select'?'choice':'cleanup-status';$(target).textContent=data.message;task=null;busy(false);
    }
  };
  worker.postMessage({type:'load',...source});
}
$('load').onclick=async()=>{
  clear();busy(true);const token=generation;controller=new AbortController();$('status').textContent='Opening roses…';
  try{
    const response=await fetch('pilot-manifest.json',{signal:controller.signal});if(!response.ok)throw Error('Local roses sample is unavailable. Start scripts/serve_pilot.py, or open a scene folder.');
    const manifest=await response.json();if(token!==generation)return;source=manifest;
    for(const key of ['images','cameras','ply','alignment'])if(source[key])source[key]=new URL(source[key],location.href).href;
    for(const key of ['masks','photos'])source[key]=Object.fromEntries(Object.entries(source[key]).map(([n,path])=>[n,new URL(path,location.href).href]));source.pilot=true;launch();
  }catch(error){if(token===generation){$('status').textContent=error.message;busy(false);}}
};
$('folder').onchange=()=>{
  const files=[...$('folder').files];clear();if(!files.length)return;
  try{
    const one=(pattern,label)=>{const matches=files.filter(f=>pattern.test(f.webkitRelativePath));if(matches.length>1)throw Error(`Multiple ${label} files found. Choose one scene.`);return matches[0];};
    const images=one(/\/sparse\/(0\/)?images\.bin$/,'COLMAP image');if(!images)throw Error('Choose one scene folder containing sparse/0/images.bin (or sparse/images.bin).');
    if(images.size>128*1024*1024)throw Error('Pilot images.bin limit: 128 MiB.');
    source={images,masks:{},photos:{},pilot:false,cameras:one(/\/sparse\/(0\/)?cameras\.bin$/,'camera'),ply:one(/^(?!.*\/sparse\/).*\.ply$/i,'Gaussian PLY'),alignment:one(/\/alignment\.json$/,'alignment')};
    for(const f of files){const path=f.webkitRelativePath,stem=f.name.replace(/\.[^.]+$/,'');const key=/\/masks\/[^/]+\.png$/i.test(path)?'masks':/\/images\/[^/]+\.(png|jpe?g)$/i.test(path)?'photos':null;if(key){if(source[key][stem])throw Error(`Ambiguous ${key} files for ${stem}. Choose a single scene.`);source[key][stem]=f;}}
    if(!Object.keys(source.masks).length)throw Error('No PNG masks found. Put target masks in a masks/ directory.');
    busy(true);$('status').textContent='Reading local masks…';launch();
  }catch(error){$('status').textContent=error.message;busy(false);}
};
function selectViews(){
  if(!result)return;const inputs=[...document.querySelectorAll('.weight')];if(inputs.some(input=>!input.reportValidity()))return;
  const weights=inputs.map(input=>input.valueAsNumber);if(weights.every(w=>w===0)){$('choice').textContent='Give at least one objective a positive weight.';return;}
  invalidate();task='select';busy(true);$('choice').textContent='Selecting a triple…';worker.postMessage({type:'select',weights});
}
$('select').onclick=selectViews;
document.querySelectorAll('.weight').forEach(input=>input.oninput=()=>{selectedNames=null;invalidate();$('choice').textContent='Weights changed. Select three views to apply them.';});
$('reference').onclick=()=>{if(reference){document.querySelectorAll('.weight').forEach((input,i)=>input.value=String(reference.weights[i]*100));selectViews();}};
$('clean').onclick=()=>{invalidate();task='filter';busy(true);$('cleanup-status').textContent='Starting cleanup…';worker.postMessage({type:'filter',names:selectedNames,minViews:Number($('votes').value),alignment:$('alignment').value});};
$('download').onclick=()=>{task='export';busy(true);worker.postMessage({type:'export'});};
for(const id of ['votes','alignment'])$(id).onchange=invalidate;
for(const [id,key] of [['ply-file','ply'],['alignment-file','alignment']])$(id).onchange=()=>{
  if(!source||!$(id).files.length)return;source[key]=$(id).files[0];worker.postMessage({type:'update-inputs',[key]:source[key]});if(key==='alignment')$('alignment').value='training';invalidate();
  $('input-summary').textContent=`Gaussian PLY: ${source.ply?'available':'missing'} · calibrated cameras: ${source.cameras?'available':'missing'} · training transform: ${source.alignment?'available':'not supplied'}`;updateButtons();
};
$('cancel').onclick=()=>{clear();$('status').textContent='Computation cancelled. You can open a dataset again.';};
$('view').onchange=inspect;$('preview-camera').onchange=preview;$('zoom').onchange=preview;
$('split').oninput=()=>{viewer?.draw(Number($('split').value));$('divider').style.left=`${$('split').value}%`;};
$('viewer').addEventListener('preview-error',event=>$('preview-status').textContent=event.detail);
for(const id of ['photo','mask'])$(id).onerror=()=>{$(id).hidden=true;$('view-details').textContent+=' · Preview could not be loaded.';};
async function citation(){await Promise.all([['bibtex','citation.bib'],['nfb-bibtex','nfb-citation.bib']].map(async([id,path])=>{try{const response=await fetch(path);if(!response.ok)throw Error();$(id).textContent=await response.text();}catch{$(id).textContent='Citation could not be loaded. Use the BibTeX download link.';}}));}
citation();$('copy-citation').onclick=async()=>{try{await navigator.clipboard.writeText($('bibtex').textContent);$('citation-status').textContent='BibTeX copied.';}catch{$('citation-status').textContent='Clipboard unavailable. Select the citation text or download BibTeX.';}};
window.addEventListener('pagehide',()=>{worker?.terminate();controller?.abort();viewer?.dispose();objectURLs.forEach(URL.revokeObjectURL);if(downloadURL)URL.revokeObjectURL(downloadURL);});
