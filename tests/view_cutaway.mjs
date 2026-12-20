import assert from 'node:assert/strict';
import * as T from 'three';
import {applyViewCutaway,createViewCutaway} from '../frontend/view_cutaway.js';

const camera=new T.PerspectiveCamera(60,2,.1,100);
camera.position.z=5;
const mesh=new T.Mesh(new T.BoxGeometry(),new T.MeshStandardMaterial());
mesh.visible=false; // logical source rendered by a furniture batch
const owner=new T.Group().add(mesh);
owner.updateWorldMatrix(true,true);
const entry={owner,meshes:[mesh],batched:new Set([mesh]),bounds:new T.Box3().setFromObject(owner)};
let calls=0,drawScene;
const renderer={
  shadowMap:{enabled:true},target:null,color:new T.Color(0xaabbcc),alpha:.7,
  getDrawingBufferSize(out){return out.set(900,450);},
  getRenderTarget(){return this.target;},setRenderTarget(target){this.target=target;},
  getClearColor(out){return out.copy(this.color);},getClearAlpha(){return this.alpha;},
  setClearColor(color,alpha){this.color.set(color);this.alpha=alpha;},
  clear(){},render(scene){calls++;drawScene=scene;}
};
const view=createViewCutaway(renderer),batchRender=new T.Mesh();
applyViewCutaway(mesh.material);
const shader={uniforms:{},fragmentShader:T.ShaderLib.standard.fragmentShader,vertexShader:T.ShaderLib.standard.vertexShader};
mesh.material.onBeforeCompile(shader);
const mode=shader.uniforms.cutawayMode;
const ground=new T.Mesh(new T.PlaneGeometry(12,12),new T.MeshStandardMaterial({name:'MI_NH_Ground_12'}));
view.setTerrain(new T.Group().add(ground));
view.update(camera,entry,false,[{batch:{render:batchRender}}]);
assert.equal(calls,1);assert.equal(mode.value,1);assert.ok(view.revealed.has(batchRender));
assert.equal(drawScene.children[0].children[0].material.colorWrite,false);
assert.equal(drawScene.children[1].visible,true);
assert.equal(renderer.target,null);assert.equal(renderer.color.getHex(),0xaabbcc);
assert.equal(renderer.alpha,.7);assert.equal(renderer.shadowMap.enabled,true);
view.end();assert.equal(mode.value,0);
view.update(camera,entry,false);assert.equal(calls,1,'static selection reuses mask');
camera.position.x+=1;view.update(camera,entry,false);assert.equal(calls,2);
owner.position.x+=1;owner.updateWorldMatrix(true,true);view.update(camera,entry,false);assert.equal(calls,3);
view.update(camera,null,true);assert.equal(mode.value,2);assert.equal(view.revealed.size,0);
view.update(camera,null,false);assert.equal(mode.value,0);assert.equal(calls,3);
view.dispose();
console.log('PASS selected-surface depth mask, terrain depth, cached transforms, batch exemption and near-leaf mode');
