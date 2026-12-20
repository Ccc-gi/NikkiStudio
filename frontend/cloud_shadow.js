import {canopyShadowUniform,canopyBoundsUniform} from './canopy_shadow_map.js';
import {applyIrradiance} from './irradiance_grid.js';
import {cascadeLighting} from './sun_cascades.js';
import * as T from 'three';
import {LIGHTING_PRESETS,lightDirection} from './scene_lighting.js';

const sunDirection=lightDirection(LIGHTING_PRESETS.garden.sun.azimuth,LIGHTING_PRESETS.garden.sun.elevation);
export const cloudShadowUniforms={
  uCloudSun:{value:sunDirection},uCloudStrength:{value:.95},uCloudScale:{value:.018},
  uCanopyContrast:{value:0},uTreeCover:canopyShadowUniform,uTreeBounds:canopyBoundsUniform
};
export function configureCloudShadow(v,direction){
  cloudShadowUniforms.uCloudSun.value.copy(direction);
  cloudShadowUniforms.uCloudStrength.value=v.cloudShadow?v.cloudShadowStrength:0;
  cloudShadowUniforms.uCloudScale.value=v.cloudShadowScale;
  cloudShadowUniforms.uCanopyContrast.value=v.canopyContrast??0;
}
export function applyCloudShadow(material){
  if(!material||material.userData.cloudShadowUniforms)return;
  const prior=material.onBeforeCompile,priorKey=material.customProgramCacheKey.bind(material);
  material.onBeforeCompile=function(shader,...rest){
    prior.call(this,shader,...rest);
    Object.assign(shader.uniforms,cloudShadowUniforms);
    // The lighting chunk is global. Only materials with the mask bound may
    // declare its sampler, otherwise it could alias an unrelated shadow map.
    if(shader.fragmentShader)shader.fragmentShader='#define GARDEN_TREE_COVER\n'+shader.fragmentShader;
    applyIrradiance(shader);
  };
  material.customProgramCacheKey=()=>priorKey()+'|cloud-uniforms-v2|local-irradiance-v1';material.userData.cloudShadowUniforms=true;material.needsUpdate=true;
}

