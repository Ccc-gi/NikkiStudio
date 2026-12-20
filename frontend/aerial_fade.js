import * as T from 'three';

// Aerial perspective for everything that is not the ground. The ground gets its
// own version in home_scene.js (it needs world-space UVs anyway); this one is
// material-agnostic: desaturate with distance, then drift toward the haze.
//
// The uniform object is module-level and shared on purpose: several materials end
// up on the same cached program, and only the first material's uniform object is
// uploaded to the GPU.
export const aerialUniform = {value: 1};
export const aerialFocusUniform = {value: 0};
export const aerialRangeUniform={value:new T.Vector2(45,190)};
let preferenceScale=1;
export function configureAerial(v){preferenceScale=v.aerial;aerialRangeUniform.value.set(v.aerialStart,v.aerialEnd);}

// The outdoor preset starts distance fog at 4000 cm. Apply it in metres
// after interpolation; subtracting this offset at vertices would smear haze
// across the large triangles of the lawn and river.
export const HOME_FOG_FRAGMENT = `
#if defined(USE_FOG) && defined(FOG_EXP2)
  float opticalDepth=fogDensity*max(0.0,vFogDepth-40.0);
  // In a high orbit, the first tens of metres are between the camera and
  // the subject. Keep the sky tint subtle there, increasing past the target.
  float behindFocus=smoothstep(0.0,105.0,vFogDepth-uAerialFocusDepth);
  float fogFactor=1.0-exp(-opticalDepth*(mix(0.10,0.42,behindFocus)+opticalDepth));
  gl_FragColor.rgb=mix(gl_FragColor.rgb,fogColor,fogFactor);
#else
  #include <fog_fragment>
#endif
`;

// Keep the additional blue-grey fade behind the orbit target.
export const AERIAL_GLSL = `
uniform float uAerialScale;
uniform float uAerialFocusDepth;
uniform vec2 uAerialRange;
float aerialWeight(float viewDepth){
  return smoothstep(uAerialRange.x, uAerialRange.y, max(0.0, viewDepth-uAerialFocusDepth))*0.55*uAerialScale;
}
vec3 aerialColour(vec3 color, float viewDepth){
  float luma=dot(color,vec3(0.299,0.587,0.114));
  vec3 tint=vec3(luma)*vec3(0.78,0.96,1.22)+vec3(0.02,0.03,0.05);
  return mix(color,tint,aerialWeight(viewDepth));
}
`;

export function updateAerialView(camera, target){
  aerialFocusUniform.value = camera.position.distanceTo(target);
  setAerialScale(aerialScaleForCameraHeight(camera.position.y)*preferenceScale);
}

export function setAerialScale(value){
  aerialUniform.value = value;
}

export function aerialScaleForCameraHeight(y){
  return Math.min(1, Math.max(.45, 1 - (y - 12) / 400));
}

export function applyAerialFade(material){
  if(!material || material.userData.aerial) return material;
  // The lawn has its own pass in home_scene.js with world-space UVs; stacking
  // both produces a redefinition error and a double fade.
  if(material.name === 'MI_NH_Ground_12') return material;
  const prior = material.onBeforeCompile ? material.onBeforeCompile.bind(material) : () => {};
  const priorKey = material.customProgramCacheKey ? material.customProgramCacheKey.bind(material) : () => '';
  material.onBeforeCompile = (shader,renderer) => {
    prior(shader,renderer);
    shader.uniforms.uAerialScale = aerialUniform;
    shader.uniforms.uAerialFocusDepth = aerialFocusUniform;
    shader.uniforms.uAerialRange = aerialRangeUniform;
    shader.vertexShader = 'varying float vAerialDepth;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      `#include <project_vertex>
       vAerialDepth = -mvPosition.z;`);
    shader.fragmentShader = 'varying float vAerialDepth;\n' + AERIAL_GLSL + shader.fragmentShader.replace(
      '#include <fog_fragment>',
      `${HOME_FOG_FRAGMENT}
       // Distant foliage otherwise stays as saturated as the grass in front of it,
       // which reads as a cut-out pasted on a hazy background.
       gl_FragColor.rgb = aerialColour(gl_FragColor.rgb,vAerialDepth);`);
  };
  material.customProgramCacheKey = () => priorKey() + '|aerial-focus-v3';
  material.userData.aerial = true;
  material.needsUpdate = true;
  return material;
}
