import assert from 'node:assert/strict';
import * as T from 'three';
import {GrassDrawBatches} from '../frontend/grass_draw_batches.js';
import {bakeCanopyShadow,FurnitureCanopies,canopyBoundsUniform,canopyShadowUniform} from '../frontend/canopy_shadow_map.js';
import {registerNativeLevel,nativeLevels,nativeLodSettings} from '../frontend/native_lod.js';
const group=new T.Group(),geometry=new T.BoxGeometry(),material=new T.MeshStandardMaterial(),source=new T.Mesh(geometry,material);
let wind=0;
const batching=new GrassDrawBatches({group,sources:[source],materials:[material],bounds:new T.Box3(new T.Vector3(-1,-1,-1),new T.Vector3(100,1,1)),onRender:()=>wind++});
const matrix=new T.Matrix4();
function tile(positions){const batch=new T.InstancedMesh(geometry,material,positions.length);positions.forEach((x,i)=>{batch.setMatrixAt(i,matrix.makeTranslation(x,0,0));batch.setColorAt(i,new T.Color(x/100,.5,1));});return {batches:[batch]};}
const a=tile([10,20]),b=tile([30]);for(const t of [a,b]){t.batches[0].castShadow=false;t.batches[0].receiveShadow=true;}batching.add(a);batching.add(b);group.updateMatrixWorld(true);batching.update([{tile:a},{tile:b}]);
let mesh=batching.meshes[0];assert.equal(group.children.length,1);assert.equal(mesh.count,3);assert.equal(mesh.geometry,geometry);assert.equal(mesh.material,material);
const colour=new T.Color();for(const [i,x] of [10,20,30].entries()){mesh.getMatrixAt(i,matrix);assert.equal(matrix.elements[12],x);mesh.getColorAt(i,colour);assert.ok(Math.abs(colour.r-x/100)<1e-6);}
mesh.onBeforeRender();assert.equal(wind,1);assert.equal(mesh.castShadow,false);assert.equal(mesh.receiveShadow,true);
let version=mesh.instanceMatrix.version;batching.update([{tile:a},{tile:b}]);assert.equal(mesh.instanceMatrix.version,version,'stationary selected prefixes do not upload again');
// Simulate the first successful GPU upload.
mesh.instanceMatrix.clearUpdateRanges();mesh.instanceColor.clearUpdateRanges();
a.batches[0].setMatrixAt(0,matrix.makeTranslation(15,0,0));a.batches[0].instanceMatrix.needsUpdate=true;batching.update([{tile:a},{tile:b}]);
mesh.getMatrixAt(0,matrix);assert.equal(matrix.elements[12],15);mesh.getMatrixAt(2,matrix);assert.equal(matrix.elements[12],30);
assert.equal(mesh.instanceMatrix.updateRanges.reduce((n,r)=>n+r.count,0),32,'only changed tile data is uploaded when offsets stay fixed');
a.batches[0].count=1;batching.update([{tile:a},{tile:b}]);assert.equal(mesh.count,2);mesh.getMatrixAt(1,matrix);assert.equal(matrix.elements[12],30,'following tiles shift to the new packed offset');
const next=material.clone();a.batches[0].material=b.batches[0].material=next;batching.setMaterials([next]);assert.equal(mesh.material,next);
group.position.set(4,7,-2);group.updateWorldMatrix(true,true);batching.update([{tile:a},{tile:b}]);assert.deepEqual(mesh.matrixWorld.toArray(),group.matrixWorld.toArray());
mesh.castShadow=true; // Lighting preparation may enable attached vegetation shadows.
batching.setEnabled(false);assert.ok(a.batches[0].parent===group&&b.batches[0].parent===group);assert.equal(mesh.parent,null);assert.equal(batching.drawCount,2);assert.equal(a.batches[0].castShadow,true);
batching.setEnabled(true);batching.update([{tile:a},{tile:b}]);assert.equal(batching.drawCount,1);assert.equal(a.batches[0].parent,null);assert.equal(mesh.count,2);assert.equal(mesh.castShadow,true,'diagnostic path keeps the original shadow settings');
// The previous write was skipped by the renderer. A culled frame and a
// later change in another tile must not lose that pending range.
mesh.instanceMatrix.clearUpdateRanges();mesh.instanceColor.clearUpdateRanges();
a.batches[0].setMatrixAt(0,matrix.makeTranslation(19,0,0));a.batches[0].instanceMatrix.needsUpdate=true;
batching.update([{tile:a},{tile:b}]);batching.update([]);
b.batches[0].setMatrixAt(0,matrix.makeTranslation(39,0,0));b.batches[0].instanceMatrix.needsUpdate=true;
batching.update([{tile:a},{tile:b}]);
assert.deepEqual(mesh.instanceMatrix.updateRanges,[{start:0,count:32}]);
mesh.getMatrixAt(0,matrix);assert.equal(matrix.elements[12],19);
mesh.getMatrixAt(1,matrix);assert.equal(matrix.elements[12],39);
const diagnostic=new T.MeshBasicMaterial({color:0x888888});mesh.material=diagnostic;
const large=tile(Array.from({length:40},(_,i)=>i));batching.add(large);batching.update([{tile:a},{tile:b},{tile:large}]);mesh=batching.meshes[0];assert.equal(mesh.castShadow,true,'capacity growth preserves shadow settings');assert.equal(mesh.material,diagnostic,'capacity growth preserves active editor display modes');assert.equal(mesh.userData.renderMaterial,next);
batching.update([]);assert.equal(mesh.count,0);assert.equal(mesh.visible,false);
const transparent=next.clone();transparent.transparent=true;batching.setMaterials([transparent]);assert.equal(batching.enabled,false,'transparent ordering stays on the original tile path');
batching.setMaterials([next]);assert.equal(batching.enabled,true);
batching.dispose();assert.equal(batching.meshes.length,0);geometry.dispose();
const grass=new T.Mesh(new T.BoxGeometry(4,20,4),new T.MeshStandardMaterial({alphaTest:.5}));grass.userData.isHomeGrass=true;
assert.equal(bakeCanopyShadow(grass),0,'coarse grass-field bounds never bake a false tree canopy');
const spatialGroup=new T.Group(),spatial=new GrassDrawBatches({group:spatialGroup,sources:[source],materials:[material],bounds:new T.Box3(new T.Vector3(-1,-1,-1),new T.Vector3(100,1,1)),onRender:()=>{}});
const leftA=tile([1]),leftB=tile([20]),right=tile([70]);leftA.drawCell=leftB.drawCell='0,0';right.drawCell='1,0';
for(const tile of [leftA,leftB,right])spatial.add(tile);
spatialGroup.updateMatrixWorld(true);spatial.update([{tile:leftA},{tile:leftB},{tile:right}]);
assert.equal(spatial.meshes.length,1);assert.equal(spatial.drawCount,2,'neighbouring tiles merge but a separate single tile keeps its own draw path');
assert.equal(right.batches[0].parent,spatialGroup);assert.equal(leftA.batches[0].parent,null);spatial.dispose();
const highGrass=new T.Mesh(new T.SphereGeometry(1,24,16),material),lowGrass=new T.Mesh(new T.SphereGeometry(1,8,4),material);
assert.equal(registerNativeLevel(highGrass,lowGrass),true);
const lodGroup=new T.Group(),lodDraws=new GrassDrawBatches({group:lodGroup,sources:[highGrass],materials:[material],bounds:new T.Box3(new T.Vector3(-2,-2,-2),new T.Vector3(2,2,2)),onRender:()=>{}});
const makeLodTile=x=>{const mesh=new T.InstancedMesh(highGrass.geometry,material,1);mesh.setMatrixAt(0,new T.Matrix4().makeTranslation(x,0,0));mesh.setColorAt(0,new T.Color(1,.5,.2));return {batches:[mesh],center:new T.Vector3(x,0,0),radius:1,maxTuftRadius:1};};
const lodA=makeLodTile(0),lodB=makeLodTile(1);lodDraws.add(lodA);lodDraws.add(lodB);lodGroup.updateMatrixWorld(true);
const camera=new T.PerspectiveCamera(45,1,.1,1000);camera.position.z=100;camera.updateMatrixWorld();
lodDraws.update([{tile:lodA,distance:98},{tile:lodB,distance:98}],camera);assert.equal(lodDraws.meshes[0].geometry,nativeLevels(highGrass.geometry)[1]);assert.equal(lodDraws.meshes[0].count,2);
const exactMatrices=lodDraws.meshes[0].instanceMatrix.array.slice();nativeLodSettings.enabled=false;lodDraws.update([{tile:lodA,distance:98},{tile:lodB,distance:98}],camera);assert.equal(lodDraws.meshes[0].geometry,highGrass.geometry);assert.deepEqual(lodDraws.meshes[0].instanceMatrix.array,exactMatrices);nativeLodSettings.enabled=true;
camera.position.z=3;camera.updateMatrixWorld();lodDraws.update([{tile:lodA,distance:1},{tile:lodB,distance:1}],camera);assert.equal(lodDraws.meshes[0].geometry,highGrass.geometry,'near grass retains its original clump');lodDraws.dispose();
console.log('PASS grass draw consolidation preserves geometry, exact transforms/colours, wind, contacts/materials, local edits, visibility, transforms and tile fallback');

