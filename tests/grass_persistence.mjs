import assert from 'node:assert/strict';
import * as T from 'three';
import {createGrassField,budgetGrass,grassDensity} from '../frontend/grass_field.js';
import {createGrassOccupancy} from '../frontend/grass_occupancy.js';

const height=(x,z)=>Math.abs(x)<=50&&Math.abs(z)<=50?{y:0}:null;
const root=new T.Group(),changed=[];
const occupancy=createGrassOccupancy(height,cells=>changed.push(cells.size));
const box=(x,y,z,w,h,d)=>{
  const owner=new T.Group(),mesh=new T.Mesh(new T.BoxGeometry(w,h,d));
  mesh.position.set(x,y,z);owner.add(mesh);root.add(owner);return owner;
};
function finishMask(){for(let i=0;occupancy.pending&&i<10000;i++)occupancy.update(4);assert.equal(occupancy.pending,0);}
const slab=box(0,.1,0,8,.2,8);
occupancy.syncObjects(root);finishMask();
assert.ok(occupancy.blocked(0,0),'a floor slab clears its interior');
assert.equal(occupancy.blocked(7,0),false,'a slab only masks its own footprint');
const table=box(15,1,0,6,.2,6);
for(const x of [-2.7,2.7])for(const z of [-2.7,2.7]){
  const leg=new T.Mesh(new T.BoxGeometry(.4,1,.4));leg.position.set(15+x,.5,z);table.add(leg);
}
occupancy.syncObjects(root);finishMask();
assert.equal(occupancy.blocked(15,0),false,'grass remains under the raised table top');
assert.ok(occupancy.blocked(17.7,2.7),'table legs clear their contact points');
const floating=box(-15,4,0,6,1,6);
occupancy.syncObjects(root);finishMask();assert.equal(occupancy.blocked(-15,0),false,'floating furniture leaves grass');
const buried=box(30,1,0,6,4,6);
occupancy.syncObjects(root);finishMask();assert.ok(occupancy.blocked(30,0),'a buried solid base masks its interior, not just its edges');
const overlap=box(0,.1,0,4,.2,4);
occupancy.syncObjects(root);finishMask();root.remove(slab);occupancy.syncObjects(root);finishMask();
assert.ok(occupancy.blocked(0,0),'removing one overlapping object keeps the other footprint');
overlap.position.x=9;occupancy.updateObjects([overlap]);finishMask();
assert.equal(occupancy.blocked(0,0),false,'moving furniture restores grass at its old position');
assert.ok(occupancy.blocked(9,0),'the moved footprint masks its new position');
const missesBeforeUndo=occupancy.cacheStats.misses;
overlap.position.x=0;occupancy.updateObjects([overlap]);finishMask();assert.ok(occupancy.blocked(0,0),'undo restores the old footprint');
assert.equal(occupancy.cacheStats.misses,missesBeforeUndo,'undo reuses the exact cached footprint');
assert.ok(occupancy.cacheStats.hits>0);
root.remove(overlap);occupancy.syncObjects(root);finishMask();assert.equal(occupancy.blocked(0,0),false,'deleting restores grass');
assert.ok(changed.length>0);
occupancy.updateObjects([overlap]);occupancy.removeObjects([overlap]);finishMask();
assert.equal(occupancy.blocked(0,0),false,'cancel a queued addition before its footprint is ready');
occupancy.updateObjects([overlap]);finishMask();
occupancy.removeObjects([overlap]);occupancy.updateObjects([overlap]);finishMask();
assert.ok(occupancy.blocked(0,0),'undo a removal before the next grass update');
occupancy.removeObjects([overlap]);finishMask();
assert.equal(occupancy.blocked(0,0),false,'incremental removal restores the ground');

const cachedGeometry=new T.BoxGeometry(2,.2,2),cacheRoot=new T.Group(),cacheOwner=new T.Group();cacheOwner.add(new T.Mesh(cachedGeometry));cacheRoot.add(cacheOwner);
const cached=createGrassOccupancy(height,()=>{},{cacheEntries:2,cacheCells:10000});
const settle=()=>{for(let i=0;cached.pending&&i<10000;i++)cached.update(4);assert.equal(cached.pending,0);};
cached.syncObjects(cacheRoot);settle();const initialMisses=cached.cacheStats.misses;
const twin=cacheOwner.clone(true);cacheRoot.add(twin);cached.syncObjects(cacheRoot);settle();assert.equal(cached.cacheStats.misses,initialMisses,'shared geometry at the same transform reuses contact data');
cacheOwner.children[0].position.x=8;cached.updateObjects([cacheOwner]);settle();assert.ok(cached.blocked(8,0),'child transforms invalidate contact data even if the owner did not move');
cacheRoot.remove(twin);cached.syncObjects(cacheRoot);settle();assert.equal(cached.blocked(0,0),false);
cachedGeometry.translate(4,0,0);cached.updateObjects([cacheOwner]);settle();assert.ok(cached.blocked(12,0));assert.equal(cached.blocked(8,0),false,'geometry revisions invalidate contact data');
assert.ok(cached.cacheStats.entries<=2&&cached.cacheStats.cells<=10000,'contact cache stays bounded');
const rebuilt=cacheOwner.clone(true);cacheRoot.remove(cacheOwner);cacheRoot.add(rebuilt);const missBeforeRebuild=cached.cacheStats.misses;
cached.syncObjects(cacheRoot);assert.equal(cached.pending,0,'rebuilding identical scene nodes transfers completed contact ownership immediately');
assert.equal(cached.cacheStats.misses,missBeforeRebuild);assert.equal(cached.cacheStats.transfers,1);assert.ok(cached.blocked(12,0));
cacheRoot.remove(rebuilt);cached.syncObjects(cacheRoot);settle();assert.equal(cached.blocked(12,0),false,'transferred ownership still deletes cleanly');

