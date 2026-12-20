import assert from 'node:assert/strict';
import * as T from 'three';
import {registerNativeLevel,nativeLevels,chooseNativeLevel,setLodViewport,nativeLodSettings,NativeLodAssets} from '../frontend/native_lod.js';
import {FurnitureLodPass} from '../frontend/furniture_lod_pass.js';
import {FurniturePicking} from '../frontend/furniture_picking.js';
import {FurnitureInstances} from '../frontend/furniture_instances.js';
import {EnvironmentInstances} from '../frontend/environment_instances.js';

const material=new T.MeshStandardMaterial({name:'native'});
const high=new T.SphereGeometry(1,24,16),low=new T.SphereGeometry(1,8,4);
const base=new T.Mesh(high,material),lower=new T.Mesh(low,material);
high.setAttribute('uv1',high.attributes.uv);
assert.equal(registerNativeLevel(base,lower),true);assert.equal(nativeLevels(high).length,2);assert.ok(nativeLevels(high)[1].attributes.uv1);
assert.equal(registerNativeLevel(base,new T.Mesh(low,new T.MeshBasicMaterial({name:'wrong'}))),false);
const camera=new T.PerspectiveCamera(45,1,.1,1000);camera.position.z=100;camera.updateMatrixWorld();
assert.equal(chooseNativeLevel(new T.Sphere(new T.Vector3(),1),camera,2),1);
camera.position.z=3;camera.updateMatrixWorld();assert.equal(chooseNativeLevel(new T.Sphere(new T.Vector3(),1),camera,2,1),0);
const scene=new T.Scene(),group=new T.Group();scene.add(group);
for(let i=0;i<3;i++){const owner=new T.Group(),mesh=new T.Mesh(high,material);mesh.castShadow=true;owner.add(mesh);owner.position.x=i*2;group.add(owner);}
const batches=new FurnitureInstances(scene);batches.rebuild(group);assert.equal(batches.batches.length,2);assert.equal(batches.count,3);
camera.position.z=100;camera.updateMatrixWorld();batches.updateCulling(camera,camera);
const first=batches.batches[0],second=batches.batches[1];assert.equal(first.render.count,0);assert.equal(second.render.count,3);
first.render.onBeforeShadow();assert.equal(first.render.count,3);first.render.onAfterShadow();assert.equal(first.render.count,0);assert.equal(second.render.castShadow,false);
const owner=group.children[0];batches.ownerIndex.get(owner).forEach(({batch,index})=>batch.setColorAt(index,new T.Color('red')));
assert.equal(second.colours[0],1);assert.equal(second.colours[1],0);assert.equal(batches.owner({object:second.render,instanceId:0},group),owner);
nativeLodSettings.enabled=false;batches.updateCulling(camera,camera);assert.equal(first.render.count,3);assert.equal(second.render.count,0);nativeLodSettings.enabled=true;
const environment=new T.Group(),instances=new T.InstancedMesh(high,material,3);instances.castShadow=true;
for(let i=0;i<3;i++)instances.setMatrixAt(i,new T.Matrix4().makeTranslation(i*2,0,0));environment.add(instances);
const culling=new EnvironmentInstances(environment);culling.update(camera,camera);assert.equal(instances.count,0);assert.equal(culling.entries[0].variants[0].mesh.count,3);
assert.equal(culling.metrics.total,3);assert.equal(culling.metrics.submitted,3);instances.onBeforeShadow();assert.equal(instances.count,3);instances.onAfterShadow();assert.equal(instances.count,0);
culling.entries[0].variants[0].mesh.castShadow=true;culling.update(camera,camera);assert.equal(culling.entries[0].variants[0].mesh.castShadow,false);
const rootA=new T.Mesh(high.clone(),material),rootB=new T.Mesh(high.clone(),material),rootC=new T.Mesh(high.clone(),material);
for(const root of [rootA,rootB,rootC])root.geometry.deleteAttribute('uv1');
const assets=new NativeLodAssets({load:async()=>({scene:lower}),fetchDescriptor:async()=>({levels:[{path:'/asset/v1/lower.glb'}]})});
assets.queue('/asset/v1/native.glb',rootA,{force:true});assets.queue('/asset/v1/native.glb',rootB);assets.setActive(true);
await new Promise(resolve=>setImmediate(resolve));
assert.equal(nativeLevels(rootA.geometry).length,2);assert.equal(nativeLevels(rootB.geometry).length,2);assert.equal(assets.metrics.requested,1);
assets.queue('/asset/v1/native.glb',rootC);assert.equal(nativeLevels(rootC.geometry).length,2);assert.equal(assets.metrics.bindings,3);
console.log('PASS native geometry/material validation, near/far partition, picking, tint and original shadow retention');


