import assert from 'node:assert/strict';
import * as T from 'three';
import {createGrassField} from '../frontend/grass_field.js';
import {
  createGrassProjection,updateGrassProjection,setGrassDepthRange,fullyDistantGrass,
  grassDetailDistance,applyGrassDistanceFade
} from '../frontend/grass_distance.js';

const camera=new T.PerspectiveCamera(50,1,.1,5000);
const resolution=new T.Vector2(1080,1080),projection=createGrassProjection(),world=new T.Matrix4();
const transform=new T.Matrix4(),spans=new T.Vector3(.6,.14,.6);
function projectedDistance(view,x,y,z,scale=1){
  view.updateMatrixWorld();
  updateGrassProjection(projection,view,world,resolution);
  transform.makeScale(scale,scale,scale).setPosition(x,y,z);
  return grassDetailDistance(projection,spans,transform.elements,0);
}
const center=projectedDistance(camera,0,0,-20);
assert.equal(projectedDistance(camera,9,0,-20),center,'equal-size clumps at the same depth have equal detail across the screen');
assert.ok(projectedDistance(camera,9,0,-18)<center,'a tuft with greater Euclidean distance can project larger at shallower depth');
assert.equal(projectedDistance(camera,0,0,-20,2),center/2,'per-instance scale changes detail');
resolution.multiplyScalar(2);
assert.equal(projectedDistance(camera,0,0,-20),center/2,'higher render resolution retains detailed geometry');
resolution.multiplyScalar(.5);
camera.fov=70;camera.updateProjectionMatrix();
assert.ok(projectedDistance(camera,0,0,-20)>center,'wider FOV projects the same clump smaller');
const ortho=new T.OrthographicCamera(-20,20,20,-20);
assert.equal(projectedDistance(ortho,0,0,-20),projectedDistance(ortho,0,0,-400),'orthographic detail depends on zoom and scale');
camera.fov=50;camera.updateProjectionMatrix();

const a=new T.Vector3(-24,0,-24),b=new T.Vector3(24,0,-24),c=new T.Vector3(24,0,24),d=new T.Vector3(-24,0,24),index={triangles:[{a,b,c},{a,b:c,c:d}]};
const material=new T.MeshStandardMaterial(),proxyMaterial=material.clone(),geometry=new T.BoxGeometry(.6,.14,.6).translate(0,.07,0);
const source=new T.Mesh(geometry,material),proxy=new T.Mesh(geometry,proxyMaterial);
source.updateMatrixWorld();proxy.updateMatrixWorld();
const group=new T.Group(),distanceFade={enabled:{value:1},viewport:{value:resolution},maxTuftHeight:.14};
const matrix=new T.Matrix4(),tint=new T.Color(),height=(x,z)=>Math.abs(x)<24&&Math.abs(z)<24?{y:0}:null;
const field=createGrassField({group,index,sources:[source],materials:[material],coverage:{sources:[proxy],materials:[proxyMaterial]},distanceFade,sampleHeight:height,
  makeTuft(x,z){
    const px=(x+.5)*.82,pz=(z+.5)*.82;if(!height(px,pz))return null;
    const rank=((Math.imul(x,73856093)^Math.imul(z,19349663))>>>0)/4294967296;
    const scale=.85+.15*rank;
    matrix.makeScale(scale,scale,scale).setPosition(px,0,pz);
    tint.setRGB(rank,.4+.4*rank,.93);
    return {matrix,tint,rank};
  }});
camera.position.set(0,900,.001);camera.lookAt(0,0,0);
camera.updateMatrixWorld();updateGrassProjection(projection,camera,world,resolution);
setGrassDepthRange(projection,new T.Box3(a,new T.Vector3(24,0,24)));
assert.ok(fullyDistantGrass(projection,.14),'extreme distance culls a whole grass tile conservatively');

