import {parseImages,makeView,enumerate,frontIndices,WEIGHTS} from './core.mjs';
import {chooseSubset} from './om.mjs';
import {parsePly,parseCameras,exportPly} from '../cleanup/ply.mjs';
import {IDENTITY,validateAlignment,cameraFor,prepareGaussians,filterGaussians,previewSplats} from '../cleanup/geometry.mjs';
let result,images,source,ply,gaussians,keep,cameras,alignment;
async function getBytes(source) {
  const limit=512*1024*1024;
  if(source instanceof Blob){if(source.size>limit)throw Error('Input file limit is 512 MiB.');return source.arrayBuffer();}
  const response=await fetch(source);if(!response.ok)throw Error(`Could not load dataset file (${response.status}).`);
  if(Number(response.headers.get('content-length'))>limit)throw Error('Input file limit is 512 MiB.');
  return response.arrayBuffer();
}
async function maskFor(input){
  const bitmap=await createImageBitmap(new Blob([await getBytes(input)]),{colorSpaceConversion:'none'});
  if(bitmap.width*bitmap.height>16000000){bitmap.close();throw Error('Mask limit is 16 million pixels per view.');}
  const canvas=new OffscreenCanvas(bitmap.width,bitmap.height),ctx=canvas.getContext('2d',{willReadFrequently:true});
  if(!ctx){bitmap.close();throw Error('Could not create a mask-reading canvas.');}
  ctx.drawImage(bitmap,0,0);bitmap.close();const rgba=ctx.getImageData(0,0,canvas.width,canvas.height).data;
  const data=new Uint8Array(canvas.width*canvas.height);
  for(let i=0;i<data.length;i++)data[i]=Number(Math.round(.299*rgba[i*4]+.587*rgba[i*4+1]+.114*rgba[i*4+2])>127);
  return {data,width:canvas.width,height:canvas.height};
}
async function alignedCamera(name,mode){
  if(!cameras)cameras=parseCameras(await getBytes(source.cameras));
  let transform=IDENTITY;
  if(mode==='training'){
    if(!source.alignment)throw Error('Normalized PLY coordinates need alignment.json from the training calibration. Use raw COLMAP only for an unnormalized PLY.');
    if(!alignment)alignment=validateAlignment(JSON.parse(new TextDecoder().decode(await getBytes(source.alignment))));
    transform=alignment;
  }
  const image=images.find(image=>image.name===name);
  if(!image||!cameras[image.cameraId])throw Error('Selected image has no calibrated camera.');
  return cameraFor(image,cameras[image.cameraId],transform);
}
self.onmessage=async ({data})=>{
  try {
    if(data.type==='load') {
      result=null;ply=null;gaussians=null;keep=null;cameras=null;alignment=null;source=data;
      images=parseImages(await getBytes(data.images));
      if(typeof OffscreenCanvas==='undefined')throw Error('This browser needs OffscreenCanvas support to read masks. Try a recent desktop browser.');
      const canvas=new OffscreenCanvas(1,1),ctx=canvas.getContext('2d',{willReadFrequently:true});
      if(!ctx)throw Error('Could not create a mask-reading canvas.');
      const views=[];
      for(const image of images) {
        const source=data.masks[image.name.replace(/\.[^.]+$/,'')];
        if(!source)continue;
        const bitmap=await createImageBitmap(new Blob([await getBytes(source)]),{colorSpaceConversion:'none'});
        if(bitmap.width*bitmap.height>16000000){bitmap.close();throw Error('Pilot mask limit is 16 million pixels per view.');}
        canvas.width=bitmap.width;canvas.height=bitmap.height;ctx.drawImage(bitmap,0,0);bitmap.close();
        views.push(makeView(image,ctx.getImageData(0,0,canvas.width,canvas.height).data,canvas.width,canvas.height));
        if(views.length%12===0)self.postMessage({type:'progress',message:`Reading mask ${views.length} of ${images.length}…`});
      }
      self.postMessage({type:'progress',message:'Scoring camera triples…'});
      for(const image of images)delete image.keypoints;
      result=enumerate(views);
      self.postMessage({type:'progress',message:'Finding the Pareto front…'});
      result.front=frontIndices(result.normalized);
      self.postMessage({type:'loaded',registered:images.length,matched:views.length,eligible:views.filter(v=>v.eligible).length,
        views:views.map(({pointIds,...v})=>v),...result});
    } else if(data.type==='select') {
      if(!result)throw Error('Load a dataset first.');
      const weights=data.weights??WEIGHTS;
      if(weights.length!==4 || !weights.every(w=>Number.isFinite(w)&&w>=0) || weights.reduce((a,b)=>a+b,0)<=0)throw Error('Use nonnegative weights with at least one positive value.');
      const index=chooseSubset(result.normalized,result.front,weights);
      if(!Number.isInteger(index)||!result.front.includes(index))throw Error('chooseSubset must return an index from the Pareto front.');
      self.postMessage({type:'selected',index,names:result.subsets[index],scores:result.normalized[index]});
    } else if(data.type==='update-inputs'){
      if(data.ply){source.ply=data.ply;ply=null;gaussians=null;keep=null;}
      if(data.alignment){source.alignment=data.alignment;alignment=null;keep=null;}
    } else if(data.type==='filter'){
      if(!result||!source.cameras||!source.ply)throw Error('Choose a scene folder containing a Gaussian PLY and cameras.bin to run cleanup.');
      if(!Array.isArray(data.names)||data.names.length!==3||!result.subsets.some(s=>s.every((n,i)=>n===data.names[i])))throw Error('Choose a valid three-view subset first.');
      const calibrated=await Promise.all(data.names.map(n=>alignedCamera(n,data.alignment)));
      if(!gaussians){self.postMessage({type:'progress',message:'Reading Gaussian geometry…'});ply=parsePly(await getBytes(source.ply));gaussians=prepareGaussians(ply);}
      const masks=[];
      for(const name of data.names)masks.push(await maskFor(source.masks[name.replace(/\.[^.]+$/,'')]));
      self.postMessage({type:'progress',message:`Projecting ${gaussians.count.toLocaleString()} Gaussians into three masks…`});
      const filtered=filterGaussians(gaussians,calibrated,masks,data.minViews,n=>self.postMessage({type:'progress',message:`Mask support computed for ${n} of 3 views…`}));
      keep=filtered.keep;let kept=0;const histogram=[0,0,0,0];
      for(let i=0;i<keep.length;i++){kept+=keep[i];histogram[filtered.support.reduce((s,a)=>s+a[i],0)]++;}
      self.postMessage({type:'filtered',count:ply.count,kept,removed:ply.count-kept,histogram,names:data.names,alignment:data.alignment,minViews:data.minViews});
    } else if(data.type==='preview'){
      if(!gaussians||!keep)throw Error('Run cleanup before rendering a comparison.');
      const camera=await alignedCamera(data.name,data.alignment);
      const zoom=Number(data.zoom);if(!Number.isFinite(zoom)||zoom<1||zoom>6)throw Error('Invalid preview field of view.');
      camera.fx/=zoom;camera.fy/=zoom;
      const before=previewSplats(gaussians,camera),after=previewSplats(gaussians,camera,keep);
      self.postMessage({type:'preview',before,after},[before.data.buffer,after.data.buffer]);
    } else if(data.type==='export'){
      if(!ply||!keep)throw Error('Run cleanup before downloading.');
      const buffer=exportPly(ply,keep);self.postMessage({type:'export',buffer},[buffer]);
    }
  }catch(error){self.postMessage({type:'error',message:error.message});}
};
