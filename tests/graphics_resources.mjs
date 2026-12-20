import assert from 'node:assert/strict';
import * as T from 'three';
import {installAmbientOcclusion} from '../frontend/ao_post.js';
import {registerTextureFiltering,configureTextureFiltering,prepareTextureFiltering} from '../frontend/texture_filtering.js';
import {configureVegetation,grassMultisampled,grassWindStrength,grassWindSpeed,vegetationSettings} from '../frontend/vegetation_settings.js';
import {grassDensity} from '../frontend/grass_field.js';
import {configureAerial,updateAerialView,aerialUniform,aerialRangeUniform} from '../frontend/aerial_fade.js';
import {GRAPHICS_DEFAULTS} from '../frontend/graphics_settings.js';
const texture=new T.Texture();registerTextureFiltering(texture);
configureTextureFiltering(16,4);assert.equal(texture.anisotropy,4,'existing cached textures follow the hardware cap');
const late=new T.Texture();registerTextureFiltering(late);assert.equal(late.anisotropy,4,'late loads use current filtering');
const clone=texture.clone(),root=new T.Group();root.add(new T.Mesh(new T.PlaneGeometry(),new T.MeshStandardMaterial({map:clone})));
prepareTextureFiltering(root);configureTextureFiltering(2,16);assert.equal(clone.anisotropy,2,'cloned environment textures follow live changes');
const near=grassDensity(5,.2),far=grassDensity(60,.7);
configureVegetation({...GRAPHICS_DEFAULTS,wind:false,windSpeed:2,grassDistance:60,grassBudget:4000});
assert.equal(grassWindStrength.value,0);assert.equal(grassWindSpeed.value,2);assert.equal(vegetationSettings.budget,4000);
assert.equal(grassDensity(5,.2),near,'nearby distribution stays protected');assert.ok(grassDensity(60,.7)>far,'distance control reaches grass density');
configureVegetation({...GRAPHICS_DEFAULTS,windStrength:1.5});assert.equal(grassWindStrength.value,1.5);
const camera=new T.PerspectiveCamera();camera.position.set(10,3,20);
configureAerial({...GRAPHICS_DEFAULTS,aerial:0,aerialStart:70,aerialEnd:240});updateAerialView(camera,new T.Vector3());
assert.equal(aerialUniform.value,0,'view updates preserve the disabled preference');assert.deepEqual(aerialRangeUniform.value.toArray(),[70,240]);
console.log('PASS live texture filtering, late assets, shared wind, grass distance and aerial preferences');

configureVegetation(GRAPHICS_DEFAULTS,0);
assert.equal(grassMultisampled.value,false,'no MSAA support forces cutout fallback');
configureVegetation(GRAPHICS_DEFAULTS,4);
assert.equal(grassMultisampled.value,true,'switching MSAA on enables hardware coverage');

// Exercise the actual Three output shader so a changed injection point cannot
// silently leave the negative river mask in the final image.
const renderer={
  capabilities:{logarithmicDepthBuffer:true,maxSamples:4},
  getPixelRatio:()=>1,getDrawingBufferSize:v=>v.set(32,32)
};
const post=installAmbientOcclusion({renderer,camera,scene:new T.Scene()});
try{
  assert.equal(post.ao.width,12,'composer insertion must preserve the initial 38% resolution');
  const output=post.composer.passes.at(-1).material;
  const shader={fragmentShader:output.fragmentShader};
  output.onBeforeCompile(shader);
  assert.match(shader.fragmentShader,/if\(surface.a>0.0\)\{\s*gl_FragColor.rgb=reflectRiver/);
  assert.match(shader.fragmentShader,/gl_FragColor.a=1.0;\s*if\(uIllustration/,'coverage is resolved before display');
  post.configure({...GRAPHICS_DEFAULTS,waterReflection:0});
  assert.equal(output.uniforms.uRiverReflection.value,0);
  post.configure(GRAPHICS_DEFAULTS);
  assert.equal(output.uniforms.uRiverReflection.value,GRAPHICS_DEFAULTS.waterReflection);
  post.composer.render=()=>{};
  camera.lookAt(new T.Vector3(0,0,0));
  post.render();
  const up=new T.Vector3(0,1,0).applyQuaternion(camera.quaternion.clone().invert());
  assert.ok(output.uniforms.uViewUp.value.distanceTo(up)<1e-6,'river follows the orbit camera');
  assert.equal(output.uniforms.uBeautyDepth.value,post.composer.readBuffer.depthTexture);
  assert.equal(post.ao._renderGBuffer,false,'the geometry pass is shared');
  assert.equal(post.ao.normalTexture,post.surface.target.texture);
  assert.equal(output.uniforms.uSurface.value,post.ao.normalTexture);
  for(const material of [post.ao.gtaoMaterial,post.ao.pdMaterial]){
    assert.match(material.fragmentShader,/return gardenPosition\(uv,depth\)/);
    assert.equal(material.uniforms.uClip,output.uniforms.uClip);
    assert.equal(material.uniforms.uLogDepth.value,1);
  }
  post.composer.swapBuffers();camera.far=5000;post.render();
  assert.equal(post.ao.depthTexture,post.composer.readBuffer.depthTexture);
  assert.equal(post.ao.pdMaterial.uniforms.uClip.value.y,5000);
}finally{post.dispose();}
console.log('PASS grass coverage fallback, river reflection controls, projection and opaque output');