const farRoot=new T.Group(),farSource=new T.Mesh(new T.BoxGeometry(),material),far=new GrassDrawBatches({group:farRoot,sources:[farSource],materials:[material],bounds:new T.Box3(new T.Vector3(-2,-2,-2),new T.Vector3(120,2,2)),onRender:()=>{}});
const farTiles=[];
for(let i=0;i<4;i++){
 const t=tile([i*20]);t.drawCell=i<2?'0,0':'1,0';t.center=new T.Vector3(i*20,0,0);t.radius=1;t.maxTuftRadius=1;t.batches[0].castShadow=false;farTiles.push(t);far.add(t);
}
farRoot.updateMatrixWorld(true);const farCamera=new T.PerspectiveCamera();farCamera.position.z=300;farCamera.updateMatrixWorld();
const farEntries=farTiles.map(tile=>({tile,distance:290}));
far.update(farEntries,farCamera);assert.equal(far.drawCount,1,'distant cells with the same LOD merge into one draw');
const drawn=()=>farRoot.children.filter(m=>m.visible&&m.count).flatMap(m=>Array.from({length:m.count},(_,i)=>{m.getMatrixAt(i,matrix);return matrix.elements[12];})).sort((a,b)=>a-b);
assert.deepEqual(drawn(),[0,20,40,60],'far merge preserves every selected world instance');
const distantMesh=far.meshes.find(m=>m.visible);const distantVersion=distantMesh.instanceMatrix.version;
far.update(farEntries,farCamera);assert.equal(distantMesh.instanceMatrix.version,distantVersion,'unchanged far buffers stay resident');
far.update(farTiles.map(tile=>({tile,distance:10})),farCamera);assert.equal(far.drawCount,2,'near cells retain their original batches');assert.deepEqual(drawn(),[0,20,40,60]);
far.update(farEntries,farCamera);far.setFarMerging(false);far.update(farEntries,farCamera);assert.equal(far.drawCount,2);assert.deepEqual(drawn(),[0,20,40,60],'disabling far merge leaves no duplicate instances');
far.setFarMerging(true);far.update(farEntries,farCamera);far.setEnabled(false);far.update(farEntries,farCamera);assert.equal(far.drawCount,4);assert.deepEqual(drawn(),[0,20,40,60]);
far.setEnabled(true);far.update(farEntries,farCamera);
const late=tile([300]);late.drawCell='0,0';late.center=new T.Vector3(300,0,0);late.radius=1;late.maxTuftRadius=1;late.batches[0].castShadow=false;late.drawBounds=new T.Box3(new T.Vector3(299,-1,-1),new T.Vector3(301,1,1));far.add(late);
far.update([...farEntries,{tile:late,distance:290}],farCamera);assert.deepEqual(drawn(),[0,20,40,60,300]);assert.ok(far.meshes.find(m=>m.visible).boundingBox.containsPoint(new T.Vector3(300,0,0)),'late tiles expand an existing far batch bound');
far.dispose();
console.log('PASS distant consolidation retains coverage, near batches, stable buffers and diagnostic toggles');

