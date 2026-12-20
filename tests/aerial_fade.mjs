import assert from 'node:assert/strict';
import * as T from 'three';
import {applyAerialFade,updateAerialView,aerialUniform,aerialFocusUniform} from '../frontend/aerial_fade.js';
import {matchHomeFloorGrass} from '../frontend/home_scene.js';

const camera=new T.PerspectiveCamera(),target=new T.Vector3(10,3,20);
camera.position.copy(target).add(new T.Vector3(0,0,100));
updateAerialView(camera,target);
assert.equal(aerialFocusUniform.value,100,'the clear subject plane follows the orbit target');
camera.position.copy(target).add(new T.Vector3(0,400,300));
updateAerialView(camera,target);
assert.equal(aerialFocusUniform.value,500,'pulling back moves the protected subject plane too');
assert.ok(aerialUniform.value>0&&aerialUniform.value<1,'overview fade stays restrained but visible');

function shader(){return {uniforms:{},vertexShader:T.ShaderLib.standard.vertexShader,fragmentShader:T.ShaderLib.standard.fragmentShader};}
let priorCalls=0;
const furniture=new T.MeshStandardMaterial();
furniture.onBeforeCompile=()=>{priorCalls++;};
applyAerialFade(furniture);applyAerialFade(furniture);
const a=shader();furniture.onBeforeCompile(a);
assert.equal(priorCalls,1,'repeated preparation preserves one copy of the prior shader hook');
assert.equal(a.uniforms.uAerialFocusDepth,aerialFocusUniform);
assert.equal(a.uniforms.uAerialScale,aerialUniform);
assert.equal((a.fragmentShader.match(/uniform float uAerialFocusDepth/g)||[]).length,1,'shared GLSL is injected once');
assert.doesNotMatch(a.fragmentShader,/\}#\s*(?:define|if)/,'injected GLSL leaves preprocessor directives on their own line');
assert.match(a.fragmentShader,/aerialColour\(gl_FragColor.rgb,vAerialDepth\)/,'furniture uses the focus-aware fade');

const floor=new T.MeshStandardMaterial();floor.name='MI_NH_Ground_12';
const root=new T.Group();root.add(new T.Mesh(new T.PlaneGeometry(),floor));
applyAerialFade(floor);
assert.notEqual(floor.userData.aerial,true,'generic shading leaves the specialised lawn alone');
matchHomeFloorGrass(root);
const b=shader();root.children[0].material.onBeforeCompile(b);
assert.match(b.fragmentShader,/lawnTint\(floorGrassPosition.xz\)/);
assert.equal(b.uniforms.uAerialFocusDepth,a.uniforms.uAerialFocusDepth,'floor and furniture share the same subject plane');
assert.equal(b.uniforms.uAerialScale,a.uniforms.uAerialScale);
assert.equal((b.fragmentShader.match(/uniform float uAerialFocusDepth/g)||[]).length,1,'the lawn does not double-apply aerial perspective');
assert.match(b.fragmentShader,/aerialColour\(gl_FragColor.rgb,floorViewDepth\)/,'floor uses the same post-lighting colour space as furniture');
for(const shader of [a,b]){
  assert.equal((shader.fragmentShader.match(/vFogDepth-40\.0/g)||[]).length,1,'daylight fog has the same 40 m clear zone on terrain and furniture');
}
console.log('PASS focus-relative aerial perspective, overview restraint and shared floor/furniture shader uniforms');
