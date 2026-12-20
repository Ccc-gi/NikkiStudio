// Fixed-daylight lighting rig for the real-time scene.
//
// One preset is a complete look: key sun, sky fill, ground bounce, rim light,
// sky gradient, fog and exposure. Applying a preset is all-or-nothing, so the
// renderer never shows a half-tuned rig while a slider moves.
//
// The rig also owns the shadow fit. Three's DirectionalLightShadow.updateMatrices
// never calls updateProjectionMatrix(), so a frustum written by hand stays at the
// default 10x10 m box until someone calls it — the classic reason a scene renders
// with no visible shadows at all. A frustum that only covers the view centre has
// the same effect: shadows wash out and the image reads as ambient-only.
import * as T from 'three';
import {createGradientSky} from './sky_gradient.js';
import {GRAPHICS_DEFAULTS} from './graphics_settings.js';

const DEG = T.MathUtils.degToRad;

// The editor and the lighting lab share one definition of outdoor daylight.
// Colour inputs are sRGB, converted to linear light by Three's Color.setHex.
export function gardenLighting(v){
  const hex=value=>Number.parseInt(value.slice(1),16);
  return Object.freeze({
    sun: Object.freeze({color:hex(v.sunColor), intensity:v.sunIntensity, azimuth:v.sunAzimuth, elevation:v.sunElevation}),
    ambient: Object.freeze({color:hex(v.ambientColor), ground:hex(v.groundColor), intensity:v.ambientIntensity}),
    sky: Object.freeze({
      zenith:hex(v.skyZenith), horizon:hex(v.skyHorizon), cloud:hex(v.cloudColor),
      glow:hex(v.sunColor), glowStrength:v.sunGlow, environment:v.environmentIntensity,
      skyCloudScale:v.skyCloudScale, skyCloudCoverage:v.skyCloudCoverage, skyCloudOpacity:v.skyCloudOpacity,
      clouds:Object.freeze({height:v.cloudHeight, opacity:v.cloudOpacity, scale:v.cloudScale, coverage:v.cloudCoverage})
    }),
    bounce: Object.freeze({color:0xd5e5f0, intensity:v.bounceIntensity, azimuth:125, elevation:16}),
    rim: Object.freeze({color:0xa6c8ff, intensity:v.rimIntensity, azimuth:215, elevation:24}),
    fog: Object.freeze({density:v.fog?v.fogDensity:0, color:hex(v.fogColor)}),
    exposure: 1.21*v.exposure,
    shadow: Object.freeze({radius:90, mapSize:v.shadowMap||512, bias:-.00012, normalBias:.05, intensity:v.shadowIntensity})
  });
}

export const LIGHTING_PRESETS = Object.freeze({
  garden: gardenLighting(GRAPHICS_DEFAULTS),
  // Warm light for screenshots and presets; the same rig, a different hour.
  golden: Object.freeze({
    sun: Object.freeze({color: 0xffca88, intensity: 3.9, azimuth: 96, elevation: 20}),
    ambient: Object.freeze({color: 0xf0c39c, ground: 0x9c8a63, intensity: .55}),
    sky: Object.freeze({
      zenith: 0x3f6ea8, horizon: 0xf6cf9c, cloud: 0xf6dcc0,
      glow: 0xffb168, glowStrength: 1.6, environment: .8,
      clouds: Object.freeze({height: -70, opacity: 1, scale: .0042, coverage: .52})
    }),
    bounce: Object.freeze({color: 0xffd9a8, intensity: .5, azimuth: 292, elevation: 12}),
    rim: Object.freeze({color: 0xffb98a, intensity: .6, azimuth: 250, elevation: 18}),
    fog: Object.freeze({density: .00022}),
    exposure: 1.05,
    shadow: Object.freeze({radius: 90, mapSize: 4096, bias: -.0003, normalBias: .035, intensity: .9})
  })
});

export function lightDirection(azimuth, elevation, out = new T.Vector3()) {
  const a = DEG(azimuth), e = DEG(elevation);
  return out.set(Math.sin(a) * Math.cos(e), Math.sin(e), Math.cos(a) * Math.cos(e));
}

function merge(base, extra) {
  if (!extra) return base;
  const next = {...base};
  for (const [key, value] of Object.entries(extra)) {
    next[key] = value && typeof value === 'object' && !Array.isArray(value) && base[key] && typeof base[key] === 'object'
      ? {...base[key], ...value} : value;
  }
  return next;
}

// Shadow texels are snapped in light space so orbiting the camera does not make
// every shadow edge crawl by a fraction of a texel each frame.
const UP = new T.Vector3(0, 1, 0);
const scratchRight = new T.Vector3(), scratchUp = new T.Vector3(), scratchCenter = new T.Vector3();
export function fitShadow(light, focus, radius) {
  const direction = light.userData.lightDirection;
  if (!direction) return false;
  const shadow = light.shadow, frustum = shadow.camera;
  const texel = (radius * 2) / shadow.mapSize.x;
  scratchRight.crossVectors(UP, direction);
  if (scratchRight.lengthSq() < 1e-6) scratchRight.set(1, 0, 0);
  scratchRight.normalize();
  scratchUp.crossVectors(direction, scratchRight).normalize();
  scratchCenter.set(0, 0, 0)
    .addScaledVector(scratchRight, Math.round(focus.dot(scratchRight) / texel) * texel)
    .addScaledVector(scratchUp, Math.round(focus.dot(scratchUp) / texel) * texel)
    // Across the light the texel grid is what matters; along it only the depth
    // range matters, so the focus keeps its real depth instead of being pulled
    // towards the light origin.
    .addScaledVector(direction, focus.dot(direction));
  light.position.copy(scratchCenter).addScaledVector(direction, radius * 2 + 120);
  light.target.position.copy(scratchCenter);
  light.target.updateMatrixWorld();
  if (frustum.right !== radius) {
    frustum.left = frustum.bottom = -radius;
    frustum.right = frustum.top = radius;
    frustum.near = 1;
    frustum.far = radius * 4 + 240;
    frustum.updateProjectionMatrix();
  }
  return true;
}

