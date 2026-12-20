import assert from 'node:assert/strict';
import * as T from 'three';
import {createPovRaycast} from '../frontend/pov_raycast.js';

const cast=createPovRaycast();
function sameHits(mesh,origin,direction,near=0,far=30){
  const ray=new T.Raycaster(origin,direction.clone().normalize(),near,far);
  const expected=ray.intersectObject(mesh,false),actual=[];
  cast(mesh,ray,actual);
  actual.sort((a,b)=>a.distance-b.distance);
  assert.equal(actual.length,expected.length);
  actual.forEach((hit,i)=>{
    assert.equal(hit.object,mesh);
    assert.equal(hit.face.materialIndex,expected[i].face.materialIndex);
    assert.ok(hit.point.distanceTo(expected[i].point)<1e-5);
    assert.ok(hit.face.normal.distanceTo(expected[i].face.normal)<1e-5);
  });
  return actual;
}
const geometry=new T.BoxGeometry(5,3,2,12,8,6);
const materials=Array.from({length:6},()=>new T.MeshBasicMaterial({side:T.DoubleSide}));
const mesh=new T.Mesh(geometry,materials);
mesh.rotation.y=.4;mesh.scale.set(1.4,.7,1.8);mesh.updateMatrixWorld();
const axis=new T.Vector3(0,0,-1),origin=new T.Vector3(.33,.24,5);
assert.ok(sameHits(mesh,origin,axis).length>0);
assert.equal(sameHits(mesh,origin,axis,0,.15).length,0);
geometry.setDrawRange(96,216);sameHits(mesh,origin,axis);
assert.deepEqual(geometry.drawRange,{start:96,count:216});
geometry.setDrawRange(0,Infinity);
const skinned=new T.SkinnedMesh(geometry,materials),bone=new T.Bone(),n=geometry.attributes.position.count;
geometry.setAttribute('skinIndex',new T.Uint16BufferAttribute(new Uint16Array(n*4),4));
const weights=new Float32Array(n*4);for(let i=0;i<n;i++)weights[i*4]=1;
geometry.setAttribute('skinWeight',new T.Float32BufferAttribute(weights,4));
skinned.add(bone);skinned.bind(new T.Skeleton([bone]));skinned.updateMatrixWorld();
assert.ok(sameHits(skinned,origin,axis).length>0);
bone.position.x=6;skinned.updateMatrixWorld();skinned.computeBoundingBox();skinned.computeBoundingSphere();
assert.equal(sameHits(skinned,origin,axis).length,0);
assert.ok(sameHits(skinned,origin.clone().add(new T.Vector3(6,0,0)),axis).length>0);
const other=new T.Mesh(geometry.toNonIndexed(),materials);
assert.ok(sameHits(other,origin,axis).length>0);
const instances=new T.InstancedMesh(geometry,materials,1);
assert.ok(sameHits(instances,origin,axis).length>0);
console.log('PASS movement raycast matches native solids, material groups, range, skinned pose and instances');
