import assert from 'node:assert/strict';
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {loadHomeRiver,configureWater} from '../frontend/home_river.js';

function mesh(points, indices){
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position', new T.Float32BufferAttribute(points.flatMap(([x,z])=>[x,0,z]),3));
  geometry.setIndex(indices);
  return new T.Mesh(geometry);
}

const left=mesh([[-2,-1],[0,-1],[0,0],[0,1],[-2,1]], [0,1,2,0,2,4,4,2,3]);
const right=mesh([[0,-1],[2,-1],[2,1],[0,1],[0,0]], [0,1,4,4,1,2,4,2,3]);
const originalLeftIndices=left.geometry.index.array.slice();
const originalRightIndices=right.geometry.index.array.slice();
const riverRoot=new T.Group();
riverRoot.scale.set(2,1,3);
riverRoot.add(left,right);

const originalFetch=globalThis.fetch;
const originalLoad=GLTFLoader.prototype.loadAsync;
try{
  globalThis.fetch=async url=>{
    assert.equal(url,'/api/home-river');
    return Response.json({schema:1,mesh:'/asset/version/river.glb',position:[15,-4,30]});
  };
  GLTFLoader.prototype.loadAsync=async url=>{
    assert.equal(url,'/asset/version/river.glb');
    return {scene:riverRoot};
  };
  const scene=new T.Scene();
  const river=await loadHomeRiver(scene);
  assert.equal(river,riverRoot);
  assert.equal(scene.getObjectByName('GameHomeRiver'),river);
  assert.deepEqual(river.position.toArray(),[15,-3.88,30]);

  // The coincident seam vertices are 3 m from the outer edge after scaling.
  assert.deepEqual(Array.from(left.geometry.getAttribute('aShoreDistance').array),[0,0,3,0,0]);
  assert.deepEqual(Array.from(right.geometry.getAttribute('aShoreDistance').array),[0,0,0,0,3]);
  assert.deepEqual(left.geometry.index.array,originalLeftIndices);
  assert.deepEqual(right.geometry.index.array,originalRightIndices);
  assert.equal(left.material,right.material);
  assert.equal(left.material.transparent,false);
  const shader={uniforms:{},vertexShader:T.ShaderLib.standard.vertexShader,fragmentShader:T.ShaderLib.standard.fragmentShader};
  left.material.onBeforeCompile(shader);
  assert.match(shader.fragmentShader,/gl_FragColor.a=-1.0\+clamp\(waveSlope/,'water carries a reflection mask into the HDR pass');
  assert.match(shader.fragmentShader,/smoothstep\(0.0,3.9,vShoreDistance\)/,'water colour follows the welded bank distance');
  configureWater({waterDepthTint:.65});
  assert.equal(shader.uniforms.uWaterDepthTint.value,.65);
  configureWater({});
  assert.equal(shader.uniforms.uWaterDepthTint.value,0);
  assert.ok(shader.uniforms.uRippleTime,'the aerial shading keeps the water shader');
  assert.ok(shader.uniforms.uAerialFocusDepth,'the water shares the island haze');
  assert.match(shader.fragmentShader,/vFogDepth-40\.0/);
  assert.equal(left.userData.noCastShadow,true);
  assert.equal(left.receiveShadow,true);
}finally{
  globalThis.fetch=originalFetch;
  GLTFLoader.prototype.loadAsync=originalLoad;
}
console.log('Home river preserves the source geometry and measures shore distance in world metres');