function settle(detail=1){
  for(let i=0;i<1000;i++){
    field.update(camera,true,detail,5);
    if(group.userData.state==='ready'&&!group.userData.pendingTiles&&!group.userData.pendingObjects&&!group.userData.prefetchBuildTiles)return;
  }
  assert.fail('field did not settle');
}
settle();
assert.equal(group.userData.instanceCount,0,'an initially unresolvable far field does not generate tuft buffers');
assert.equal(group.userData.drawnCount,0);
assert.ok(group.userData.deferredBuildTiles>0);
camera.position.set(0,60,.001);camera.lookAt(0,0,0);settle();
const total=group.userData.availableCount,firstRevision=group.userData.bufferRevision;
assert.ok(total>3000);
assert.ok(group.userData.detailedCount>20,'the projected model keeps native detail in an overhead intermediate view');
assert.ok(group.userData.coverageCount>0,'middle distances use the existing simplified representation');
function drawn(){
  const result=new Map(),color=new T.Color();
  group.traverseVisible(mesh=>{
    if(!mesh.isInstancedMesh)return;
    for(let i=0;i<mesh.count;i++){
      mesh.getMatrixAt(i,matrix);mesh.getColorAt(i,color);
      const key=[matrix.elements[12],matrix.elements[13],matrix.elements[14]].join(',');
      assert.ok(!result.has(key),'at most one grass representation per position');
      result.set(key,color.toArray());
    }
  });
  return [...result].sort(([x],[y])=>x.localeCompare(y));
}
const medium=drawn();assert.equal(medium.length,total);
const mediumDetail=group.userData.detailedCount;
settle(.2);
assert.ok(group.userData.detailedCount<mediumDetail,'lower detail prefers the simpler representation');
assert.deepEqual(drawn(),medium,'switching detail preserves all world positions and colours');
resolution.multiplyScalar(1.5);settle();
assert.ok(group.userData.detailedCount>mediumDetail,'resizing the stationary camera updates projected detail selection');
assert.deepEqual(drawn(),medium,'view-size invalidation retains complementary buffers');
resolution.multiplyScalar(1/1.5);settle();
assert.equal(group.userData.bufferRevision,firstRevision,'changes to selection and compaction preserve resident data');

const furniture=new T.Group(),slab=new T.Mesh(new T.BoxGeometry(5,.1,5));
furniture.add(slab);field.occupancy.syncObjects(furniture);settle();
assert.ok(group.userData.availableCount<total);
assert.equal(drawn().length,group.userData.availableCount);
assert.ok(field.contactUniforms.texture.value.image.data.some(v=>v>0),'keeps the live furniture contact mask');
furniture.remove(slab);field.occupancy.syncObjects(furniture);settle();
assert.deepEqual(drawn(),medium,'moving furniture away restores exact tufts');

camera.position.set(0,900,.001);camera.lookAt(0,0,0);settle();
assert.equal(group.userData.drawnCount,0);
assert.equal(group.userData.distanceCulledCount,total,'returning to the extreme view stops submitting all existing grass');
distanceFade.enabled.value=0;settle();
assert.equal(group.userData.drawnCount,total,'diagnostic switch invalidates stationary view cache');
assert.deepEqual(drawn(),medium);
distanceFade.enabled.value=1;settle();
assert.equal(group.userData.drawnCount,0);
field.update(camera,false);assert.equal(group.visible,false);
const uniforms={uGrassViewport:distanceFade.viewport,uGrassFadeEnabled:distanceFade.enabled};
const fadeMaterial=material.clone(),sourceTransform=new T.Matrix4().makeTranslation(1,2,3);
applyGrassDistanceFade(fadeMaterial,uniforms,sourceTransform,.14);
const shader={uniforms:{},vertexShader:'#include <project_vertex>',fragmentShader:'#include <clipping_planes_fragment>'};
fadeMaterial.onBeforeCompile(shader);
assert.equal(shader.uniforms.uGrassViewport,distanceFade.viewport);
assert.deepEqual(shader.uniforms.uGrassSourceOrigin.value.toArray(),[-1,-2,-3,1],'each source fades around the same tuft root');
assert.match(shader.vertexShader,/modelViewMatrix\*grassOrigin/);
assert.match(shader.vertexShader,/heightPixels\/=max\(0.0001,-grassOrigin.z\)/);
assert.doesNotMatch(shader.fragmentShader,/gl_FragCoord/,'size transition avoids stochastic pixel noise');
fadeMaterial.dispose();field.dispose();geometry.dispose();material.dispose();proxyMaterial.dispose();slab.geometry.dispose();slab.material.dispose();
console.log('PASS projected grass detail and extreme-range fade, deferred generation, complementary buffers, live contacts and viewport invalidation');
