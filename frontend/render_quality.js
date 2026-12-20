import {updateCrownWind} from './foliage_material.js';
import {IrradianceGrid} from './irradiance_grid.js';
import {createSunCascades} from './sun_cascades.js';
import {updateClumpFields} from './vegetation_clump_field.js';
import * as T from 'three';
import {pcss} from './drei_pcss.js';
import {createLightingRig,gardenLighting} from './scene_lighting.js';
import {installAmbientOcclusion} from './ao_post.js';
import {bakeCanopyShadow} from './canopy_shadow_map.js';
import {installCloudShadow,configureCloudShadow,applyCloudShadow} from './cloud_shadow.js';
import {createGpuTimer} from './gpu_timer.js';
import {createRenderProfiler} from './render_profiler.js';
import {configureVegetation} from './vegetation_settings.js';
import {configureTextureFiltering,prepareTextureFiltering} from './texture_filtering.js';
import {configureAerial} from './aerial_fade.js';
import {configureWater} from './home_river.js';
import {createCanopyDapple} from './canopy_dapple.js';
import {GRAPHICS_DEFAULTS,GRAPHICS_FIELDS} from './graphics_settings.js';
import {configureNativeLod} from './native_lod.js';
import {createShadowCache} from './shadow_culling_camera.js';

export function installRenderQuality({renderer,scene,camera,controls,sun,hemisphere,settings,note}){
  const rig=createLightingRig({renderer,scene,sun,hemisphere});
  const setCanopyDapple=createCanopyDapple(scene);
  installCloudShadow();
  const post=installAmbientOcclusion({renderer,scene,camera});
  const gpuTimer=createGpuTimer(renderer.getContext());
  const shadowCache=createShadowCache(scene,sun,camera);
  const probes=new IrradianceGrid(renderer);
  const cascades=createSunCascades(scene,sun,renderer);
  let profiler=null;
  let restoreShadows,values=settings.values,frameIndex=0,shadowCountdown=values.shadowIdle;
  let grassDetailScale=1,frameEma=0,lastFrameTime=0,adjustFrames=0;
  let adaptiveOverride=null,listener=()=>{};
  const lastCameraPosition=new T.Vector3(Infinity,Infinity,Infinity),lastTargetPosition=new T.Vector3();
  const intervalLog=[];
  let lastDeviceRatio=globalThis.devicePixelRatio||1;
  renderer.shadowMap.autoUpdate=false;sun.shadow.radius=3;

  function applyResolution(){
    lastDeviceRatio=globalThis.devicePixelRatio||1;
    renderer.setPixelRatio(Math.max(.1,lastDeviceRatio*values.resolution/100));
    const w=renderer.domElement.clientWidth,h=renderer.domElement.clientHeight;
    if(w>0&&h>0)renderer.setSize(w,h,false);
    note.dataset.resolutionScale='1.00';note.dataset.pixelRatio=String(renderer.getPixelRatio());
  }
  const activeAdaptive=()=>adaptiveOverride??values.adaptiveGrass;
  function adaptGrass(deltaMs){
    if(!activeAdaptive()||!Number.isFinite(deltaMs)||deltaMs<=0||deltaMs>500)return;
    frameEma=frameEma?frameEma*.9+deltaMs*.1:deltaMs;
    intervalLog.push(deltaMs);if(intervalLog.length>90)intervalLog.shift();
    if(++adjustFrames<30)return;adjustFrames=0;
    const targetMs=1000/values.activeFps,gpuMs=gpuTimer.milliseconds;
    let slow=false,fast=false;
    if(gpuMs!==null){slow=gpuMs>targetMs*1.08;fast=gpuMs<targetMs*.7;}
    else{
      const sorted=intervalLog.slice().sort((a,b)=>a-b),cadence=sorted[Math.floor(sorted.length*.5)];
      const late=intervalLog.filter(v=>v>cadence*1.35).length/intervalLog.length;
      slow=late>.25||frameEma>targetMs*1.3;fast=late<.05&&frameEma<targetMs*.85;
    }
    if(slow){
      if(values.adaptiveGrass&&grassDetailScale>.35)grassDetailScale=Math.max(.35,grassDetailScale*.85);
    }else if(fast){
      if(values.adaptiveGrass)grassDetailScale=Math.min(1,grassDetailScale/.97);
    }
    note.dataset.grassDetailScale=grassDetailScale.toFixed(2);
  }

  function apply(next,changed=Object.keys(next)){
    values=next;const has=(...keys)=>keys.some(k=>changed.includes(k));
    if(has('resolution','adaptiveGrass','activeFps')){
      grassDetailScale=1;frameEma=0;adjustFrames=0;lastFrameTime=0;intervalLog.length=0;applyResolution();
    }
    if(has('shadowMap','shadowFilter','shadowSoftness','shadowSamples')){
      restoreShadows?.();restoreShadows=undefined;
      if(values.shadowFilter==='pcss'&&values.shadowMap)restoreShadows=pcss({size:values.shadowSoftness,samples:values.shadowSamples});
      renderer.shadowMap.type=values.shadowFilter==='pcss'?T.BasicShadowMap:T.PCFShadowMap;
      renderer.shadowMap.enabled=Boolean(values.shadowMap);
      sun.shadow.map?.dispose();sun.shadow.map=null;
      sun.shadow.mapSize.setScalar(Math.min(values.shadowMap||512,renderer.capabilities.maxTextureSize));
      scene.traverse(o=>{if(o.isMesh)for(const m of Array.isArray(o.material)?o.material:[o.material])if(m)m.needsUpdate=true;});
    }
    if(has('canopyDapple','sunIntensity'))setCanopyDapple(values.canopyDapple,values.sunIntensity/GRAPHICS_DEFAULTS.sunIntensity);
    if(has('shadowIntensity'))sun.shadow.intensity=values.shadowIntensity;
    if(changed.some(k=>['光照','雾与空气','天空与云'].includes(GRAPHICS_FIELDS[k]?.group))){
      rig.apply(gardenLighting(values));
      configureCloudShadow(values,sun.userData.lightDirection);configureAerial(values);
    }
    cascades.configure(values);probes.configure(values);
    post.configure(values);configureVegetation(values,post.samples);configureWater(values);configureNativeLod(values);
    if(has('anisotropy')){configureTextureFiltering(values.anisotropy,renderer.capabilities.getMaxAnisotropy());prepareTextureFiltering(scene);}
    if(has('fov')){camera.fov=values.fov;camera.updateProjectionMatrix();}
    if(changed.some(k=>k.startsWith('shadow')||k.startsWith('sun')))renderer.shadowMap.needsUpdate=true;
    note.dataset.level=settings.preset;note.dataset.sunIntensity=String(sun.intensity);note.dataset.ambientIntensity=String(hemisphere.intensity);
    listener(values,changed);
  }
  apply(values);settings.subscribe(apply);
  return {
    prepare(root,{bake=true}={}){rig.prepare(root);if(bake)bakeCanopyShadow(root);prepareTextureFiltering(root);
      root.traverse(o=>{if(o.isMesh)for(const m of Array.isArray(o.material)?o.material:[o.material])applyCloudShadow(m);});
      let casters=0;
      root.traverse(o=>{if(o.isMesh){shadowCache.track(o);if(o.castShadow)casters++;}});
      if(casters)note.dataset.casters=String(casters);
      renderer.shadowMap.needsUpdate=true;
    },
    cascades,probes,
    invalidateShadow:shadowCache.invalidate,
    draw({adapt=true,prepareView}={}){
      const now=performance.now();if((adapt||gpuTimer.milliseconds!==null)&&lastFrameTime)adaptGrass(now-lastFrameTime);lastFrameTime=now;
      updateCrownWind(now,values);probes.update();
      renderer.info.autoReset=false;renderer.info.reset();
      if(profiler?.enabled)profiler.beginFrame();else gpuTimer.begin();
      try{
        if(profiler?.enabled)profiler.measure('clumpField',()=>updateClumpFields(renderer,camera));
        else updateClumpFields(renderer,camera);
        post.syncSize();
        if(prepareView){
          if(profiler?.enabled)profiler.measure('cutaway',prepareView);
          else prepareView();
        }
        const refresh=renderer.shadowMap.enabled&&renderer.shadowMap.needsUpdate;
        post.render();
        // Do not cache a requested refresh until the renderer consumed it.
        if(refresh&&!renderer.shadowMap.needsUpdate){shadowCache.record();cascades.consumed();}
      }finally{if(profiler?.enabled)profiler.endFrame();else gpuTimer.end();}
      const effective=document.getElementById('graphicsEffective');
      const aa=[post.samples?post.samples+'× MSAA':'',post.temporal.enabled?'TAA':''].filter(Boolean).join(' + ')||'关闭';
      const text=`渲染比例 ${Math.round(values.resolution)}% · 远处草丛细节 ${Math.round(values.grassDetail*grassDetailScale)}% · 抗锯齿 ${aa} · 过滤 ${Math.min(values.anisotropy,renderer.capabilities.getMaxAnisotropy())}×`;
      if(effective&&effective.textContent!==text)effective.textContent=text;
    },
    update(){
      if(lastDeviceRatio!==(globalThis.devicePixelRatio||1))applyResolution();
      const center=new T.Vector3(controls.target.x,0,controls.target.z);
      const radius=values.shadowAuto?Math.ceil(Math.max(values.shadowMinRange,Math.min(values.shadowRange,camera.position.distanceTo(controls.target)*.8))/2)*2:values.shadowRange;
      // Never publish the real shadow sampling matrix before its map is drawn.
      rig.update(camera,center,cascades.active?0:radius);
      const moved=camera.position.distanceToSquared(lastCameraPosition)>1e-4||controls.target.distanceToSquared(lastTargetPosition)>1e-4;
      frameIndex++;
      const due=moved?frameIndex%values.shadowMoving===0:--shadowCountdown<=0;
      if(moved){lastCameraPosition.copy(camera.position);lastTargetPosition.copy(controls.target);}
      // Finish a pending movement update before entering the longer idle
      // interval. The last camera pose may land between two shadow frames.
      if(moved)shadowCountdown=Math.min(values.shadowMoving,values.shadowIdle);
      else if(due)shadowCountdown=values.shadowIdle;
      const dirty=due&&renderer.shadowMap.enabled&&shadowCache.changed();
      if(cascades.active)cascades.update(camera,controls.target,values,due,dirty);
      else if(dirty)renderer.shadowMap.needsUpdate=true;
      note.dataset.shadowReady=String(Boolean(sun.shadow.map));
    },
    get level(){return settings.preset;},get values(){return values;},get settings(){return settings;},
    get resolutionScale(){return 1;},get adaptive(){return activeAdaptive();},
    setAdaptive(value){adaptiveOverride=Boolean(value);if(!value)grassDetailScale=1;},
    setProfiling(value,options){if(!profiler&&value)profiler=createRenderProfiler(renderer,post,options);profiler?.setEnabled(value);},
    get profiler(){return profiler;},
    get frameEma(){return frameEma;},get grassDetailScale(){return grassDetailScale;},get gpuFrameMs(){return profiler?.enabled?profiler.milliseconds:gpuTimer.milliseconds;},
    get rig(){return rig;},get post(){return post;},onChange(callback){listener=callback;}
  };
}
