import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {parseImages,roundEven,pose,makeView,dominates,frontIndices,enumerate,SETTINGS} from '../docs/selection/core.mjs';

test('COLMAP rejects truncated records',()=>{
  assert.throws(()=>parseImages(new ArrayBuffer(3)),/Truncated/);
  const b=new ArrayBuffer(8);new DataView(b).setBigUint64(0,1n,true);
  assert.throws(()=>parseImages(b),/Truncated/);
});
test('COLMAP fixture preserves pose, name, keypoint and int64 identifier',()=>{
  const name=new TextEncoder().encode('a.png\0'),b=new ArrayBuffer(8+4+56+4+name.length+8+24),d=new DataView(b);let p=0;
  const put=(kind,size,v)=>{d[kind](p,v,true);p+=size;};
  put('setBigUint64',8,1n);put('setInt32',4,7);
  for(const x of [1,0,0,0,2,3,4])put('setFloat64',8,x);
  put('setInt32',4,1);new Uint8Array(b,p,name.length).set(name);p+=name.length;
  put('setBigUint64',8,1n);put('setFloat64',8,1.5);put('setFloat64',8,2.5);put('setBigInt64',8,9007199254740993n);
  const [image]=parseImages(b);assert.equal(image.name,'a.png');assert.equal(image.keypoints[0][2],9007199254740993n);
  assert.deepEqual(pose(image.q,image.t),{centre:[-2,-3,-4],direction:[0,0,1]});
});
test('SfM keypoints use ties-to-even sampling',()=>{
  assert.deepEqual([-.5,-1.5,.5,1.5,2.5,3.5].map(roundEven),[0,-2,0,2,2,4]);
});
test('mask geometry and membership are derived from pixels',()=>{
  const pixels=new Uint8ClampedArray(4*4*4);pixels.set([255,255,255,255],(1*4+2)*4);
  const view=makeView({name:'a',q:[1,0,0,0],t:[0,0,0],keypoints:[[1.5,1,42n],[1,1,-1n]]},pixels,4,4,
    {...SETTINGS,minCoverage:0,maxCoverage:1,minMargin:0,maxBox:1});
  assert.equal(view.coverage,1/16);assert.equal(view.margin,1/4);assert.equal(view.boxW,1/4);
  assert.equal(view.touch,0);assert.equal(view.eligible,true);assert.deepEqual(view.pointIds,['42']);
});
test('Pareto dominance requires at least one strict improvement',()=>{
  assert(!dominates([1,1],[1,1]));assert(dominates([1,1],[0,1]));assert(!dominates([1,0],[0,1]));
  assert.deepEqual(frontIndices([[1,0],[0,1],[.5,.5],[0,0],[1,0]]),[0,1,2,4]);
});
test('too few eligible views produce an actionable error',()=>{
  assert.throws(()=>enumerate([]),/need three/);
});
test('JavaScript scoring agrees with unchanged Python selector on roses',()=>{
  const reference=JSON.parse(fs.readFileSync(new URL('../build/pilot/reference.json',import.meta.url)));
  const actual=enumerate(reference.views);
  assert.deepEqual(actual.pool,reference.pool);assert.deepEqual(actual.subsets,reference.subsets);
  for(const key of ['raw','normalized'])for(let i=0;i<actual[key].length;i++)for(let j=0;j<4;j++)
    assert(Math.abs(actual[key][i][j]-reference[key][i][j])<1e-9,`${key} ${i},${j}`);
  assert.deepEqual(frontIndices(actual.normalized),reference.front);
});
