import * as T from 'three';

// The rocks ship with a single 1024px map stretched over tens of metres, so at
// close range the cliff reads as a smeared grey blob. This adds a world-space
// grain plus a soft strata band on steep faces only — the flat tops keep the
// grass blend they already have.
const NOISE = `
float rkHash(vec2 p){return fract(sin(dot(p,vec2(269.5,183.3)))*43758.5453123);}
float rkNoise(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(rkHash(i),rkHash(i+vec2(1.0,0.0)),f.x),
             mix(rkHash(i+vec2(0.0,1.0)),rkHash(i+vec2(1.0,1.0)),f.x),f.y);
}
float rkFbm(vec2 p){
  float v=0.0,a=0.5;
  for(int k=0;k<4;k++){v+=a*rkNoise(p);p=p*2.07+vec2(3.1,7.7);a*=0.5;}
  return v;
}
`;

export function applyRockDetail(material,{grain=.62,strata=.34}={}){
  const prior=material.onBeforeCompile;
  const priorKey=material.customProgramCacheKey.bind(material);
  material.onBeforeCompile=shader=>{
    if(prior)prior.call(material,shader);
    shader.vertexShader='varying vec3 rkWorld; varying vec3 rkNormalW;\n'+shader.vertexShader;
    shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
      vec4 rkVertex=vec4(transformed,1.0);
      #ifdef USE_INSTANCING
      rkVertex=instanceMatrix*rkVertex;
      #endif
      rkWorld=(modelMatrix*rkVertex).xyz;
      rkNormalW=normalize(mat3(modelMatrix)*objectNormal);
    `);
    shader.fragmentShader='varying vec3 rkWorld; varying vec3 rkNormalW;\n'+NOISE+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
      {
        vec3 rkN=normalize(rkNormalW);
        float rkSteep=1.0-smoothstep(0.30,0.80,abs(rkN.y));
        if(rkSteep>0.001){
          // Triplanar sample: a wall sampled from its xz footprint alone smears into
          // vertical streaks, which is exactly the look we are trying to remove.
          vec3 rkA=abs(rkN);rkA/=max(rkA.x+rkA.y+rkA.z,1e-4);
          float gx=rkFbm(rkWorld.zy*2.35);
          float gy=rkFbm(rkWorld.xz*2.35);
          float gz=rkFbm(rkWorld.xy*2.35);
          float grainN=gx*rkA.x+gy*rkA.y+gz*rkA.z;
          float fine=rkNoise(rkWorld.zy*26.0)*rkA.x+rkNoise(rkWorld.xz*26.0)*rkA.y+rkNoise(rkWorld.xy*26.0)*rkA.z;
          float strata=0.5+0.5*sin(rkWorld.y*1.35+rkNoise(rkWorld.xz*0.07)*7.0);
          float shade=1.0+(grainN-0.5)*${(grain*2).toFixed(3)}+(strata-0.5)*${strata.toFixed(3)}+(fine-0.5)*0.16;
          diffuseColor.rgb*=mix(1.0,shade,rkSteep);
        }
      }
    `);
  };
  material.customProgramCacheKey=()=>priorKey()+'|rock-detail-v1';
  material.needsUpdate=true;
  material.userData.rockDetail=true;
  return material;
}

export const isRockMaterial=name=>/^MI_NH_Ground_(10|11|13)/.test(name||'');

// Horizontal stone (platforms, paving, steps) is the one surface the steep-face
// detail above never touches. Its texture is a single tile stretched over metres,
// so at eye height it reads as a printed pattern: flat, evenly lit, no history.
// World-space staining plus a fine grain is enough to make it feel like stone.
export function applyStoneStain(material, {stain = .20, grain = .065} = {}) {
  const prior = material.onBeforeCompile;
  const priorKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = shader => {
    if (prior) prior.call(material, shader);
    shader.vertexShader = 'varying vec3 ssWorld;\n' + shader.vertexShader;
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      vec4 ssVertex=vec4(transformed,1.0);
      #ifdef USE_INSTANCING
      ssVertex=instanceMatrix*ssVertex;
      #endif
      ssWorld=(modelMatrix*ssVertex).xyz;
    `);
    // GLSL has no function overloading: injecting the noise block twice (rock
    // detail + stain on the same step material) is a redefinition and fails the
    // whole program, so only the first pass adds it.
    shader.fragmentShader = 'varying vec3 ssWorld;\n' + (material.userData.rockDetail ? '' : NOISE) + shader.fragmentShader;
    shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', `#include <map_fragment>
      {
        float ssPatch=rkFbm(ssWorld.xz*0.34);
        float ssGrit=rkFbm(ssWorld.xz*3.1+vec2(5.7,1.9));
        diffuseColor.rgb*=mix(1.0,0.86+ssPatch*0.30,${stain.toFixed(2)});
        diffuseColor.rgb*=1.0+(ssGrit-0.5)*${(grain * 2).toFixed(2)};
      }
    `);
  };
  material.customProgramCacheKey = () => priorKey() + '|stone-stain';
  material.needsUpdate = true;
  material.userData.stoneStain = true;
  return material;
}

export function isStoneSurface(name) {
  return /Platform|Step_04|Corridor|Foundation/i.test(name || '');
}