// `sun`, `hemisphere` and `fill` may be lights the caller already owns (the
// editor creates them at start-up); anything missing is created here.
export function createLightingRig({renderer, scene, sun, hemisphere, fill, sky, preset = 'garden'}) {
  const key = sun ?? new T.DirectionalLight(0xffffff, 3);
  const ambient = hemisphere ?? new T.HemisphereLight(0xbcd8f2, 0x9fa766, .45);
  const bounce = fill ?? new T.DirectionalLight(0xf3debb, .55);
  const rim = new T.DirectionalLight(0xa6c8ff, .7);
  for (const light of [key, ambient, bounce, rim]) {
    if (!light.parent) scene.add(light);
    if (light.isDirectionalLight && light.target && !light.target.parent) scene.add(light.target);
  }
  rim.castShadow = false;
  bounce.castShadow = false;
  const dome = sky ?? createGradientSky({renderer, scene});
  let fog = scene.fog;
  if (!fog) {
    fog = new T.FogExp2(0xdce8ee, .00012);
    scene.fog = fog;
  }
  let current = null;

  function apply(target = 'garden', overrides) {
    const base = typeof target === 'string' ? LIGHTING_PRESETS[target] ?? LIGHTING_PRESETS.garden : target;
    const next = merge(base, overrides);
    current = next;
    const direction = lightDirection(next.sun.azimuth, next.sun.elevation, key.userData.lightDirection ?? new T.Vector3());
    key.userData.lightDirection = direction;
    key.color.setHex(next.sun.color);
    key.intensity = next.sun.intensity;
    key.castShadow = true;
    key.shadow.mapSize.setScalar(Math.min(next.shadow.mapSize, renderer.capabilities.maxTextureSize));
    if(key.shadow.autoUpdate){
      key.shadow.bias = next.shadow.bias;
      key.shadow.normalBias = next.shadow.normalBias;
    }
    key.shadow.intensity = next.shadow.intensity;

    ambient.color.setHex(next.ambient.color);
    ambient.groundColor.setHex(next.ambient.ground);
    ambient.intensity = next.ambient.intensity;

    bounce.color.setHex(next.bounce.color);
    bounce.intensity = next.bounce.intensity;
    bounce.userData.lightDirection = lightDirection(next.bounce.azimuth, next.bounce.elevation, bounce.userData.lightDirection ?? new T.Vector3());
    bounce.position.copy(bounce.userData.lightDirection).multiplyScalar(100);

    rim.color.setHex(next.rim.color);
    rim.intensity = next.rim.intensity;
    rim.userData.lightDirection = lightDirection(next.rim.azimuth, next.rim.elevation, rim.userData.lightDirection ?? new T.Vector3());
    rim.position.copy(rim.userData.lightDirection).multiplyScalar(100);

    dome.apply({...next.sky, ...next.sky.clouds});
    dome.setSunDirection(direction);
    scene.environmentIntensity = next.sky.environment;
    fog.color.setHex(next.fog.color ?? next.sky.horizon);
    fog.density = next.fog.density;
    renderer.toneMappingExposure = next.exposure;
    return next;
  }

  // The sky follows the camera and the shadow frustum follows the edit target.
  // Both are cheap; only the environment map is worth gating.
  function updateFogHeight(y) {
    if (!scene.fog || !current) return;
    // From above, the camera looks *down through* the haze layer: a wide shot at
    // 400 m should read crisp, not veiled. Ground-level views keep the full value.
    const height = Math.max(0, y - 40);
    const k = 1 / (1 + height * height / 5400);
    scene.fog.density = current.fog.density * k;
  }

  function update(camera, focus, radius) {
    dome.sync(camera);
    updateFogHeight(camera.position.y);
    if (radius) fitShadow(key, focus, radius);
  }

  apply(preset);
  return {
    get preset() { return current; },
    get sun() { return key; },
    get hemisphere() { return ambient; },
    get bounce() { return bounce; },
    get rim() { return rim; },
    get sky() { return dome; },
    apply,
    update,
    updateFogHeight,
    // Cutout foliage must cast: the depth material inherits alphaTest and the
    // albedo map, so leaves stay leaves instead of becoming solid cards.
    prepare(root) {
      root.traverse(o => {
        if (!o.isMesh || o.userData.unmatched) return;
        const materials = Array.isArray(o.material) ? o.material : [o.material];
        o.castShadow = !o.userData.noCastShadow && !materials.some(m => m?.transparent || m?.wireframe);
        o.receiveShadow = !materials.some(m => m?.wireframe);
      });
    },
    setExposure(multiplier = 1) {
      if (current) renderer.toneMappingExposure = current.exposure * multiplier;
    }
  };
}
