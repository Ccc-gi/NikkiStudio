import * as T from 'three';
import {fitShadow} from './scene_lighting.js';
import {nativeLevels,nativeLodSettings} from './native_lod.js';

// Only the first light contributes energy. The other two give WebGLRenderer
// native shadow samplers, matrices, clipping and alpha-tested depth materials.
// Blend *visibility*, not light energy, across the overlapping map borders.
export function cascadeLighting(source){
  const single=source.match(/directLight\.color \*= .*getShadow\( directionalShadowMap.*;/)?.[0];
  if(!single)throw new Error('Directional shadow chunk changed');
  function sample(i){
    const shadow='directionalLightShadows['+i+']',uv='vDirectionalShadowCoord['+i+']';
    const map='directionalShadowMap['+i+']';
    const full=`getShadow(${map}, ${shadow}.shadowMapSize, ${shadow}.shadowIntensity, ${shadow}.shadowBias, ${shadow}.shadowRadius, ${uv})`;
    if(!i)return full;
    // Hardware filtered comparisons are enough for the lower frequency maps.
    // Keep PCSS for the fine preset, which uses ordinary depth samplers.
    return `
      #if defined(SHADOWMAP_TYPE_PCF)
        mix(1.0,texture(${map},${uv}.xyz+vec3(0.0,0.0,${shadow}.shadowBias)),${shadow}.shadowIntensity)
      #else
        ${full}
      #endif
      `;
  }
  return source.replace(single,`
    #if NUM_DIR_LIGHT_SHADOWS == 3
      #if UNROLLED_LOOP_INDEX == 0
        if(receiveShadow && directLight.visible){
          float a=csShadowWeight(vDirectionalShadowCoord[0]);
          float visibility=1.0;
          if(a<1.0){
            float b=csShadowWeight(vDirectionalShadowCoord[1]);
            if(b<1.0){
              float c=csShadowWeight(vDirectionalShadowCoord[2]);
              if(c>0.0)visibility=mix(1.0,${sample(2)},c);
            }
            if(b>0.0)visibility=mix(visibility,${sample(1)},b);
          }
          if(a>0.0)visibility=mix(visibility,${sample(0)},a);
          directLight.color*=visibility;
        }
      #endif
    #else
      ${single}
    #endif`).replace(
    /(getDirectionalLightInfo\( directionalLight, directLight \);[\s\S]*?)(RE_Direct\([^;]+;)/,
    '$1\n#if NUM_DIR_LIGHT_SHADOWS != 3 || UNROLLED_LOOP_INDEX == 0 || UNROLLED_LOOP_INDEX > 2\n$2\n#endif');
}

// Only substitute validated, material-compatible native levels inside the
// outer shadow passes. Matrices, picking and the main render list stay intact.
export function withShadowLod(scene,draw){
  if(!nativeLodSettings.enabled)return draw();
  const swaps=[];
  try{
    scene.traverseVisible(mesh=>{
      if(!mesh.isMesh||!mesh.castShadow||mesh.isSkinnedMesh||mesh.morphTargetInfluences||
         mesh.customDepthMaterial||mesh.isBatchedMesh||mesh.userData.isHomeGrass)return;
      const levels=nativeLevels(mesh.geometry);
      if(levels.length<2||mesh.geometry!==levels[0])return;
      swaps.push(mesh);mesh.geometry=levels[1];
    });
    return draw();
  }finally{
    for(const mesh of swaps)mesh.geometry=nativeLevels(mesh.geometry)[0];
  }
}

function release(light){
  light.shadow.map?.dispose();
  light.shadow.map=null;
  light.removeFromParent();light.target.removeFromParent();
}

export function createSunCascades(scene,sun,renderer){
  const extra=[new T.DirectionalLight(0xffffff,0),new T.DirectionalLight(0xffffff,0)];
  const lights=[sun,...extra],focus=new T.Vector3();
  const layers=lights.map(light=>({light,anchor:new T.Vector3(),radius:0,updates:0}));
  const shadows=renderer.shadowMap;
  const single={bias:sun.shadow.bias,normalBias:sun.shadow.normalBias,radius:3};
  let active=false,scheduled=false,coverage=sun;
  const original=shadows.render;
  // Run after the main pass has finished building its draw list and after
  // FurnitureLodPass has restored the full resolution source geometries.
  shadows.render=function(list,world,view){
    if(!active||!this.needsUpdate||world!==scene||!list.includes(sun))return original.call(this,list,world,view);
    const distant=list.filter(l=>extra.includes(l)&&l.shadow.needsUpdate);
    if(!distant.length)return original.call(this,list,world,view);
    const close=list.filter(l=>!extra.includes(l));
    if(close.some(l=>l.shadow.needsUpdate||l.shadow.autoUpdate))original.call(this,close,world,view);
    this.needsUpdate=true;
    return withShadowLod(scene,()=>original.call(this,distant,world,view));
  };
  function configure(v){
    const next=Boolean(v.shadowCascades&&v.shadowAuto&&v.shadowMap>=1024&&
      v.shadowRange>=v.shadowMinRange*2&&renderer.capabilities.maxTextures>=16);
    if(next!==active){
      active=next;sun.shadow.autoUpdate=!active;
      if(!active)Object.assign(sun.shadow,single);
      for(const light of extra){
        if(next){
          light.castShadow=true;light.shadow.autoUpdate=false;
          scene.add(light,light.target);
        }else release(light);
      }
      for(const layer of layers)layer.radius=0;
      scheduled=false;coverage=sun;
      shadows.needsUpdate=true;
    }
    if(!active)return;
    for(const light of extra){
      const size=Math.min(2048,sun.shadow.mapSize.x);
      if(light.shadow.mapSize.x!==size||light.userData.filter!==v.shadowFilter){
        light.shadow.map?.dispose();light.shadow.map=null;
        light.shadow.mapSize.setScalar(size);light.userData.filter=v.shadowFilter;
      }
      light.shadow.intensity=v.shadowIntensity;
    }
  }
  function update(camera,target,v,due,dirty){
    if(!active)return;
    const force=(!scheduled&&shadows.needsUpdate)||dirty||lights.some(l=>!l.shadow.map);
    if(!due&&!force)return;
    // Aim just ahead of a walking camera. From above, resolve the edit
    // target instead. Each projection stays fixed inside its guard band.
    const distance=camera.position.distanceTo(target);
    const travel=Math.min(1,Math.max(10/Math.max(.1,distance),T.MathUtils.smoothstep(Math.abs(camera.position.y-target.y),5,32)));
    focus.lerpVectors(camera.position,target,travel);
    const near=v.shadowMinRange,far=v.shadowRange;
    const radii=[near,Math.sqrt(near*far),far];
    for(let i=0;i<3;i++){
      const layer=layers[i],light=layer.light,radius=radii[i];
      if(!force&&layer.radius===radius&&layer.anchor.distanceTo(focus)<radius*[.16,.22,.26][i])continue;
      layer.radius=radius;layer.anchor.copy(focus);
      light.userData.lightDirection=sun.userData.lightDirection;
      fitShadow(light,focus,radius);
      const texel=2*radius/light.shadow.mapSize.x;
      light.shadow.normalBias=Math.min(.3,Math.max(.022,texel*1.45));
      light.shadow.bias=-Math.max(.008,texel*.53)/(radius*4+239);
      light.shadow.radius=[2.6,1.8,1.15][i];
      light.shadow.needsUpdate=true;layer.updates++;
      coverage=light;scheduled=true;shadows.needsUpdate=true;
    }
  }
  return {
    configure,update,layers,
    get active(){return active;},
    get coverage(){return active?coverage:sun;},
    consumed(){scheduled=false;coverage=sun;},
    dispose(){for(const light of extra)release(light);sun.shadow.autoUpdate=true;shadows.render=original;}
  };
}
