import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parsePly,parseCameras,exportPly} from '../docs/cleanup/ply.mjs';
import {prepareGaussians,projectGaussian,supportsMask,voteKeep,validateAlignment,cameraFor,IDENTITY,filterGaussians} from '../docs/cleanup/geometry.mjs';
const read=path=>{const b=fs.readFileSync(new URL(path,import.meta.url));return b.buffer.slice(b.byteOffset,b.byteOffset+b.byteLength);};
test('PLY rejects unsupported/truncated formats and missing Gaussian fields',()=>{
  assert.throws(()=>parsePly(new ArrayBuffer(2)),/Invalid PLY/);
  assert.throws(()=>parsePly(new TextEncoder().encode('ply\nformat ascii 1.0\nend_header\n').buffer),/little-endian/);
  assert.throws(()=>parsePly(new TextEncoder().encode('ply\nformat binary_little_endian 1.0\nelement vertex 1\nproperty float x\nend_header\n').buffer),/truncated/);
});
test('cameras and alignment require supported calibrated geometry',()=>{
  assert.throws(()=>parseCameras(new ArrayBuffer(4)),/Truncated/);
  assert.deepEqual(validateAlignment(IDENTITY),IDENTITY);
  assert.throws(()=>validateAlignment([1,2]),/4×4/);
  assert.throws(()=>validateAlignment(IDENTITY.map((x,i)=>i===0?2:x)),/uniform/);
  const reflected=[...IDENTITY];reflected[0]=-1;assert.throws(()=>validateAlignment(reflected),/reflection/);
  const cam=cameraFor({name:'a',q:[1,0,0,0],t:[1,2,3]},{width:100,height:100,fx:100,fy:100,cx:50,cy:50});
  assert.deepEqual(cam.t,[1,2,3]);assert.deepEqual(cam.R,[1,0,0,0,1,0,0,0,1]);
});
test('projection enforces depth, opacity, covariance and center-mask support',()=>{
  const g={means:new Float64Array([0,0,2]),covariances:new Float64Array([.01,0,0,.01,0,.01]),opacities:new Float64Array([.8])};
  const camera={R:[1,0,0,0,1,0,0,0,1],t:[0,0,0],fx:100,fy:100,cx:50,cy:50,width:100,height:100};
  const p=projectGaussian(g,0,camera);assert.equal(p.u,50);assert.equal(p.v,50);assert.equal(p.rx,17);
  const mask={width:100,height:100,data:new Uint8Array(10000)};mask.data[5050]=1;assert(supportsMask(p,mask));
  assert(!supportsMask({...p,u:100},mask));assert(!supportsMask(null,mask));
  g.means[2]=-1;assert.equal(projectGaussian(g,0,camera),null);g.means[2]=2;g.opacities[0]=.001;assert.equal(projectGaussian(g,0,camera),null);
});
test('voting handles all thresholds without mutating support',()=>{
  const flags=[new Uint8Array([0,1,1,1]),new Uint8Array([0,0,1,1]),new Uint8Array([0,0,0,1])];
  assert.deepEqual([...voteKeep(flags,1)],[0,1,1,1]);assert.deepEqual([...voteKeep(flags,2)],[0,0,1,1]);assert.deepEqual([...voteKeep(flags,3)],[0,0,0,1]);
  assert.throws(()=>voteKeep(flags,0),/threshold/);assert.throws(()=>voteKeep([flags[0],new Uint8Array(2)]),/equal/);
});
test('full roses projection, support, votes and byte-preserving export match independent NumPy',()=>{
  const oracle=JSON.parse(fs.readFileSync(new URL('../build/cleanup/reference.json',import.meta.url)));
  const ply=parsePly(read('../assets/nfb-roses/3dgs/Rose-Orig.ply')),g=prepareGaussians(ply);
  assert.equal(g.count,oracle.count);
  for(const view of oracle.views)for(const sample of view.samples){
    const p=projectGaussian(g,sample.id,view.camera);assert.equal(Boolean(p),sample.valid,`validity ${view.name} ${sample.id}`);
    if(p){assert(Math.abs(p.u-sample.uv[0])<1e-7);assert(Math.abs(p.v-sample.uv[1])<1e-7);assert.equal(p.rx,sample.radii[0]);assert.equal(p.ry,sample.radii[1]);}
  }
  const cameras=oracle.views.map(v=>v.camera),masks=cameras.map((c,j)=>({width:c.width,height:c.height,data:new Uint8Array(read(`../build/cleanup/mask-${j}.bin`))}));
  const filtered=filterGaussians(g,cameras,masks);
  for(let j=0;j<3;j++)assert.deepEqual(filtered.support[j],new Uint8Array(read(`../build/cleanup/support-${j}.bin`)));
  assert.deepEqual(filtered.keep,new Uint8Array(read('../build/cleanup/keep.bin')));
  const output=exportPly(ply,filtered.keep),cleaned=parsePly(output);assert.equal(cleaned.count,oracle.kept);
  const source=new Uint8Array(ply.buffer),dest=new Uint8Array(output);let j=0;
  for(let i=0;i<ply.count;i++)if(filtered.keep[i]){
    assert.equal(Buffer.compare(source.subarray(ply.offset+i*ply.stride,ply.offset+(i+1)*ply.stride),dest.subarray(cleaned.offset+j*cleaned.stride,cleaned.offset+(j+1)*cleaned.stride)),0);j++;
  }
  assert.equal(j,134483);
  assert.deepEqual(ply.header.split('\n').filter(l=>l.startsWith('property')),cleaned.header.split('\n').filter(l=>l.startsWith('property')));
});
