import assert from 'node:assert/strict';
import * as T from 'three';
import {createShadowCullingCamera,createShadowCache} from '../frontend/shadow_culling_camera.js';
import {fitShadow,lightDirection} from '../frontend/scene_lighting.js';
const scene=new T.Scene(),sun=new T.DirectionalLight();sun.castShadow=true;
scene.add(sun,sun.target);sun.userData.lightDirection=lightDirection(122,34);sun.shadow.mapSize.setScalar(4096);
const cullingCamera=createShadowCullingCamera(),clip=new T.Matrix4(),reference=new T.Matrix4();
fitShadow(sun,new T.Vector3(25,0,40),30);scene.updateMatrixWorld(true);sun.shadow.updateMatrices(sun);
let baked=sun.shadow.matrix.clone();
const firstPosition=sun.shadow.camera.position.clone();
for(let frame=1;frame<=30;frame++){
  fitShadow(sun,new T.Vector3(25+frame*.2,0,40-frame*.1),frame<15?30:40);
  const previousPose=sun.shadow.camera.matrixWorld.clone(),proxy=cullingCamera(sun);
  assert.notEqual(proxy,sun.shadow.camera);
  assert.ok(sun.shadow.matrix.equals(baked),'caster culling never changes the sampling matrix of the cached texture');
  assert.ok(sun.shadow.camera.matrixWorld.equals(previousPose),'culling leaves the last shadow-render camera pose untouched');
  if(frame===1)assert.ok(proxy.position.distanceTo(firstPosition)>.01,'proxy follows the new light position');
  clip.multiplyMatrices(proxy.projectionMatrix,proxy.matrixWorldInverse);
  // Only a real map refresh is allowed to publish a new sampling matrix.
  if(frame%3===0){
    sun.shadow.updateMatrices(sun);baked.copy(sun.shadow.matrix);
    reference.multiplyMatrices(sun.shadow.camera.projectionMatrix,sun.shadow.camera.matrixWorldInverse);
    assert.ok(clip.elements.every((v,i)=>Math.abs(v-reference.elements[i])<1e-10),'next-bake culling matches the actual shadow render camera');
  }
}
assert.equal(cullingCamera(sun,false),null);sun.castShadow=false;assert.equal(cullingCamera(sun),null);
console.log('PASS: moving/zooming caster culling uses a separate camera; cached shadow matrix and texture stay synchronized between bakes');

const view=new T.PerspectiveCamera();
sun.castShadow=true;sun.shadow.map={};
const cache=createShadowCache(scene,sun,view);
assert.ok(cache.changed());
cache.record();
view.position.set(100,12,40);view.lookAt(0,0,0);
assert.equal(cache.changed(),false,'orbiting without changing the light projection reuses the shadow texture');
sun.target.position.x+=1;
assert.ok(cache.changed());sun.target.position.x-=1;
cache.record();sun.shadow.camera.right+=1;sun.shadow.camera.updateProjectionMatrix();
assert.ok(cache.changed(),'changing coverage requires a refresh');
cache.record();sun.shadow.map={};assert.ok(cache.changed(),'replacement map is never considered populated');
cache.record();cache.invalidate();assert.ok(cache.changed(),'edits invalidate the last rendered shadow');
cache.record();
const animated=new T.SkinnedMesh(),bone=new T.Bone();
animated.add(bone);animated.bind(new T.Skeleton([bone]));animated.morphTargetInfluences=[0];
animated.castShadow=true;scene.add(animated);cache.track(animated);cache.record();
assert.equal(cache.changed(),false,'stationary skinned furniture can reuse its shadow');
bone.position.x=1;assert.ok(cache.changed(),'a changed local pose is noticed before matrix propagation');
animated.updateMatrixWorld(true);cache.record();assert.equal(cache.changed(),false);
animated.morphTargetInfluences[0]=.6;assert.ok(cache.changed(),'morph weight change needs an update');
cache.record();animated.customDepthMaterial=new T.MeshDepthMaterial();
assert.ok(cache.changed(),'custom shadow animations retain the original cadence');
scene.remove(animated);assert.equal(cache.changed(),false,'unloaded actors do not disable reuse in another document');
