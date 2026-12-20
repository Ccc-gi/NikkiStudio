import assert from 'node:assert/strict';
import {Scene,Group,Mesh,BoxGeometry,MeshBasicMaterial,PerspectiveCamera,InstancedMesh,Color,Texture,DirectionalLight,BackSide} from 'three';
import {compileVisible} from '../frontend/shader_warmup.js';
const scene=new Scene(),camera=new PerspectiveCamera(),hidden=new Group();
const mesh=()=>new Mesh(new BoxGeometry(),new MeshBasicMaterial());
const source=mesh(),batch=mesh(),child=mesh(),otherLayer=mesh();
source.visible=false;hidden.visible=false;hidden.add(child);otherLayer.layers.set(1);
scene.add(source,batch,hidden,otherLayer);
const hdr={name:'HDR'},previous={name:'previous'};let current=previous,finish;
const renderer={
  getRenderTarget:()=>current,getActiveCubeFace:()=>2,getActiveMipmapLevel:()=>1,
  setRenderTarget(target,face,mip){current=target;if(target===previous){assert.equal(face,2);assert.equal(mip,1);}},
  compileAsync(root,view,target){
  assert.equal(current,hdr,'compile the same HDR variant used by the composer');
  assert.equal(view,camera);assert.equal(target,scene);
  const drawn=[];root.traverse(o=>{if(o.isMesh)drawn.push(o);});
  assert.deepEqual(drawn,[batch]);
  return new Promise(resolve=>{finish=resolve;});
}};
const pending=compileVisible(renderer,scene,camera,hdr);
assert.equal(current,previous,'restore the render target before asynchronous compilation finishes');
finish();await pending;
renderer.compileAsync=()=>{throw Error('compile failure');};
assert.throws(()=>compileVisible(renderer,scene,camera,hdr),/compile failure/);
assert.equal(current,previous,'restore after a synchronous compile failure too');
assert.equal(batch.parent,scene);assert.equal(child.parent,hidden);
assert.equal(source.visible,false);assert.equal(hidden.visible,false);
console.log('PASS shader warmup excludes hidden source meshes and preserves the live scene');

const regular=batch.clone(),instance=new InstancedMesh(batch.geometry,batch.material,2);
const tinted=new InstancedMesh(batch.geometry,batch.material,2);tinted.setColorAt(0,new Color());
scene.add(regular,instance,tinted);
const oldProgram={isReady:()=>true,getUniforms:()=>assert.fail('already present')};
let reflected=0;
renderer.info={programs:[oldProgram]};
renderer.compileAsync=async root=>{
  const drawn=[];
  root.traverse(o=>{if(o.isMesh)drawn.push(o);});
  assert.deepEqual(drawn,[batch,instance,tinted],'copies share preparation but different instance layouts need their own program');
  renderer.info.programs.push(
    {isReady:()=>true,getUniforms:()=>{reflected++;}},
    {isReady:()=>false,getUniforms:()=>assert.fail('unready shader would block')});
  return root;
};
await compileVisible(renderer,scene,camera,hdr);
assert.equal(reflected,1);
assert.equal(current,previous);

const sun=new DirectionalLight(),cutout=mesh(),custom=mesh();
scene.add(sun,cutout,custom);
for(const m of [source,batch,regular,instance,otherLayer,cutout,custom])m.castShadow=true;
custom.customDepthMaterial=custom.material;
cutout.material.map=new Texture();cutout.material.alphaToCoverage=true;
const temporary=new Set(),original=batch.material;
renderer.shadowMap={enabled:true};
let shadowPasses=0;
renderer.compileAsync=async(root,view,target=root)=>{
  assert.equal(view,camera);
  if(target===scene)return root;
  shadowPasses++;
  const lights=[],depths=[];
  target.traverseVisible(o=>lights.push(o));
  root.traverse(o=>depths.push(o));
  assert.equal(target.fog,undefined);
  assert.deepEqual(lights,[sun]);
  assert.deepEqual(depths.map(o=>Object.getPrototypeOf(o)),[batch,instance,cutout]);
  assert.equal(temporary.size,3);
  assert.ok(depths.every(o=>temporary.has(o.material)&&o.material.isMeshDepthMaterial));
  assert.equal(depths[0].material.side,BackSide);
  assert.equal(depths[2].material.map,cutout.material.map);
  assert.equal(depths[2].material.alphaTest,.5);
  return root;
};
await compileVisible(renderer,scene,camera,hdr,temporary);
assert.equal(shadowPasses,1);
assert.equal(batch.material,original);
assert.equal(batch.parent,scene);
assert.equal(current,previous);
for(const m of temporary)m.dispose();
renderer.shadowMap.enabled=false;
await compileVisible(renderer,scene,camera,hdr,new Set());
assert.equal(shadowPasses,1,'skip depth preparation when shadows are disabled');
console.log('PASS depth programs share shadow variants without changing live meshes');
