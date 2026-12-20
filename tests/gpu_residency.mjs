import {registerNativeLevel,nativeLevels} from '../frontend/native_lod.js';
import assert from 'node:assert/strict';
import * as T from 'three';
import {GpuResidency} from '../frontend/gpu_residency.js';
let now=0,draws=0;const renderer={renderBufferDirect(){draws++;}},original=renderer.renderBufferDirect;
const manager=new GpuResidency(renderer,{now:()=>now,coldMs:10,idleMs:100,intervalMs:0,maxEvictions:20});manager.budgetMiB=0;
const geometry=new T.BoxGeometry(),texture=new T.DataTexture(new Uint8Array(64),4,4),material=new T.MeshBasicMaterial({map:texture});
const root=new T.Group(),a=new T.Mesh(geometry,material),b=new T.Mesh(geometry,material),cold=new T.Mesh(new T.SphereGeometry(),new T.MeshBasicMaterial());b.position.x=200;root.add(a,b,cold);root.updateWorldMatrix(true,true);
manager.register([root]);assert.equal(manager.metrics.cells,2);
const target=new T.WebGLRenderTarget(4,4),generated=new T.Mesh(new T.BoxGeometry(),new T.MeshBasicMaterial({map:target.texture}));root.add(generated);manager.register([root]);assert.equal(manager.records.has(target.texture),false,'GPU-only render targets are not recoverable asset textures');
let disposed=0,coldDisposed=0;geometry.addEventListener('dispose',()=>disposed++);cold.geometry.addEventListener('dispose',()=>coldDisposed++);
now=20;renderer.renderBufferDirect(null,null,geometry,material,a);manager.endFrame();assert.equal(disposed,0);assert.equal(coldDisposed,1);assert.equal(draws,1);
now=40;manager.endFrame();assert.equal(disposed,1);assert.equal(manager.records.get(texture).resident,false);
renderer.renderBufferDirect(null,null,geometry,material,b);assert.equal(manager.records.get(texture).resident,true);assert.ok(manager.metrics.restores>=2);assert.equal(geometry.attributes.position.count,24);assert.equal(texture.image.data.length,64);
manager.enabled=false;now=1000;manager.endFrame();assert.equal(disposed,1);
manager.dispose();assert.equal(renderer.renderBufferDirect,original);
const alias=geometry.clone();alias.setAttribute('position',geometry.attributes.position);root.add(new T.Mesh(alias,material));
const streamManager=new GpuResidency(renderer);streamManager.register([root]);
streamManager.forget([cold.geometry]);assert.ok(streamManager.linked(geometry).some(record=>record.resource===alias),'forgetting a retired asset preserves surviving shared-buffer links');
streamManager.forget([geometry]);assert.ok(streamManager.linked(alias).every(record=>record.resource!==geometry));streamManager.dispose();
// Repeated beauty, shadow and post-processing draws share one touch per frame.
let time=0,clockCalls=0,drawCalls=0;
const renderer2={renderBufferDirect(){drawCalls++;}};
const timed=new GpuResidency(renderer2,{now:()=>{clockCalls++;return time;},coldMs:10,idleMs:10,intervalMs:0,maxEvictions:20});timed.budgetMiB=0;
const shared=new T.BoxGeometry(),alias2=shared.clone();alias2.setAttribute('position',shared.attributes.position);
const tex2=new T.DataTexture(new Uint8Array(16),2,2),mat2=new T.MeshBasicMaterial({map:tex2});
const parent=new T.Group(),m1=new T.Mesh(shared,mat2),m2=new T.Mesh(alias2,mat2);parent.add(m1,m2);timed.register([parent]);
let linkedCalls=0;const originalLinked=timed.linked.bind(timed);timed.linked=resource=>{linkedCalls++;return originalLinked(resource);};
time=20;clockCalls=0;timed.beginFrame();
for(let i=0;i<10;i++)renderer2.renderBufferDirect(null,null,shared,mat2,m1);
assert.equal(clockCalls,1,'only the frame entry reads the clock for repeated draws');
assert.equal(linkedCalls,1,'geometry links are visited once per frame');
assert.equal(timed.records.get(alias2).lastUsed,20,'shared-buffer alias remains protected');
assert.equal(timed.records.get(tex2).lastUsed,20);
time=30;timed.beginFrame();renderer2.renderBufferDirect(null,null,shared,mat2,m1);
assert.equal(linkedCalls,2);assert.equal(timed.records.get(alias2).lastUsed,30);assert.equal(timed.records.get(tex2).lastUsed,30);
timed.enabled=false;time=100;timed.beginFrame();clockCalls=0;const previousLinks=linkedCalls;
renderer2.renderBufferDirect(null,null,shared,mat2,m1);assert.equal(clockCalls,0);assert.equal(linkedCalls,previousLinks);assert.equal(timed.records.get(shared).lastUsed,30);
assert.equal(drawCalls,12,'disabled tracking still renders');
// Re-register conservatively accounts for resources Three may have re-uploaded
// while tracking was disabled, then drawing refreshes actual resources.
timed.records.get(shared).resident=false;timed.enabled=true;timed.register([parent],{resetResidency:true});
assert.equal(timed.records.get(shared).resident,true);assert.equal(timed.records.get(shared).lastUsed,100);
time=105;timed.beginFrame();renderer2.renderBufferDirect(null,null,shared,mat2,m1);time=112;timed.endFrame();
assert.equal(timed.records.get(shared).resident,true,'actually drawn resource survives cold sweep');
assert.equal(timed.records.get(alias2).resident,true,'shared buffer is also kept resident');
// Dynamic resources need buffer links too, including a material first seen later.
const dynamicGeometry=shared.clone();dynamicGeometry.setAttribute('position',shared.attributes.position);
const dynamic=new T.InstancedMesh(dynamicGeometry,mat2,1);dynamic.userData.isHomeGrass=true;dynamic.updateMatrixWorld();
const dynTex=new T.DataTexture(new Uint8Array(16),2,2),dynMat=new T.MeshBasicMaterial({map:dynTex});
time=130;timed.beginFrame();renderer2.renderBufferDirect(null,null,dynamicGeometry,dynMat,dynamic);
assert.ok(timed.records.has(dynamic));assert.ok(timed.records.has(dynTex));assert.equal(timed.records.get(shared).lastUsed,130);
time=131;timed.beginFrame();renderer2.renderBufferDirect(null,null,shared,mat2,m1);
assert.equal(timed.records.get(dynamicGeometry).lastUsed,131,'registered dynamic aliases follow later static draws');
// Shadow preparation can restore object.geometry before the beauty draw.
const detailed=new T.Mesh(new T.SphereGeometry(1,24,16),mat2);
assert.ok(registerNativeLevel(detailed,new T.Mesh(new T.SphereGeometry(1,8,4),mat2)));
const lower=nativeLevels(detailed.geometry)[1];
time=140;timed.beginFrame();renderer2.renderBufferDirect(null,null,lower,mat2,detailed);
assert.equal(timed.records.get(lower).lastUsed,140);
timed.dispose();
console.log('PASS shared cell resources, cold eviction, CPU preservation, restoration and disable');

