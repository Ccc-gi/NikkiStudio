import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {unionBoundary,sampleBoundary} from '../frontend/build_boundary_geometry.js';
const square=(x,y,w)=>[[x,y],[x+w,y],[x+w,y+w],[x,y+w]];
const length=edges=>edges.reduce((s,[a,b])=>s+Math.hypot(a[0]-b[0],a[1]-b[1]),0);
assert.equal(length(unionBoundary({a:square(0,0,10),b:square(5,0,10)})),50);
assert.equal(length(unionBoundary({a:square(0,0,10),b:square(10,0,10)})),60);
assert.equal(length(unionBoundary({a:square(0,0,10),b:square(0,0,10)})),40);
assert.equal(length(unionBoundary({a:square(0,0,10),b:square(2,2,2)})),40);
assert.equal(length(unionBoundary({a:square(0,0,10),b:square(20,0,10)})),80);
assert.deepEqual(unionBoundary({}),[]);
const sampled=sampleBoundary([[[0,0],[200,0]]],(x,z)=>x*2+z,1);
assert.equal(sampled.length,12);
assert.equal(sampled[10],4.08);
const polygons=JSON.parse(execFileSync('py',['-3','-c','import json; from adapters.build_area import POLYGONS; print(json.dumps(POLYGONS))'],{encoding:'utf8'}));
const start=performance.now(),edges=unionBoundary(polygons);
assert.ok(edges.length>0);
// Every surviving segment has a partner at both ends: no broken contours.
const degree=new Map();
for(const edge of edges)for(const p of edge){const k=p.map(v=>v.toFixed(4)).join(',');degree.set(k,(degree.get(k)??0)+1);}
assert.ok([...degree.values()].every(n=>n%2===0),'maximum boundary must be closed');
assert.ok(sampleBoundary(edges,()=>0).every(Number.isFinite));
console.log(`PASS union, overlap, shared edges, height sampling and real plot closure (${edges.length} edges, ${(performance.now()-start).toFixed(0)} ms)`);
