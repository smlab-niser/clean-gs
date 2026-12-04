// Regression checks for om's weighted Chebyshev selector.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {chooseSubset} from '../docs/selection/om.mjs';

test('changing weights changes the preferred trade-off',()=>{
  const rows=[[1,0,1,1],[.6,.6,1,1]];
  assert.equal(chooseSubset(rows,[0,1],[.8,.2,0,0]),0);
  assert.equal(chooseSubset(rows,[0,1],[.2,.8,0,0]),1);
});
test('return the row index and keep front order on equal distances',()=>{
  const rows=[[0,0,0,0],[.5,.5,.5,.5],[.5,.5,.5,.5]];
  assert.equal(chooseSubset(rows,[2,1],[1,1,1,1]),2);
});
test('input arrays are not mutated; multiplying weights preserves the choice',()=>{
  const rows=Object.freeze([Object.freeze([1,0,1,1]),Object.freeze([.6,.6,1,1])]);
  const front=Object.freeze([0,1]),weights=Object.freeze([80,20,0,0]);
  assert.equal(chooseSubset(rows,front,weights),0);
});
test('roses choice matches the Python oracle',()=>{
  const ref=JSON.parse(fs.readFileSync(new URL('../build/pilot/reference.json',import.meta.url)));
  assert.equal(chooseSubset(ref.normalized,ref.front,ref.weights),ref.chosen);
});
