import {OcclusionCulling} from './occlusion_culling.js';
import {GpuResidency} from './gpu_residency.js';

export function installSceneOptimizations({renderer,scene,camera,post,roots,settings,furnitureLod}){
  const occlusion=new OcclusionCulling(renderer,scene,camera),residency=new GpuResidency(renderer);
  const changes=new Set();
  let dirty=true,lastEnvironmentVariants=-1,wasResidencyEnabled=residency.enabled,resetResidency=false;
  const beauty=post.beauty,original=beauty.render;
  beauty.render=function(...args){
    const draw=()=>original.apply(this,args);
    if(furnitureLod)furnitureLod.draw(renderer,camera,draw);else draw();
    // Occlusion queries must use the same projection as their cached depth.
    const temporal=post.temporal;
    if(temporal.enabled)temporal.end();
    try{occlusion.issue(post.samples);}finally{if(temporal.enabled)temporal.begin();}
  };
  return {
    occlusion,residency,
    invalidate(){dirty=true;occlusion.invalidate();post.temporal.reset();post.mirror.reset();},
    furnitureChanged(owners,batches,previous=[]){
      post.temporal.reset();post.mirror.reset();
      if(!dirty){
        for(const owner of owners){
          changes.add(owner);
          for(const {batch} of batches.ownerIndex.get(owner)??[])changes.add(batch.render);
        }
        for(const batch of previous)if(!batch.render.parent)changes.add(batch.render);
      }
      occlusion.invalidate();
    },
    beginFrame(environmentVariants=0,loading=false,editing=false){
      // Merely waiting for optional LOD assets does not change the image.
      // Actual swaps invalidate history here or in invalidate() above.
      if(editing||environmentVariants!==lastEnvironmentVariants)post.temporal.reset();
      const values=settings();occlusion.enabled=values.occlusion&&!loading;occlusion.samples=post.samples;
      if(values.gpuResidency&&!wasResidencyEnabled){dirty=true;resetResidency=true;}
      wasResidencyEnabled=values.gpuResidency;residency.enabled=values.gpuResidency&&!(resetResidency&&loading);residency.budgetMiB=values.gpuBudget;
      if(environmentVariants!==lastEnvironmentVariants){lastEnvironmentVariants=environmentVariants;dirty=true;}
      if(!loading&&(dirty||changes.size)){
        const modified=dirty?roots():changes,partial=!dirty;
        occlusion.rebuild(modified,{partial});
        residency.register(modified,{partial,resetResidency});
        dirty=resetResidency=false;changes.clear();
      }
      residency.beginFrame();occlusion.beginFrame();
    },
    endFrame(){residency.endFrame();},
    dispose(){beauty.render=original;occlusion.dispose();residency.dispose();}
  };
}
