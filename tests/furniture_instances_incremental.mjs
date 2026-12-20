import assert from 'node:assert/strict';
import * as T from 'three';
import {FurnitureInstances} from '../frontend/furniture_instances.js';
import {FurniturePicking} from '../frontend/furniture_picking.js';
import {registerNativeLevel} from '../frontend/native_lod.js';
import {StaticSceneGroup} from '../frontend/static_scene_group.js';

const scene=new T.Scene(),group=new StaticSceneGroup();scene.add(group);
const mat=new T.MeshStandardMaterial({name:'lod'}),other=new T.MeshStandardMaterial({name:'other'});
const high=new T.SphereGeometry(1,24,16),low=new T.SphereGeometry(1,8,4),geometryB=new T.BoxGeometry();
assert.ok(registerNativeLevel(new T.Mesh(high,mat),new T.Mesh(low,mat)));
function make(geometry,material,x){const owner=new T.Group(),mesh=new T.Mesh(geometry,material);mesh.castShadow=true;owner.position.x=x;owner.add(mesh);group.add(owner);return owner;}
const a=Array.from({length:4},(_,i)=>make(high,mat,i*2));
const b=Array.from({length:2},(_,i)=>make(geometryB,other,12+i*2));
const c=Array.from({length:3},(_,i)=>make(high,mat,100+i*2));
b[1].visible=false;
const hidden=new T.Mesh(high,mat);hidden.visible=false;a[0].add(hidden);
const instances=new FurnitureInstances(scene);instances.rebuild(group);group.freezeWorldMatrices();instances.pool.freezeWorldMatrices();
const picking=new FurniturePicking();picking.rebuild(group,instances.ownerIndex);
const unrelated=instances.ownerIndex.get(c[0])[0].batch,unrelatedBuffer=unrelated.render.instanceMatrix,entry=picking.entries.get(c[0]);
const tint=new T.Color(.7,.2,.4);for(const {batch,index} of instances.ownerIndex.get(a[1]))batch.setColorAt(index,tint);
const affected=instances.commitOwners([a[0]],()=>{
  assert.equal(a[0].children[0].visible,true,'source restored before mutation');
  assert.equal(hidden.visible,false,'intrinsically hidden source stays hidden');
  const mesh=a[0].children[0];mesh.geometry=geometryB;mesh.material=other;
});
picking.rebuildOwners(affected,instances.ownerIndex);
assert.equal(instances.ownerIndex.get(c[0])[0].batch,unrelated);
assert.equal(unrelated.render.instanceMatrix,unrelatedBuffer);
assert.equal(picking.entries.get(c[0]),entry);
assert.equal(instances.ownerIndex.get(a[1]).length,2,'old bucket retains all native LOD levels');
assert.equal(instances.ownerIndex.get(a[0]).length,1,'new bucket merged with formerly unbatched items');
assert.equal(instances.ownerIndex.get(b[0])[0].batch.items.length,3);
assert.ok(affected.has(a[1])&&affected.has(b[0]));
assert.equal(hidden.visible,false);
assert.equal(a[1].children[0].visible,false);
const old=instances.ownerIndex.get(a[1]);
assert.ok(old[0].batch.render.castShadow);assert.equal(old[1].batch.render.castShadow,false);
assert.deepEqual(Array.from(old[0].batch.colours.slice(old[0].index*3,old[0].index*3+3)).map(v=>+v.toFixed(2)),[.7,.2,.4]);
assert.equal(instances.ownerIndex.get(b[1])[0].item.shown,false,'hidden owner is not drawn');
assert.ok(instances.pool.worldMatricesFrozen);assert.deepEqual(old[0].batch.render.matrixWorld.elements,instances.pool.matrixWorld.elements);
const ray=new T.Raycaster(new T.Vector3(0,0,5),new T.Vector3(0,0,-1));
assert.equal(picking.intersect(ray)?.owner,a[0]);
const batched=instances.ownerIndex.get(a[0])[0].batch;assert.equal(instances.owner({object:batched.render,instanceId:batched.toPacked[0]},group),a[0]);
// Rendering skips fully instanced owners but leaves the original hierarchy
// and picking intact. Throwing from the renderer must also restore it.
const documentOrder=group.children;
assert.throws(()=>picking.withDrawOwners(()=>{
  assert.ok(!group.children.includes(a[1]));
  assert.ok(group.children.includes(a[0]),'additional unbatched child stays reachable');
  assert.equal(a[1].parent,group);
  assert.ok(picking.entries.has(a[1]));
  throw Error('simulated render failure');
}),/simulated render failure/);
assert.equal(group.children,documentOrder);
const points=new T.Points(geometryB);a[1].add(points);
picking.rebuildOwners([a[1]],instances.ownerIndex);
picking.withDrawOwners(()=>assert.ok(group.children.includes(a[1]),'topology changes refresh the draw list'));
a[1].remove(points);
// Dropping below three restores all source meshes. Mutation failures also leave coherent batches.
assert.throws(()=>instances.commitOwners([a[1]],()=>{a[1].children[0].material=other;throw Error('failure');}),/failure/);
assert.equal(a[2].children[0].visible,true);assert.equal(a[3].children[0].visible,true);
assert.equal(instances.ownerIndex.has(a[2]),false);
instances.clear();assert.equal(a[0].children[0].visible,true);assert.equal(hidden.visible,false);
console.log('PASS incremental bucket split/merge, shared owners, hidden meshes, tint, LOD/shadow, picking, frozen matrices and failure recovery');
