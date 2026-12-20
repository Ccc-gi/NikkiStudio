import assert from 'node:assert/strict';
import * as T from 'three';
import {drawGrassTile} from '../frontend/grass_visibility.js';
import {createGrassField} from '../frontend/grass_field.js';
const geometry=new T.BoxGeometry(.2,.5,.2),source=new T.Mesh(geometry,new T.MeshBasicMaterial());source.updateMatrixWorld(true);
const batch=new T.InstancedMesh(geometry,source.material,3),matrix=new T.Matrix4();
for(let i=0;i<3;i++){batch.setMatrixAt(i,matrix.makeTranslation(0,0,[-5,5,-10][i]));batch.setColorAt(i,new T.Color(i/4,.5,.8));}
const original=Array.from(batch.instanceMatrix.array),colours=Array.from(batch.instanceColor.array);
const tile={batches:[batch],residentMatrices:[batch.instanceMatrix.array.slice()],residentColours:batch.instanceColor.array.slice(),spheres:new Float32Array([0,0,-5,.4,0,0,5,.4,0,0,-10,.4]),drawIndices:[0,1,2]};
const camera=new T.PerspectiveCamera(50,1,.1,100),frustum=new T.Frustum(),clip=new T.Matrix4(),world=new T.Matrix4();
const update=()=>{camera.updateMatrixWorld();frustum.setFromProjectionMatrix(clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));};update();
assert.equal(drawGrassTile(tile,3,frustum,world,1),2);assert.deepEqual(tile.drawIndices,[0,2]);
assert.deepEqual(Array.from(batch.instanceMatrix.array.slice(16,32)),original.slice(32,48));
assert.deepEqual(Array.from(batch.instanceColor.array.slice(3,6)),colours.slice(6,9));
const version=batch.instanceMatrix.version;drawGrassTile(tile,3,frustum,world,1);assert.equal(batch.instanceMatrix.version,version);
camera.lookAt(0,0,10);update();assert.equal(drawGrassTile(tile,3,frustum,world,2),1);assert.deepEqual(tile.drawIndices,[1]);
drawGrassTile(tile,3,frustum,world,2,false);assert.deepEqual(Array.from(batch.instanceMatrix.array),original);assert.deepEqual(Array.from(batch.instanceColor.array),colours);
// The drawn density prefix is fixed before culling; excluded suffixes stay out.
camera.lookAt(0,0,-10);update();drawGrassTile(tile,1,frustum,world,3);assert.deepEqual(tile.drawIndices,[0]);
const prefixVersion=batch.instanceMatrix.version;
drawGrassTile(tile,0,frustum,world,4);
assert.equal(batch.instanceMatrix.version,prefixVersion,'dropping a suffix needs no upload');
batch.instanceMatrix.clearUpdateRanges();batch.instanceColor.clearUpdateRanges();
drawGrassTile(tile,2,frustum,world,5,false,[0,2]);
batch.instanceMatrix.clearUpdateRanges();batch.instanceColor.clearUpdateRanges();
drawGrassTile(tile,2,frustum,world,6,false,[0,1]);
assert.deepEqual(batch.instanceMatrix.updateRanges,[{start:16,count:16}]);
assert.deepEqual(batch.instanceColor.updateRanges,[{start:3,count:3}]);
assert.deepEqual([...batch.instanceMatrix.array.slice(0,32)],original.slice(0,32));
assert.deepEqual([...batch.instanceColor.array.slice(0,6)],colours.slice(0,6));
let generated=0;
const group=new T.Group(),index={bounds:new T.Box3(new T.Vector3(-1,0,100),new T.Vector3(1,0,102))};
const field=createGrassField({group,index,sources:[source],materials:[source.material],contactMask:false,sampleHeight:()=>({y:0}),
  scatter:function*(){generated++;yield {matrix:new T.Matrix4().makeTranslation(0,0,101),tint:new T.Color(1,1,1),rank:0};}});
