import assert from 'node:assert/strict';
import * as T from 'three';
import {FurniturePicking} from '../frontend/furniture_picking.js';
import {FurnitureInstances} from '../frontend/furniture_instances.js';

const scene=new T.Scene(),group=new T.Group();scene.add(group);
const geometry=new T.BoxGeometry(1,2,1),material=new T.MeshBasicMaterial();
for(let z=0;z<12;z++)for(let x=0;x<20;x++){
  const owner=new T.Group(),part=new T.Group(),mesh=new T.Mesh(geometry,material);
  owner.position.set(x*3,0,-z*3);owner.userData.instance=group.children.length;
  part.rotation.z=.17;part.add(mesh);owner.add(part);group.add(owner);
}
const batches=new FurnitureInstances(scene);batches.rebuild(group);scene.updateMatrixWorld(true);
const picking=new FurniturePicking();picking.rebuild(group,batches.ownerIndex);
const ray=new T.Raycaster();
function legacy(){return ray.intersectObjects([...group.children,...batches.pool.children],true).find(h=>batches.owner(h,group));}
function compare(){
  const a=legacy(),b=picking.intersect(ray);
  assert.equal(b?.owner?.userData.instance??null,a?batches.owner(a,group)?.userData.instance??null:null);
  if(a){assert.ok(Math.abs(a.distance-b.distance)<1e-5);assert.ok(a.point.distanceTo(b.point)<1e-5);}
}
for(const owner of group.children){ray.set(owner.position.clone().add(new T.Vector3(.1,12,10)),new T.Vector3(0,-12,-10).normalize());compare();}
assert.ok(picking.metrics.tested<group.children.length/10,'broad phase skips unrelated triangles');
const owner=group.children[17];owner.position.y=4;owner.scale.set(-2,1,2);batches.syncOwners([owner]);picking.updateOwners([owner]);
ray.set(owner.position.clone().add(new T.Vector3(0,10,0)),new T.Vector3(0,-1,0));compare();
owner.visible=false;compare();owner.visible=true;
owner.children[0].visible=false;batches.syncOwners([owner]);compare();owner.children[0].visible=true;batches.syncOwners([owner]);
owner.visible=false;group.remove(owner);batches.syncOwners([owner]);compare();group.add(owner);owner.visible=true;batches.syncOwners([owner]);compare();
// A ray starting inside a large bound must not sort by its exit distance.
ray.set(owner.position.clone(),new T.Vector3(1,0,0));compare();
ray.near=10;ray.far=20;compare();ray.near=0;ray.far=Infinity;
// Placement can reject the first surface and continue to a farther furniture.
ray.set(new T.Vector3(0,10,10),new T.Vector3(0,-10,-10).normalize());
const first=picking.intersect(ray),next=picking.intersect(ray,(_hit,candidate)=>candidate!==first.owner);
assert.notEqual(next?.owner,first.owner);
// Non-batched meshes and late grass tiles use the same logical furniture path.
batches.clear();picking.rebuild(group,batches.ownerIndex);compare();
const grass=new T.InstancedMesh(geometry,material,1);grass.userData.isHomeGrass=true;grass.raycast=()=>{throw Error('grass must not be picked');};group.children[0].add(grass);
picking.rebuild(group,batches.ownerIndex);picking.intersect(ray);
group.visible=false;assert.equal(picking.intersect(ray),null);
picking.clear();assert.equal(picking.intersect(ray),null);
console.log('PASS: indexed picking matches batch owners/points, transforms, visibility, removal, ray limits and placement filtering');
