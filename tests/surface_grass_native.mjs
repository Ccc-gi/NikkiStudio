import assert from 'node:assert/strict';
import * as T from 'three';
import {surfaceGrassIndex,surfaceGrassTufts} from '../frontend/surface_grass_scatter.js';
import {installSurfaceDecorations} from '../frontend/surface_decorations.js';
import {placementSupportPoints} from '../frontend/workspace_placement.js';

const density=[0,1,2,0,3,0,1,0,2],desc={mesh:'X6Game/Content/Slope.uasset',resolution:{X:3,Y:3},
  weights:density.map(n=>n<<4),heights:Array(9).fill(32768),types:[{field:2,varieties:[
    {path:'/asset/v1/GrassA.glb',density:1,randomRotation:true,alignToSurface:true,scaling:'LockXY',scale:{X:{Min:.7,Max:1.3},Z:{Min:.9,Max:1.1}}},
    {path:'/asset/v1/GrassB.glb',density:3,randomRotation:true,alignToSurface:true,scaling:'Uniform',scale:{X:{Min:1.1,Max:1.5}}}
  ]}]};
function terrain(){const owner=new T.Group(),mesh=new T.Group(),local=new T.Group(),part=new T.Mesh(new T.BoxGeometry(3,1,3));local.scale.y=.375;local.add(part);mesh.add(local);owner.add(mesh);return {owner,mesh,local,part};}
const scene=new T.Scene(),original=terrain();scene.add(original.owner);
const index=surfaceGrassIndex(desc,original.local,original.part);
// Capture reusable generator values as they are yielded.
function snapshots(){const out=[];for(const t of surfaceGrassTufts(desc,desc.types[0],index,12))if(t)out.push({matrix:t.matrix.clone(),variety:t.varietyIndex});return out;}
const points=snapshots();assert.equal(points.length,9,'the baked density supplies exact clump counts, not a uniform lawn grid');
assert.deepEqual(snapshots().map(t=>t.matrix.toArray()),points.map(t=>t.matrix.toArray()),'reloads keep the same deterministic distribution');
for(const {matrix} of points){const p=new T.Vector3(),q=new T.Quaternion(),s=new T.Vector3();matrix.decompose(p,q,s);
  const x=Math.min(2,Math.floor(p.x+1.5)),z=Math.min(2,Math.floor(p.z+1.5));assert.ok(density[z*3+x]>0,'zero-density gaps stay empty');
  assert.ok(s.y>.69,'native variety scale is preserved rather than compressed into mown lawn');
}
const edge={resolution:{X:1,Y:1},heights:[32868],weights:[3]},edgeIndex=surfaceGrassIndex(edge,original.local,original.part);
assert.equal(edgeIndex.sampleHeight(1.49,1.49),1,'single-cell and last-row edges stay covered');
assert.equal(index.sampleHeight(1.49,1.49),0);
const hole=surfaceGrassIndex({...desc,heights:desc.heights.map((h,i)=>i===4?0:h)},original.local,original.part);
assert.equal(hole.sampleHeight(0,0),null,'a height hole never gets interpolated into a surface');

const requests=[],asset={blueprint:'/Game/Grass/BP_Terrain',path:'/asset/v1/Terrain.glb',components:[{package:desc.mesh}]};
let release;
globalThis.fetch=async url=>{requests.push(String(url));if(String(url).endsWith('/late'))return await new Promise(resolve=>{release=()=>resolve(new Response(JSON.stringify({components:[desc]})));});return new Response(JSON.stringify({components:[desc]}));};
const geometry=new T.BoxGeometry(.3,.6,.3),model=new T.Group();model.add(new T.Mesh(geometry,new T.MeshStandardMaterial({color:0x527a32})));
const attach=installSurfaceDecorations({getModel:async()=>({scene:model}),prepareMaterial:async(path,options,quality)=>({quality}),
  assignMaterials:(root,data)=>root.traverse(o=>{if(o.isMesh){o.material=o.material.clone();o.material.userData.textureQuality=data.quality;}}),clone:o=>o.clone(true)});
const supports=placementSupportPoints([original.owner]);
await attach(original.mesh,'test',asset,'original');assert.ok(requests[0].includes('/api/decorations/v1/test'),'plans stay version-bound');
const camera=new T.PerspectiveCamera(50,1,.1,5000);camera.position.set(0,5,8);camera.lookAt(0,0,0);
function settle(expected){for(let i=0;i<200;i++)attach.update(camera,true);assert.equal(attach.stats().instances,expected);}
settle(9);assert.deepEqual(placementSupportPoints([original.owner]),supports,'generated grass never changes placement support');
const matrices=[];original.owner.traverse(o=>{if(o.isInstancedMesh)matrices.push(Array.from(o.instanceMatrix.array));});
await attach.setTextureQuality('preview');
let n=0;original.owner.traverse(o=>{if(o.isInstancedMesh)assert.deepEqual(Array.from(o.instanceMatrix.array),matrices[n++]);});
const copied=original.owner.clone(true);copied.position.x=6;scene.add(copied);attach.sync(copied);
for(let i=0;i<8;i++)await Promise.resolve();settle(18);
scene.remove(original.owner);attach.update(camera,true);assert.ok(attach.stats().drawn<=9,'detached undo-cached owners spend no draw budget');
const pending=terrain();scene.add(pending.owner);const late=attach(pending.mesh,'late',asset,'preview');
await Promise.resolve();attach.clear();release();await late;
assert.equal(attach.stats().fields,0,'clearing a scene cancels late attachment results');
assert.equal(pending.local.children.length,1);
console.log('PASS native density gaps/scales, stable scattering, height edges, versioning, quality, clones, support isolation and late cancellation');