const sphere=new T.Sphere(new T.Vector3(),1);
const ortho=new T.OrthographicCamera(-10,10,10,-10,.1,100);
ortho.position.z=10;ortho.updateMatrixWorld();
setLodViewport(ortho,1600,1000);
assert.equal(chooseNativeLevel(sphere,ortho,2),1); // 100 display pixels
setLodViewport(ortho,1920,1200);
assert.equal(chooseNativeLevel(sphere,ortho,2,1),1);
assert.equal(chooseNativeLevel(sphere,ortho,2,0),0); // inside the hysteresis band
setLodViewport(ortho,2240,1400);
assert.equal(chooseNativeLevel(sphere,ortho,2,1),0);
setLodViewport(ortho,400,800);
assert.equal(chooseNativeLevel(sphere,ortho,2),0); // large share of a portrait panel
camera.position.z=22;camera.updateMatrixWorld();
setLodViewport(camera,1280,720);batches.updateCulling(camera,camera);
assert.equal(second.render.count,3);
setLodViewport(camera,2560,1440);batches.updateCulling(camera,camera);
assert.equal(first.render.count,3); // stationary camera, unchanged aspect ratio
camera.position.z=100;camera.updateMatrixWorld();batches.visibility.separatePasses=false;
batches.updateCulling(camera,camera);assert.equal(first.render.count,0);assert.equal(second.render.count,3);
culling.separatePasses=false;culling.update(camera,camera);
assert.equal(instances.count,0);assert.equal(culling.entries[0].variants[0].mesh.count,3);

const sparseGroup=new T.Group(),sparseOwner=new T.Group(),picking=new FurniturePicking();
const small=new T.Mesh(high,material.clone()),body=new T.Mesh(new T.BoxGeometry(14,4,2),material);
small.material.transparent=true;small.scale.setScalar(.05);
sparseGroup.add(sparseOwner);sparseOwner.add(body,small);picking.rebuild(sparseGroup);
const pass=new FurnitureLodPass(picking),nativeLow=nativeLevels(high)[1];
const shadowMap={enabled:true,autoUpdate:true,render(){assert.equal(small.geometry,high);}};
const renderShadow=shadowMap.render,renderer={shadowMap};
camera.position.z=18;camera.updateMatrixWorld();pass.draw(renderer,camera,()=>assert.equal(small.geometry,high));
camera.position.z=500;camera.updateMatrixWorld();
pass.draw(renderer,camera,()=>{assert.equal(small.geometry,nativeLow);shadowMap.render();});
assert.equal(small.geometry,high);assert.equal(shadowMap.render,renderShadow);
assert.throws(()=>pass.draw(renderer,camera,()=>{assert.equal(small.geometry,nativeLow);throw Error('draw failed');}),/draw failed/);
assert.equal(small.geometry,high);assert.equal(shadowMap.render,renderShadow);
nativeLodSettings.enabled=false;pass.draw(renderer,camera,()=>assert.equal(small.geometry,high));
nativeLodSettings.enabled=true;
console.log('PASS screen coverage, stationary resize, hysteresis, whole-owner LOD and original shadow geometry');

const lateGroup=new T.Group(),lateHigh=new T.SphereGeometry(1,24,16),lateBatch=new FurnitureInstances(scene);
for(let i=0;i<4;i++){
  const owner=new T.Group(),mesh=new T.Mesh(lateHigh,material);
  mesh.castShadow=true;owner.add(mesh);owner.position.x=i;lateGroup.add(owner);
}
lateBatch.rebuild(lateGroup);
const originalBatch=lateBatch.batches[0];
originalBatch.setColorAt(2,new T.Color(0,1,0));
assert.equal(lateBatch.syncLods(),false);
assert.ok(registerNativeLevel(new T.Mesh(lateHigh,material),lower));
assert.ok(lateBatch.syncLods());
assert.equal(lateBatch.syncLods(),false,'same level does not allocate another mesh');
assert.equal(lateBatch.batches[0],originalBatch);
assert.equal(lateBatch.ownerIndex.get(lateGroup.children[2]).length,2);
lateBatch.updateCulling(camera,camera);
const lateLow=lateBatch.batches[1];
assert.equal(lateLow.render.castShadow,false);assert.equal(lateLow.render.count,4);
const tint=new T.Color();lateLow.render.getColorAt(2,tint);assert.equal(tint.getHex(),0x00ff00);
assert.equal(originalBatch.passes.shadow,4);
console.log('PASS late native levels retain original buffers, colours and shadows');