const geometry=new T.BoxGeometry(.1,.5,.1),source=new T.Mesh(geometry,new T.MeshBasicMaterial());source.updateMatrixWorld(true);
const group=new T.Group(),matrix=new T.Matrix4(),tint=new T.Color(.4,.6,.3);
const a=new T.Vector3(-50,0,-50),b=new T.Vector3(50,0,-50),c=new T.Vector3(50,0,50),d=new T.Vector3(-50,0,50);
const field=createGrassField({group,index:{triangles:[{a,b,c},{a,b:c,c:d}]},sources:[source],materials:[source.material],sampleHeight:height,
  makeTuft(ix,iz){const x=(ix+.5)*.82,z=(iz+.5)*.82;if(!height(x,z))return null;matrix.makeTranslation(x,0,z);return {matrix,tint,rank:((Math.imul(ix,73856093)^Math.imul(iz,19349663))>>>0)/4294967296};}});
const camera=new T.PerspectiveCamera(50,1,.1,5000);camera.position.set(0,300,.001);camera.lookAt(0,0,0);
function finishField(){for(let i=0;i<10000;i++){field.update(camera,true);if(group.userData.state==='ready'&&!group.userData.pendingObjects&&!group.userData.pendingTiles&&!group.userData.prefetchBuildTiles)return;}assert.fail('field failed to settle');}
finishField();const total=group.userData.instanceCount;
field.update(camera,true);assert.equal(group.userData.reusedView,true,'stationary fields reuse selected prefixes while render callbacks keep wind alive');
field.setViewCaching(false);field.update(camera,true);assert.equal(group.userData.reusedView,false);
field.setViewCaching(true);field.update(camera,true);field.update(camera,true);assert.equal(group.userData.reusedView,true);
field.update(camera,true,.2);assert.equal(group.userData.reusedView,false,'density changes invalidate the stationary view');field.update(camera,true);
field.update(camera,false);assert.equal(group.visible,false);field.update(camera,true);assert.equal(group.visible,true,'reenabling vegetation restores the active view');
assert.ok(total>10000,'the entire floor is resident, beyond the former 17000-tuft camera pool');
const resident=field.residentBuffers().map(parts=>parts.map(array=>Array.from(array)));
const buffers=field.batchList.map(({batch})=>[batch.instanceMatrix.version,Array.from(batch.instanceMatrix.array)]);
const revision=group.userData.bufferRevision;
for(const position of [[100,80,100],[-100,200,-100],[0,900,0],[0,8,15]]){
  camera.position.fromArray(position);camera.lookAt(0,0,0);field.update(camera,true);
  assert.equal(group.userData.instanceCount,total,'camera movement never removes world tufts');
  assert.equal(group.userData.bufferRevision,revision,'camera motion never rebuilds instance buffers');
  assert.ok(field.batchList.filter(({batch})=>batch.visible).every(({batch})=>batch.count>0),'even aerial LOD retains grass in every visible tile');
  assert.ok(group.userData.drawnCount<=group.userData.drawBudget,'screen-visible grass respects a total GPU budget');
}
assert.deepEqual(field.residentBuffers().map(parts=>parts.map(array=>Array.from(array))),resident,'camera culling preserves every resident transform while draw buffers may compact');
const editedVersions=field.batchList.map(({batch})=>batch.instanceMatrix.version);
const furniture=new T.Group(),floor=box(0,.1,0,8,.2,8);furniture.add(floor);field.occupancy.syncObjects(furniture);finishField();
assert.ok(group.userData.availableCount<total,'contact masks remove only occupied tufts');
const texture=field.contactUniforms.texture.value;
assert.ok(texture.image.data.some(v=>v===255),'the GPU contact mask also clips blades rooted outside the occupied region');
assert.ok(texture.updateRanges.length>0,'contact edits upload local texture ranges');
const edited=field.batchList.filter(({batch},i)=>batch.instanceMatrix.version!==editedVersions[i]).length;
assert.ok(edited>0&&edited<field.batchList.length,'only intersecting tile buffers are updated');
furniture.remove(floor);field.occupancy.syncObjects(furniture);finishField();
assert.equal(group.userData.availableCount,total,'removing furniture restores all resident tufts');
assert.equal(texture.image.data.some(v=>v===255),false,'removing furniture clears the GPU mask too');
field.dispose();geometry.dispose();
console.log('PASS resident grass, aerial LOD, stable camera buffers, local updates, contact geometry, overlap/move/delete/undo');
const crowded=Array.from({length:193},(_,i)=>({distance:i<4?0:80,wanted:900}));
budgetGrass(crowded,8000);
assert.ok(crowded.reduce((n,t)=>n+t.count,0)<=8000);
assert.ok(crowded.every(t=>t.count>0),'budgeting never clears an entire visible tile');
assert.equal(crowded[0].count,900,'nearby grass keeps full density when its protected budget permits');
assert.equal(grassDensity(0,.2),1,'GPU adaptation never thins grass at the camera');
assert.equal(grassDensity(12,.35),1,'close lawn remains at full density');
const nearHeavy=[...Array.from({length:4},()=>({distance:0,wanted:1600})),...Array.from({length:40},()=>({distance:80,wanted:300}))];
budgetGrass(nearHeavy,8000);
assert.ok(nearHeavy.slice(0,4).every(t=>t.count===1600),'far grass yields budget before near grass is thinned');
assert.ok(nearHeavy.reduce((n,t)=>n+t.count,0)<=8000);
