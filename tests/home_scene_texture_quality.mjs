import assert from 'node:assert/strict';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

const modelUrl='http://localhost/test-home.glb';
const slots={ExportedSlot:{name:'ResolvedSlot',tint:[.4,.5,.3],variants:{}}};
const requests=[];
const component=(instances)=>({path:modelUrl,package:'/Garden/Test.uasset',location:{},rotation:{},scale:{},instances});
globalThis.fetch=async url=>{requests.push(String(url));return new Response(JSON.stringify(String(url)==='/api/home-scene?materials=1'
  ?{schema:1,components:[component([{},{}]),component(Array.from({length:12},()=>({})))],materials:{[modelUrl]:slots},shoreLayers:{},splines:[]}
  :{}),{status:200});};
globalThis.location={href:'http://localhost/'};
const {loadHomeScene}=await import('../frontend/home_scene.js');
const geometry=new T.BoxGeometry();let modelLoads=0;
const originalLoad=GLTFLoader.prototype.parseAsync;
GLTFLoader.prototype.parseAsync=async()=>{
  modelLoads++;const model=new T.Group();model.add(new T.Mesh(geometry,new T.MeshStandardMaterial({name:'ExportedSlot'})));
  return {scene:model};
};
try{
  const groundMaterial=new T.MeshStandardMaterial();
  const scene=new T.Scene(),ground={ready:Promise.resolve(),materialForQuality:async()=>groundMaterial};
  const root=await loadHomeScene(scene,ground,{quality:'original'}),meshes=[];
  root.traverse(o=>{if(o.isMesh)meshes.push(o);});
  assert.equal(modelLoads,1,'repeated components share one original model');
  assert.equal(meshes.length,3,'the scene includes cloned and instanced components');
  assert.ok(meshes.some(m=>m.isInstancedMesh));
  const matrices=meshes.map(m=>m.isInstancedMesh?Array.from(m.instanceMatrix.array):m.matrix.toArray());
  const initialMaterials=meshes.map(m=>m.material);
  for(const quality of ['preview','light','original']){
    await root.setTextureQuality(quality);
    assert.equal(root.userData.textureQuality,quality);
    meshes.forEach((m,i)=>{
      assert.equal(m.material.userData.textureQuality,quality,'every clone and batch receives the selected material');
      assert.equal(m.geometry,geometry,'quality switching preserves shared geometry');
      assert.deepEqual(m.isInstancedMesh?Array.from(m.instanceMatrix.array):m.matrix.toArray(),matrices[i],'instances and transforms remain unchanged');
      assert.equal(m.userData.renderMaterial,m.material,'future view-mode changes use the updated material');
    });
  }
  assert.deepEqual(meshes.map(m=>m.material),initialMaterials,'returning to fine reuses the original material bundle');
  assert.ok(!requests.includes('/furniture_dye_manifest.json'),'embedded variants do not need the furniture dye manifest');
  assert.ok(meshes.every(m=>m.material.name==='ResolvedSlot'),'the batched material plan is applied');
  assert.equal(modelLoads,1,'switching quality never reloads geometry');
}finally{GLTFLoader.prototype.parseAsync=originalLoad;}
console.log('PASS initial fine loading and live quality switching for cloned/instanced home components without geometry reload');
