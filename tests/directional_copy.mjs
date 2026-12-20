import assert from 'node:assert/strict';
import * as T from 'three';
import {directionalCopyLayout} from '../frontend/directional_copy.js';
const points=[];for(let i=0;i<8;i++)points.push(new T.Vector3(i&1?2:0,i&2?3:0,i&4?4:0));
for(const [direction,axis,step] of [['front','z',4],['back','z',-4],['left','x',-2],['right','x',2],['up','y',3],['down','y',-3]]){
  const r=directionalCopyLayout(points,{direction,count:3});assert.equal(r.offsets.length,3);assert.equal(r.offsets[0][axis],step);assert.equal(r.offsets[2][axis],step*3);
}
assert.equal(directionalCopyLayout(points,{direction:'right',gap:50}).step,2.5);
assert.equal(directionalCopyLayout(points,{direction:'right',gap:-50}).step,1.5);
const q=new T.Quaternion().setFromAxisAngle(new T.Vector3(0,1,0),Math.PI/2),rotated=points.map(p=>p.clone().applyQuaternion(q));
const local=directionalCopyLayout(rotated,{quaternion:q,direction:'front'});
assert.ok(Math.abs(local.offsets[0].x-4)<1e-8);assert.ok(Math.abs(local.offsets[0].z)<1e-8);
assert.ok(Math.abs(directionalCopyLayout(rotated,{quaternion:q,space:'world',direction:'front'}).step-2)<1e-8);
for(const options of [{count:0},{count:501},{count:1.5},{count:NaN},{gap:NaN},{direction:'right',gap:-200}])assert.equal(directionalCopyLayout(points,options).offsets.length,0);
console.log('PASS directional copies: six directions, local/world rotation, face contact, positive/negative gaps and invalid inputs');
