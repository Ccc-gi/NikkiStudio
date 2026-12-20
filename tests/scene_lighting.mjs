import assert from 'node:assert/strict';
import * as T from 'three';
import {GRAPHICS_DEFAULTS} from '../frontend/graphics_settings.js';
import {LIGHTING_PRESETS,lightDirection,fitShadow,createLightingRig,gardenLighting} from '../frontend/scene_lighting.js';

// Every preset has to be complete: a missing key would leave the previous
// preset's value in place and the look would drift as presets are switched.
const REQUIRED = ['sun','ambient','sky','bounce','rim','fog','exposure','shadow'];
for (const [name,preset] of Object.entries(LIGHTING_PRESETS)) {
  for (const key of REQUIRED) assert.ok(preset[key] !== undefined,`${name} is missing ${key}`);
  for (const key of ['color','intensity','azimuth','elevation']) assert.ok(preset.sun[key] !== undefined,`${name}.sun is missing ${key}`);
  for (const key of ['zenith','horizon','environment','clouds']) assert.ok(preset.sky[key] !== undefined,`${name}.sky is missing ${key}`);
  assert.ok(preset.sun.elevation > 5 && preset.sun.elevation < 80,`${name} keeps the key above the horizon`);
  assert.ok(preset.exposure > .5 && preset.exposure < 2,`${name} stays in a sane exposure range`);
  assert.ok(preset.shadow.normalBias > 0,`${name} needs a normal bias for leaf cards`);
}

// Azimuth 0 looks down +Z and 90 down +X; elevation lifts the vector by sin(e).
const south = lightDirection(0,0);
assert.ok(Math.abs(south.z - 1) < 1e-9, 'azimuth 0 points at +Z');
assert.ok(Math.abs(lightDirection(90,0).x - 1) < 1e-9, 'azimuth 90 points at +X');
assert.ok(Math.abs(lightDirection(0,90).y - 1) < 1e-9, 'elevation 90 points straight up');
for (const [azimuth,elevation] of [[0,0],[122,34],[264,24],[302,16]]) {
  assert.ok(Math.abs(lightDirection(azimuth,elevation).length() - 1) < 1e-9, 'the direction is a unit vector');
}

const scene=new T.Scene(),renderer={capabilities:{maxTextureSize:4096}};
const sky={apply(values){this.settings=values;},setSunDirection(v){this.direction=v.clone();}};
const rig=createLightingRig({scene,renderer,sky});
assert.equal(rig.sun.color.getHex(),0xffe9cc);
assert.equal(rig.hemisphere.color.getHex(),0xdae4ff);
assert.equal(scene.fog.color.getHex(),0xa0deff);
assert.equal(sky.settings.coverage,GRAPHICS_DEFAULTS.cloudCoverage);
assert.ok(sky.direction.equals(rig.sun.userData.lightDirection));
rig.updateFogHeight(5);
assert.equal(scene.fog.density,GRAPHICS_DEFAULTS.fogDensity);
rig.updateFogHeight(190);
assert.ok(scene.fog.density>0 && scene.fog.density<GRAPHICS_DEFAULTS.fogDensity*.25,'aerial haze leaves the island legible');
rig.apply(gardenLighting({...GRAPHICS_DEFAULTS,fog:false,cloudHeight:-100,skyCloudOpacity:.6,sunAzimuth:20}));
rig.updateFogHeight(3);
assert.equal(scene.fog.density,0);
assert.equal(sky.settings.height,-100);
assert.equal(sky.settings.skyCloudOpacity,.6);
assert.ok(sky.direction.equals(lightDirection(20,GRAPHICS_DEFAULTS.sunElevation)));

const sun = new T.DirectionalLight();
sun.userData.lightDirection = lightDirection(122,34);
sun.shadow.mapSize.setScalar(4096);
fitShadow(sun,new T.Vector3(26,0,58),60);

// The whole reason this helper exists: three never calls updateProjectionMatrix
// on a DirectionalLightShadow, so a frustum written by hand would stay 10x10 m.
const frustum = sun.shadow.camera;
assert.equal(frustum.right,60,'the fitted frustum is the requested radius');
assert.equal(frustum.left,-60);
assert.equal(frustum.top,60);
assert.equal(frustum.bottom,-60);
assert.ok(frustum.near > 0 && frustum.far > 240,'the frustum contains the scene behind the light');
assert.ok(sun.position.distanceTo(new T.Vector3(26,0,58)) > 60,'the light sits outside its own frustum');
assert.ok(sun.position.y > 0,'the key light stays above the ground');
assert.ok(sun.target.position.distanceTo(new T.Vector3(26,0,58)) < 2,'the light aims at the edit target');

// Texel snapping: a camera drifting by less than a texel must not move the
// light, otherwise every shadow edge crawls while the user orbits.
const before = sun.position.clone();
const texel = 120 / 4096;
const across = delta => delta.clone().addScaledVector(sun.userData.lightDirection,-delta.dot(sun.userData.lightDirection));
fitShadow(sun,new T.Vector3(26 + texel * .3,0,58),60);
assert.ok(across(sun.position.clone().sub(before)).length() < 1e-6,'sub-texel focus drift does not move the shadow grid');
fitShadow(sun,new T.Vector3(26 + texel * 6,0,58),60);
assert.ok(across(sun.position.clone().sub(before)).length() > texel * 2,'a real move does refit the light');

// A different radius must re-fit the frustum.
fitShadow(sun,new T.Vector3(26,0,58),24);
assert.equal(sun.shadow.camera.right,24,'a new radius rewrites the frustum');

console.log('PASS: lighting presets are complete, directions are unit vectors and the shadow fit is snapped');
