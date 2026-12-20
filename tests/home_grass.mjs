import assert from 'node:assert/strict';
import * as T from 'three';
globalThis.fetch=async()=>new Response(JSON.stringify({configs:{},materials:{}}),{status:200});
const {indexFloor,floorHeight}=await import('../frontend/home_grass.js');

const scene=new T.Group(),geo=new T.PlaneGeometry(10,10);
geo.rotateX(-Math.PI/2);
const floor=new T.Mesh(geo,new T.MeshBasicMaterial());floor.material.name='MI_NH_Ground_12';floor.position.set(20,2,-8);scene.add(floor);
const other=new T.Mesh(geo,new T.MeshBasicMaterial());other.position.y=8;scene.add(other);
const index=indexFloor(scene);
assert.ok(index.triangles.length>0);
assert.equal(floorHeight(index,20,-8).y,2,'sample actual transformed floor height');
assert.equal(floorHeight(index,0,0),null,'do not grow grass outside the floor');
assert.equal(floorHeight(index,20,-8).normal.y,1,'align grass to the floor normal');
console.log('game floor grass sampling ok');

const {GLTFLoader}=await import('three/addons/loaders/GLTFLoader.js');
const {createHomeGrass}=await import('../frontend/home_grass.js');
const {updateMaterialManifest,updateDyeManifest}=await import('../frontend/furniture_materials.js');
const grassPath='/asset/test/Grass/S_NHNature_Grass_03.glb';
globalThis.fetch=async url=>new Response(JSON.stringify(String(url)==='/api/home-floor'
  ?{path:'/asset/test/Floor.glb'}:String(url).startsWith('/api/decorations/')
    ?{components:[{types:[{path:'/LGT_Grass_Common_Home.uasset',varieties:[{path:grassPath}]}]}]}
    :{configs:{},materials:{}}),{status:200});
updateMaterialManifest({[grassPath]:{ExportedSlot:{name:'GrassSlot',tint:[.4,.6,.3]}}});
updateDyeManifest({configs:{},materials:{},parts:{}});
const originalLoad=GLTFLoader.prototype.loadAsync;
GLTFLoader.prototype.loadAsync=async()=>{const root=new T.Group();root.add(new T.Mesh(new T.BoxGeometry(.1,.5,.1),new T.MeshStandardMaterial({name:'ExportedSlot'})));return {scene:root};};
try{
  const rendered=new T.Scene(),grass=await createHomeGrass(rendered,scene,{quality:'original'});
  const camera=new T.PerspectiveCamera(50,1,.1,5000);camera.position.set(20,200,-8);camera.lookAt(20,2,-8);
  for(let i=0;i<1000&&grass.group.userData.state!=='ready';i++)grass.update(camera,true);
  assert.equal(grass.group.userData.state,'ready');
  assert.ok(grass.group.userData.instanceCount>0,'the real grass constructor keeps grass at aerial camera heights');
  assert.equal(grass.group.userData.style,'mown-lawn');
  const batches=grass.group.children,matrices=batches.map(b=>Array.from(b.instanceMatrix.array));
  const tuft=new T.Matrix4(),tuftPosition=new T.Vector3(),tuftRotation=new T.Quaternion(),tuftScale=new T.Vector3();
  for(const batch of batches)for(let i=0;i<batch.count;i++){
    batch.getMatrixAt(i,tuft);tuft.decompose(tuftPosition,tuftRotation,tuftScale);
    assert.ok(tuftScale.y>=.219&&tuftScale.y<=.261,'short blades retain a slightly upright profile without tall stalks');
    assert.ok(tuftScale.x>=.519&&tuftScale.x<=.551,'narrower tufts avoid flattened lateral leaves');
  }
  for(const quality of ['preview','light','original']){
    await grass.setTextureQuality(quality);
    assert.equal(grass.group.userData.textureQuality,quality);
    const shader={uniforms:{},vertexShader:T.ShaderLib.standard.vertexShader,fragmentShader:T.ShaderLib.standard.fragmentShader};
    batches[0].material.onBeforeCompile(shader);
    assert.equal(shader.uniforms.uGrassTipAxis.value.y,4,'normalize against actual model tip height');
    assert.match(shader.fragmentShader,/lawnTint\(vHomeGrassXZ\)/,'tufts follow terrain colour at every quality');
    batches.forEach((b,i)=>assert.deepEqual(Array.from(b.instanceMatrix.array),matrices[i],'texture quality switching preserves persistent grass positions'));
  }
  grass.dispose();assert.equal(rendered.children.length,0);
}finally{GLTFLoader.prototype.loadAsync=originalLoad;}
console.log('PASS original grass model construction, aerial persistence, quality switching and disposal');