field.update(camera,true);assert.equal(generated,0,'offscreen field suspends construction');assert.equal(group.userData.state,'deferred');assert.equal(group.visible,false);
camera.lookAt(0,0,101);field.update(camera,true,1,0);assert.equal(generated,0,'zero shared work budget postpones generation without changing the recipe');
for(let i=0;i<20;i++)field.update(camera,true);assert.equal(generated,1);assert.equal(group.userData.instanceCount,1);assert.ok(group.visible);
const resident=field.residentBuffers()[0][0].slice();camera.lookAt(0,0,-10);field.update(camera,true);camera.lookAt(0,0,101);field.update(camera,true);
assert.deepEqual(field.residentBuffers()[0][0],resident,'turning back reuses the exact resident transforms');field.dispose();
const lawnGroup=new T.Group(),lawnCamera=new T.PerspectiveCamera(25,1,.1,200);
const patches=[];
for(const [x,z] of [[78,0],[0,78],[24,-42],[-1,-42]]){
  const a=new T.Vector3(x,0,z),b=new T.Vector3(x+2,0,z),c=new T.Vector3(x+2,0,z+2),d=new T.Vector3(x,0,z+2);
  patches.push({a,b,c},{a,b:c,c:d});
}
const sampled=new Map(),lawnMatrix=new T.Matrix4(),lawnTint=new T.Color();
const lawn=createGrassField({group:lawnGroup,index:{triangles:patches},sources:[source],materials:[source.material],
  contactMask:false,spacing:1,sampleHeight:()=>({y:0}),
  makeTuft(ix,iz){
    const key=[Math.floor(ix/24),Math.floor(iz/24)].join(',');
    sampled.set(key,(sampled.get(key)??0)+1);
    if(!patches.some(({a,b,c})=>ix+.5>=a.x&&ix+.5<=Math.max(b.x,c.x)&&iz+.5>=a.z&&iz+.5<=Math.max(b.z,c.z)))return null;
    lawnTint.setRGB((ix+1)/100,.5,.9);
    return {matrix:lawnMatrix.makeTranslation(ix+.5,0,iz+.5),tint:lawnTint,rank:iz*.001+ix*.0001};
  }
});
lawnCamera.position.y=3;lawnCamera.lookAt(0,0,-42);
lawn.update(lawnCamera,true,1,0);
assert.equal(sampled.size,0,'the lawn respects a zero work budget');
function settledLawn(){
  for(let i=0;i<1000;i++){
    lawn.update(lawnCamera,true,1,5);
    if(lawnGroup.userData.state==='ready'&&!lawnGroup.userData.prefetchBuildTiles)return;
  }
  assert.fail('visible lawn and its prefetch ring did not settle');
}
settledLawn();
assert.deepEqual([...sampled.keys()].slice(0,2),['-1,-2','0,-2'],'visible tiles build before a buffer tile or distant earlier index entries');
assert.ok(sampled.has('1,-2'),'one tile outside the frustum is prefetched');
assert.ok(!sampled.has('0,3')&&!sampled.has('3,0'),'far-offscreen tiles remain ungenerated in a stationary view');
assert.equal(lawnGroup.userData.visibleBuildTiles,0);
assert.ok(lawnGroup.userData.deferredBuildTiles>0);
const originals=lawn.residentBuffers();
lawnCamera.lookAt(0,0,78);settledLawn();
assert.ok(sampled.has('0,3')&&!sampled.has('3,0'),'a turn schedules the new view while far offscreen terrain waits');
const revision=lawnGroup.userData.bufferRevision;
lawnCamera.lookAt(0,0,-42);settledLawn();
assert.deepEqual(lawn.residentBuffers().slice(0,originals.length),originals,'turning back keeps all the same resident arrays');
assert.equal(lawnGroup.userData.bufferRevision,revision);
assert.ok([...sampled.values()].every(n=>n===24*24),'every scanned tile is processed exactly once');
lawn.dispose();
console.log('PASS: grass tile visibility, prefetch, and offscreen deferral preserve stable tuft buffers');
console.log('PASS: grass culling preserves original prefix, transforms and colours; offscreen/zero-budget fields defer and resume without regeneration');
