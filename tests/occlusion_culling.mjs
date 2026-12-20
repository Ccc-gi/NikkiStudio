import assert from 'node:assert/strict';
import * as T from 'three';
import {OcclusionCulling} from '../frontend/occlusion_culling.js';
import {WebGLObjects} from '../node_modules/three/src/renderers/webgl/WebGLObjects.js';
const gl={createQuery(){return {};},deleteQuery(){},getQueryParameter(q,key){return key===1?q.ready:q.shown;},QUERY_RESULT_AVAILABLE:1,QUERY_RESULT:2};
const renderer={getContext:()=>gl,getDrawingBufferSize:v=>v.set(800,600)};
const scene=new T.Scene(),camera=new T.PerspectiveCamera(45,1,.1,100);camera.position.z=20;camera.updateMatrixWorld();
const mesh=new T.Mesh(new T.SphereGeometry(1,16,16),new T.MeshStandardMaterial()),cutout=new T.Mesh(mesh.geometry,new T.MeshStandardMaterial({alphaTest:.5}));scene.add(mesh,cutout);scene.updateWorldMatrix(true,true);
const culling=new OcclusionCulling(renderer,scene,camera);culling.rebuild([scene]);assert.ok(culling.entries[0].depth);assert.equal(culling.entries[1].depth,undefined);
culling.beginFrame();const entry=culling.entries[0];culling.pending.push({entry,query:{ready:true,shown:false},signature:culling.signature});culling.beginFrame();assert.equal(entry.hidden,true);
mesh.onBeforeRender(renderer,scene,camera,mesh.geometry,mesh.material);assert.equal(mesh.geometry.drawRange.count,0);mesh.onAfterRender();assert.equal(mesh.geometry.drawRange.count,Infinity);
scene.overrideMaterial=new T.MeshNormalMaterial();mesh.onBeforeRender(renderer,scene,camera,mesh.geometry,scene.overrideMaterial);assert.equal(mesh.geometry.drawRange.count,Infinity);mesh.onAfterRender();scene.overrideMaterial=null;
const old=culling.signature;camera.position.x=1;camera.updateMatrixWorld();culling.beginFrame();assert.equal(entry.hidden,false);
culling.pending.push({entry,query:{ready:true,shown:false},signature:old});culling.beginFrame();assert.equal(entry.hidden,false);
entry.hidden=true;culling.invalidate();assert.equal(entry.hidden,false);
const before=mesh.onBeforeRender;culling.dispose();assert.notEqual(mesh.onBeforeRender,before);
console.log('PASS asynchronous result validity, immediate camera/edit reset, alpha occluder exclusion and AO preservation');

// Use Three's actual disposal listener: returning from POV rebuilds these
// proxies while the main render meshes and their VAOs remain alive.
const allocated=new Set(),released=[],info={render:{frame:0}};
const objects=WebGLObjects({}, {get:(_,g)=>g,update(){}}, {
  update:a=>allocated.add(a),remove:a=>allocated.delete(a)
}, {releaseStatesOfObject:o=>released.push(o)}, info);
const instanced=new T.InstancedMesh(mesh.geometry,mesh.material,3),instanceScene=new T.Scene();
for(let i=0;i<3;i++)instanced.setMatrixAt(i,new T.Matrix4().makeTranslation(i*3,0,0));
instanceScene.add(instanced);instanceScene.updateMatrixWorld(true);
const repeated=new OcclusionCulling(renderer,instanceScene,camera);
repeated.rebuild([instanceScene]);
const shared=instanced.instanceMatrix;
for(let cycle=0;cycle<3;cycle++){
  const proxy=repeated.entries[0].depth;
  assert.equal(proxy.instanceMatrix,shared,'depth and beauty share current compacted transforms');
  info.render.frame++;objects.update(instanced);objects.update(proxy);
  repeated.rebuild([instanceScene]);
  assert.ok(allocated.has(shared),'rebuilding occlusion must not delete the live furniture instance buffer');
  assert.ok(released.includes(proxy),'retired proxy VAOs are released');
  assert.ok(!released.includes(instanced),'live furniture VAOs remain intact');
  assert.equal(instanced.instanceMatrix,shared);
}
objects.update(repeated.entries[0].depth);repeated.dispose();
assert.ok(allocated.has(shared),'disposing occlusion must preserve borrowed instance buffers too');
instanced.dispose();assert.ok(!allocated.has(shared),'the furniture owner still releases its own buffer');
console.log('PASS repeated POV-style occlusion rebuild/disposal preserves live instance buffer ownership');

// Emulate sorting, a shorter final group, and an exception inside a draw.
let active=null,probeDraws=0,fail=false,deleted=0;
const gpu={...gl,getQuery:()=>active,deleteQuery(){deleted++;},
  beginQuery(_,query){assert.equal(active,null);active=query;},
  endQuery(){assert.ok(active);active=null;}};
const previousTarget={},testRenderer={...renderer,getContext:()=>gpu,
  target:previousTarget,autoClear:true,shadowMap:{needsUpdate:true},
  getRenderTarget(){return this.target;},setRenderTarget(target){this.target=target;},clear(){},
  render(root){
    if(root!==grouped.probes)return;
    probeDraws++;
    for(const box of [...root.children].reverse()){
      if(!box.visible)continue;
      box.onBeforeRender();
      if(fail)throw Error('draw');
      active.ready=true;active.shown=box.position.x!==0;
      box.onAfterRender();
    }
  }};
const testScene=new T.Scene();
for(const x of [-3,0,3]){const item=mesh.clone();item.position.x=x;testScene.add(item);}
testScene.updateMatrixWorld();
const grouped=new OcclusionCulling(testRenderer,testScene,camera,{budget:2,settleFrames:0});
grouped.rebuild([testScene]);grouped.beginFrame();
grouped.issue(4);assert.equal(probeDraws,1);assert.equal(grouped.pending.length,2);
grouped.beginFrame();grouped.issue(4);assert.equal(probeDraws,2);assert.equal(grouped.pending.length,1);
grouped.beginFrame();assert.deepEqual(grouped.entries.map(e=>e.hidden),[false,true,false]);
assert.equal(deleted,3);
grouped.invalidate();grouped.beginFrame();fail=true;
assert.throws(()=>grouped.issue(4),/draw/);
assert.equal(active,null);assert.equal(deleted,4);assert.equal(testRenderer.target,previousTarget);
assert.ok(testRenderer.autoClear&&testRenderer.shadowMap.needsUpdate);
const originalProxy=grouped.entries[0].depth,changed=testScene.children[1],removed=testScene.children[2];
changed.position.x=6;removed.removeFromParent();testScene.updateMatrixWorld();
grouped.rebuild([changed,removed],{partial:true});
assert.equal(grouped.entries.length,2);
assert.equal(grouped.entries[0].depth,originalProxy,'unrelated depth proxy is retained');
assert.ok(grouped.entries[1].bounds.min.x>=5,'moved mesh has current bounds');
assert.equal(grouped.depthScene.children.length,2);
grouped.dispose();
console.log('PASS independent occlusion queries share a render and restore state on failure');
