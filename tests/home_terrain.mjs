import assert from 'node:assert/strict';
import * as T from 'three';
globalThis.fetch=async()=>new Response(JSON.stringify({configs:{},materials:{}}),{status:200});
const {centralGround,bendSplineGeometry}=await import('../frontend/home_scene.js');
const ground=centralGround([[0,0],[10,0],[10,10],[0,10]],new T.MeshStandardMaterial(),[[5,5,4]]);
assert.ok(ground,'terrain is built from a closed garden outline');
const p=ground.geometry.attributes.position;
let high=0,edge=0;
for(let i=0;i<p.count;i++){
  high=Math.max(high,p.getY(i));
  if(p.getX(i)===0||p.getX(i)===10||p.getZ(i)===0||p.getZ(i)===10)edge=Math.max(edge,p.getY(i));
}
assert.ok(high>3,'interior follows the height cues');
assert.ok(edge<0.03,'the boundary returns smoothly to the surrounding ground');
assert.equal(centralGround([],new T.MeshStandardMaterial()),null);
const fence=new T.BufferGeometry();fence.setAttribute('position',new T.Float32BufferAttribute([0,0,0,1,0,0,1,1,0],3));
const params={StartPos:{X:100,Y:200,Z:300},EndPos:{X:500,Y:200,Z:300},StartTangent:{X:400,Y:0,Z:0},EndTangent:{X:400,Y:0,Z:0}};
const bent=bendSplineGeometry(fence,new T.Matrix4(),params).attributes.position;
assert.deepEqual([bent.getX(0),bent.getY(0),bent.getZ(0)],[1,3,2]);
assert.deepEqual([bent.getX(1),bent.getY(1),bent.getZ(1)],[5,3,2]);
console.log('central terrain geometry ok');