// Cloud shadows over the whole scene.
//
// The sun is fixed (see scene_lighting.js), so instead of sampling a shadow map we
// project every lit fragment along the sun direction onto a cloud deck and darken
// it by a slow noise field. Doing it as a chunk patch keeps ground, grass, flowers
// and trees in the same shade pattern — a ground-only version reads as a texture
// the foliage does not know about.
const NOISE = `
float csHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453123);}
float csNoise(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(csHash(i),csHash(i+vec2(1.0,0.0)),f.x),
             mix(csHash(i+vec2(0.0,1.0)),csHash(i+vec2(1.0,1.0)),f.x),f.y);
}
float csFbm(vec2 p){
  float v=0.0,a=0.5;
  for(int k=0;k<4;k++){v+=a*csNoise(p);p=p*2.03+vec2(1.7,9.2);a*=0.5;}
  return v;
}
// Derive the projection from the actual garden key instead of a stale vector.
uniform vec3 uCloudSun;
uniform float uCloudStrength;
uniform float uCloudScale;
uniform float uCanopyContrast;
#ifdef GARDEN_TREE_COVER
uniform sampler2D uTreeCover;
uniform vec4 uTreeBounds;
// Project leaf gaps along the sun, confined to the existing crown footprints.
// This modulates only the key, leaving ambient fill and cast shadows intact.
float csCanopy(vec3 wp,float distanceToEye,vec3 viewNormal){
  vec2 uv=(wp.xz-uTreeBounds.xy)/uTreeBounds.z;
  // Canvas row zero represents minZ and uploads to the top of the texture.
  uv.y=1.0-uv.y;
  float cover=texture2D(uTreeCover,uv).r;
  float amount=uCanopyContrast*smoothstep(.0,.20,cover)*(1.0-smoothstep(38.0,92.0,distanceToEye));
  // Break up paths and low planting more than steep façades, where
  // the same projected footprint stretches out into long bands.
  float up=abs(dot(viewNormal,viewMatrix[1].xyz));
  amount*=mix(.22,1.0,smoothstep(.08,.65,up));
  if(amount<.001)return 1.0;
  vec2 p=wp.xz-wp.y*uCloudSun.xz/max(.18,uCloudSun.y);
  vec2 q=mat2(.8,.6,-.6,.8)*p;
  float n=.56*csNoise(q*.81)+.29*csNoise(p*1.91)+.15*csNoise(q*4.17);
  return mix(1.0,mix(.22,1.36,smoothstep(.38,.56,n)),amount);
}
#endif
float csShadowWeight(vec4 coord){
  vec2 edge=abs(coord.xy/coord.w-0.5);
  return 1.0-smoothstep(0.39,0.50,max(edge.x,edge.y));
}
vec3 csCloud(vec3 viewPos,vec3 viewNormal){
  if(uCloudStrength<=0.0 && uCanopyContrast<=0.0)return vec3(1.0);
  vec3 wp=transpose(mat3(viewMatrix))*(-viewPos)+cameraPosition;
  float canopy=1.0;
  #ifdef GARDEN_TREE_COVER
    if(uCanopyContrast>0.0)canopy=csCanopy(wp,length(viewPos),viewNormal);
  #endif
  if(uCloudStrength<=0.0)return vec3(canopy);
  // Slide the sample point along the sun ray up to the deck: shadows land where the
  // cloud would actually be, and vertical surfaces get shade too.
  float t=(380.0-wp.y)/max(uCloudSun.y,0.15);
  vec2 p=(wp.xz+uCloudSun.xz*t)*uCloudScale;
  float n=csFbm(p)+ (csFbm(p*3.1+vec2(5.3,1.7))-0.5)*0.18;
  float shade=mix(0.70,1.0,smoothstep(0.34,0.66,n));
  return vec3(canopy*(1.0-(1.0-shade)*uCloudStrength));
}
`;

let installed = null;

export function uninstallCloudShadow(){
  installed?.restore();
}

export function installCloudShadow(){
  if(installed) return installed;
  const common = T.ShaderChunk.common;
  const lights = T.ShaderChunk.lights_fragment_begin;
  T.ShaderChunk.common = common + NOISE;
  T.ShaderChunk.lights_fragment_begin = lights.replace(
    // Only the sun casts a directional shadow in the editor. The first
    // RE_Direct call in Three's chunk belongs to point lights, not the sun.
    'getDirectionalLightInfo( directionalLight, directLight );',
    `$&
    #if UNROLLED_LOOP_INDEX == 0
      directLight.color *= csCloud( vViewPosition, geometryNormal );
    #endif`,
  ).replace(
    // Fade the outer band of the moving map so its square boundary never
    // cuts across a distant tree or hillside. Works with PCF and PCSS.
    'directionalLightShadow.shadowIntensity,',
    'directionalLightShadow.shadowIntensity * csShadowWeight( vDirectionalShadowCoord[ i ] ),',
  ).replace(
    // Keep cookie/shadow texture sampling outside the branch. Standard lighting's
    // remaining BRDF terms all multiply by zero outside a spotlight's footprint.
    /(getSpotLightInfo\([^;]+;[\s\S]*?)(RE_Direct\()/,
    '$1\n#ifdef STANDARD\n\t\tif ( directLight.visible )\n#endif\n\t\t$2',
  );
  T.ShaderChunk.lights_fragment_begin=cascadeLighting(T.ShaderChunk.lights_fragment_begin);
  installed = {
    restore(){
      T.ShaderChunk.common = common;
      T.ShaderChunk.lights_fragment_begin = lights;
      installed = null;
    },
  };
  return installed;
}
