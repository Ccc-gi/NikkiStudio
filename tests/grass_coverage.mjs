import assert from 'node:assert/strict';
import * as T from 'three';
import {createGrassField} from '../frontend/grass_field.js';
import {createGrassCoverGeometry} from '../frontend/grass_cover.js';
import {vegetationSettings} from '../frontend/vegetation_settings.js';
const geometry=new T.BoxGeometry(.7,.3,.7),material=new T.MeshStandardMaterial(),source=new T.Mesh(geometry,material);source.updateMatrixWorld();geometry.computeBoundingBox();
const proxyGeometry=createGrassCoverGeometry(geometry.boundingBox),proxy=new T.Mesh(proxyGeometry,material);proxy.updateMatrixWorld();assert.equal(proxyGeometry.attributes.position.count/3,6,'one persistent distant clump uses six triangles');
const group=new T.Group(),a=new T.Vector3(-50,0,-50),b=new T.Vector3(50,0,-50),c=new T.Vector3(50,0,50),d=new T.Vector3(-50,0,50),matrix=new T.Matrix4(),tint=new T.Color(.5,.7,.4),height=(x,z)=>Math.abs(x)<=50&&Math.abs(z)<=50?{y:0}:null;
const field=createGrassField({group,index:{triangles:[{a,b,c},{a,b:c,c:d}]},sources:[source],materials:[material],coverage:{sources:[proxy],materials:[material]},sampleHeight:height,
 makeTuft(ix,iz){const x=(ix+.5)*.82,z=(iz+.5)*.82;if(!height(x,z))return null;matrix.makeTranslation(x,0,z);return {matrix,tint,rank:((Math.imul(ix,73856093)^Math.imul(iz,19349663))>>>0)/4294967296};}});
const camera=new T.PerspectiveCamera(50,1,.1,5000);camera.position.set(0,900,0);camera.lookAt(0,0,0);
function settle(){for(let i=0;i<10000;i++){field.update(camera,true,1,5);if(group.userData.state==='ready'&&!group.userData.pendingObjects&&!group.userData.pendingTiles)return;}assert.fail('coverage did not settle');}
settle();const total=group.userData.availableCount;
assert.ok(total>8000);assert.equal(group.userData.drawnCount,total,'aerial grass keeps every clump instead of thinning to the detailed-model budget');assert.equal(group.userData.coverageCount+group.userData.detailedCount,total);
const occupied=new Set(),instance=new T.Matrix4();let actual=0;
group.traverseVisible(mesh=>{if(!mesh.isInstancedMesh)return;for(let i=0;i<mesh.count;i++){mesh.getMatrixAt(i,instance);occupied.add(instance.elements[12]+','+instance.elements[14]);actual++;}});
assert.equal(actual,total);assert.equal(occupied.size,total,'native prefixes and reversed proxy suffixes cover every clump exactly once');
const budget=vegetationSettings.budget;vegetationSettings.budget=2500;field.update(camera,true,.2);assert.equal(group.userData.drawnCount,total,'light quality changes detail, not ground coverage');
camera.position.set(0,2,8);camera.lookAt(0,0,0);field.update(camera,true);assert.ok(group.userData.detailedCount<=2500);assert.ok(group.userData.coverageCount>0,'medium and distant ground retains cheap clumps');
camera.position.set(0,900,0);camera.lookAt(0,0,0);
const furniture=new T.Group(),slab=new T.Mesh(new T.BoxGeometry(10,.2,10));furniture.add(slab);field.occupancy.syncObjects(furniture);settle();assert.ok(group.userData.availableCount<total);assert.equal(group.userData.drawnCount,group.userData.availableCount,'furniture clears distant grass too');
furniture.remove(slab);field.occupancy.syncObjects(furniture);settle();assert.equal(group.userData.drawnCount,total,'removing furniture restores every distant clump');
const changedMaterial=material.clone();field.setCoverageMaterials([changedMaterial]);field.update(camera,true);group.traverse(mesh=>{if(mesh.isMesh&&mesh.geometry===proxyGeometry)assert.equal(mesh.material,changedMaterial);});
field.update(camera,false);assert.equal(group.visible,false);field.update(camera,true);assert.equal(group.visible,true);assert.equal(group.userData.drawnCount,total);
// Occupancy can complete before the first tile publishes. The entire tile may
// be underneath a floor, including its distant cover instances.
const blockedGroup=new T.Group();
const blocked=createGrassField({group:blockedGroup,index:{triangles:[{a,b,c},{a,b:c,c:d}]},
  sources:[source],materials:[material],coverage:{sources:[proxy],materials:[material]},sampleHeight:height,
  *scatter(){yield {matrix:new T.Matrix4(),tint,rank:0};}});
blocked.occupancy.updateObjects([slab]);
while(blocked.occupancy.pending)blocked.occupancy.update(2);
blocked.update(camera,true,1,50);
assert.equal(blockedGroup.userData.availableCount,0);
assert.equal(blockedGroup.userData.drawnCount,0);
blocked.occupancy.removeObjects([slab]);
while(blocked.occupancy.pending)blocked.occupancy.update(2);
blocked.update(camera,true,1,50);
assert.equal(blockedGroup.userData.availableCount,1);
assert.equal(blockedGroup.userData.drawnCount,1);
const resident=blocked.batchList[0].batch;
assert.deepEqual([...resident.instanceColor.array],Array.from(new Float32Array(tint.toArray())));
blocked.dispose();
vegetationSettings.budget=budget;field.dispose();geometry.dispose();proxyGeometry.dispose();material.dispose();changedMaterial.dispose();
console.log('PASS persistent ground coverage, six-triangle clumps, quality budgets, contact edits and material switching');
