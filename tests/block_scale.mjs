import assert from 'node:assert/strict';
import * as T from 'three';
import {blockScaleAxes,saveScaleToScene,sceneScaleToSave,legacyBlockPatches} from '../frontend/block_scale.js';
import {furnitureModelRotationToScene,saveRotationToScene} from '../frontend/unreal_transform.js';
import {SaveDocument} from '../frontend/save_document.js';
import {prepareGameSave} from '../frontend/game_save.js';

const id=1170000554, scale={x:1.181667,y:.975,z:.725};
for(const type of [1170000553,...Array.from({length:12},(_,i)=>id+i),1170000566,1170001188]){
  const scene=saveScaleToScene(String(type),scale);
  assert.deepEqual(scene,type>=id&&type<=1170000565?[.975,.725,1.181667]:[1.181667,.725,.975]);
  assert.deepEqual(sceneScaleToSave(type,new T.Vector3(...scene)),scale);
}
assert.deepEqual(saveScaleToScene(id,{x:.9,y:.9,z:1.2}),[.9,1.2,.9]);
assert.deepEqual(sceneScaleToSave(id,new T.Vector3(1.24,.77,.84)),{x:.84,y:1.24,z:.77});

// Actor TRS * quarter-turn mesh basis should reproduce the game applying
// saved scale in the mesh's local frame, even on rotated or tilted blocks.
for(const rotation of [{x:0,y:0,z:0},{x:0,y:78.75,z:0},{x:32,y:-51,z:90}]){
  const actor=new T.Quaternion().fromArray(saveRotationToScene(rotation));
  const basis=new T.Quaternion().fromArray(furnitureModelRotationToScene({transformSpace:'staticMeshRoot'}));
  const v=new T.Vector3(.84,1.5,-.21);
  const preview=v.clone().applyQuaternion(basis).multiply(new T.Vector3(...saveScaleToScene(id,scale))).applyQuaternion(actor);
  const native=v.clone().multiply(new T.Vector3(scale.x,scale.z,scale.y)).applyQuaternion(basis).applyQuaternion(actor);
  assert.ok(preview.distanceTo(native)<1e-12);
}
const beam={ItemID:id,InstanceID:1444,Location:{X:8263.1667,Y:4950.5,Z:548},
  Rotation:{Pitch:0,Yaw:0,Roll:0},Scale:{X:1.181667,Y:.975,Z:.725,extra:1},ColorMap:[2]};
const other={...beam,InstanceID:1445,ItemID:1170000516};
const uniform={...beam,InstanceID:1446,Scale:{X:.8,Y:.8,Z:1}};
const ring={instanceID:31,furnitureInfo:{cfg_item_id:id,group_id:18,attach_id:2,
  trans:{position:{x:8500,y:4637,z:620},rotation:{x:0,y:90,z:0},scale:{x:.77,y:1.2,z:1.05}},colors:[2]}};
const storage={getItem:()=>null,setItem(){}};
for(const data of [{PlaceInfo:[beam,other,uniform]},{Snapshots:[ring]},[ring]]){
  const doc=new SaveDocument(data),original=structuredClone(data);
  const patches=legacyBlockPatches(doc.rows);
  assert.equal(patches.length,1);
  assert.deepEqual(doc.data,original);
  assert.ok(!doc.dirty);
  const native=row=>prepareGameSave(storage,'test.json',row,{Snapshots:[]}).Snapshots[0].furnitureInfo.trans;
  const before=native(doc.data);
  doc.commitTransformPatches(patches);
  const after=native(doc.data);
  assert.deepEqual(after.scale,{...before.scale,x:before.scale.y,y:before.scale.x});
  assert.deepEqual(after.position,before.position);
  assert.deepEqual(after.rotation,before.rotation);
  assert.deepEqual(doc.changedIndices,[0]);
  assert.ok(doc.dirty);
  if(data.PlaceInfo){
    assert.deepEqual(doc.rows[0],{...beam,Scale:{...beam.Scale,X:.975,Y:1.181667}});
    assert.deepEqual(doc.rows.slice(1),[other,uniform]);
    const spacing=236.3333;
    assert.ok(Math.abs(spacing-200*saveScaleToScene(id,before.scale)[0]-41.3333)<1e-6);
    assert.ok(Math.abs(spacing-200*saveScaleToScene(id,after.scale)[0])<.001);
  }else{
    assert.equal(blockScaleAxes(id,after.scale).y,1.2);
    assert.equal(doc.rows[0].furnitureInfo.group_id,18);
  }
  doc.undo();
  assert.deepEqual(doc.data,original);
  doc.redo();
  assert.deepEqual(native(JSON.parse(doc.serialize())),after);
  assert.deepEqual(data,original);
}
console.log('PASS: block axes, local scale roundtrip, explicit legacy migration, native export and undo');
