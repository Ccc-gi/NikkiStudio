import assert from 'node:assert/strict';
import * as T from 'three';
import {installInstancePasses,InstanceDrawLists} from '../frontend/instance_passes.js';
const mesh=new T.InstancedMesh(new T.BoxGeometry(),new T.MeshStandardMaterial(),5);
let before=0,after=0;mesh.onBeforeShadow=function(){before++;assert.equal(this.count,5);};mesh.onAfterShadow=function(){after++;assert.equal(this.count,5);};
const passes=installInstancePasses(mesh);passes.set(2,5);const version=mesh.instanceMatrix.version;
for(let group=0;group<2;group++){mesh.onBeforeShadow();assert.equal(mesh.count,5);mesh.onAfterShadow();assert.equal(mesh.count,2);}
assert.equal(before,2);assert.equal(after,2);assert.equal(mesh.instanceMatrix.version,version);
passes.set(0,3);assert.ok(mesh.visible);assert.equal(mesh.count,0);
mesh.onBeforeShadow=function(){throw Error('test');}; // Independent meshes test failure cleanup below.
const failing=new T.InstancedMesh(mesh.geometry,mesh.material,5);failing.onBeforeShadow=()=>{throw Error('test');};const fail=installInstancePasses(failing);fail.set(1,5);
assert.throws(()=>failing.onBeforeShadow());assert.equal(failing.count,1);
passes.set(0,0);assert.equal(mesh.visible,false);
const lists=new InstanceDrawLists();
for(const separate of [true,false]){
  lists.reset(1,separate);
  for(let i=0;i<5;i++)lists.add(i,0,[2,4].includes(i),[0,2,3].includes(i));
  assert.equal(lists.finish(),separate?2:4);
  assert.deepEqual(lists.levels[0],separate?[2,4,0,3]:[0,2,3,4]);
}
lists.reset(2,true);
lists.add(0,1,true,true);lists.add(1,0,true,true);lists.add(2,0,false,true);
assert.equal(lists.finish(),1);assert.deepEqual(lists.levels,[[1,0,2],[0]]);
console.log('PASS main-prefix/shadow range hooks, material groups, exception restoration and stable logical list ordering');