// A structural edit reuses logical tree sources hidden by batching, and bakes
// only once even when a preset places several trees.
let bakes=0;
const ctx={fillRect(){},beginPath(){},arc(){},fill(){},createRadialGradient(){return{addColorStop(){}};}};
globalThis.document={createElement(){bakes++;return{getContext:()=>ctx};}};
const tree=x=>{
  const owner=new T.Group();
  owner.add(new T.Mesh(new T.BoxGeometry(3,4,3),new T.MeshBasicMaterial({alphaTest:.5})));
  owner.position.x=x;owner.updateMatrixWorld(true);return owner;
};
const woods=new T.Group(),one=tree(10),two=tree(20),three=tree(30);
woods.add(one);
const canopies=new FurnitureCanopies(tree(-100));
canopies.rebuild(woods);
const initial=canopyBoundsUniform.value.clone();
one.children[0].visible=false;
canopies.edit([new T.Mesh(new T.BoxGeometry(),new T.MeshBasicMaterial())],[]);
assert.equal(bakes,1,'opaque edits keep the current mask');
canopies.edit([two,three],[]);assert.equal(bakes,2);assert.equal(canopies.count,3);
canopies.edit([],[two,three]);assert.deepEqual(canopyBoundsUniform.value,initial);
one.position.x=35;one.updateMatrixWorld(true);canopies.moved([one]);
assert.equal(canopyBoundsUniform.value.x,initial.x+25);
canopies.edit([],[one]);assert.equal(canopies.count,0);
assert.ok(canopyBoundsUniform.value.x< -100,'removing the last furniture tree restores the environment');
canopyShadowUniform.value.dispose();delete globalThis.document;