const partial=new GpuResidency(renderer);
const doc=new T.Group(),sharedMesh=new T.Mesh(geometry,material),clone=sharedMesh.clone();
doc.add(sharedMesh,clone);partial.register([doc]);
const stable=partial.records.get(geometry);
assert.equal(stable.cells.get('0,0'),2);
clone.position.x=56;partial.register([clone],{partial:true});
assert.equal(stable.cells.get('0,0'),1);assert.equal(partial.metrics.cells,2);
const nextMap=texture.clone();
clone.material=new T.MeshBasicMaterial({map:nextMap});partial.register([clone],{partial:true});
assert.equal(partial.records.get(texture).cells.size,1);
assert.equal(partial.records.get(nextMap).cells.size,1);
doc.remove(clone);partial.register([clone],{partial:true});
assert.equal(partial.metrics.cells,1);assert.equal(partial.records.get(nextMap).cells.size,0);
assert.equal(partial.records.get(geometry),stable);assert.equal(stable.cells.size,1);
const pool=new T.InstancedMesh(geometry,material,2);doc.add(pool);partial.register([pool],{partial:true});
assert.ok(partial.records.has(pool));
pool.removeFromParent();pool.dispose();partial.register([pool],{partial:true});
assert.ok(!partial.records.has(pool));assert.equal(stable.cells.get('0,0'),1);
partial.dispose();
console.log('PASS partial registration preserves shared assets across moves, recolouring and retired batches');

// Removing one mesh must not allow disposal of its still-drawn shared attribute.
let tick=0;
const aliases=new GpuResidency(renderer,{now:()=>tick,coldMs:5,idleMs:5,intervalMs:0});
const retired=new T.Mesh(alias,material);doc.add(retired);aliases.register([doc]);
retired.removeFromParent();aliases.register([retired],{partial:true});
for(tick of [10,20]){
  if(tick===20)aliases.register([doc]);
  aliases.beginFrame();renderer.renderBufferDirect(null,null,geometry,material,sharedMesh);aliases.endFrame();
  assert.equal(aliases.records.get(alias).lastUsed,tick);
}
tick=30;aliases.beginFrame();aliases.endFrame();
assert.ok(!aliases.records.has(alias));
assert.ok(!aliases.linked(geometry).some(record=>record.resource===alias));
aliases.dispose();
