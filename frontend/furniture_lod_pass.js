import {chooseNativeLevel,nativeLevels,nativeLodRevision,nativeLodSettings} from './native_lod.js';

// The instance pool handles repeated meshes. Keep the ordinary draw path for
// single furniture, transparent materials and scenes with batching turned off.
export class FurnitureLodPass {
  constructor(picking){
    this.picking=picking;
    this.topology=-1;
    this.revision=-1;
    this.owners=[];
  }
  refresh(){
    if(this.topology===this.picking.topology && this.revision===nativeLodRevision)return;
    this.owners=[];
    for(const entry of this.picking.entries.values()){
      const parts=[];
      let count=1;
      for(const mesh of entry.meshes){
        if(entry.batched.has(mesh)||mesh.isInstancedMesh||mesh.isSkinnedMesh||mesh.morphTargetInfluences)continue;
        const levels=nativeLevels(mesh.geometry);
        if(levels.length>1){parts.push({mesh,levels});count=Math.max(count,levels.length);}
      }
      if(parts.length)this.owners.push({entry,parts,count,level:0});
    }
    this.topology=this.picking.topology;
    this.revision=nativeLodRevision;
  }
  draw(renderer,camera,drawBeauty){
    if(!nativeLodSettings.enabled)return drawBeauty();
    this.refresh();
    const swapped=[];
    const restore=()=>{
      for(const part of swapped)part.mesh.geometry=part.levels[0];
      swapped.length=0;
    };
    const shadows=renderer.shadowMap,renderShadows=shadows.render;
    let hooked=false;
    try{
      for(const owner of this.owners){
        const {entry,parts}=owner;
        if(!entry.owner.visible)continue;
        owner.level=chooseNativeLevel(entry.lodSphere,camera,owner.count,owner.level);
        if(!owner.level)continue;
        for(const part of parts){
          if(!part.mesh.visible)continue;
          swapped.push(part);
          part.mesh.geometry=part.levels[Math.min(owner.level,part.levels.length-1)];
        }
      }
      if(swapped.length&&shadows.enabled&&(shadows.autoUpdate||shadows.needsUpdate)){
        // Three records geometry in the beauty render list before it builds
        // the shadow list. The latter reads the original meshes independently.
        shadows.render=function(...args){restore();return renderShadows.apply(this,args);};
        hooked=true;
      }
      return drawBeauty();
    }finally{
      if(hooked)shadows.render=renderShadows;
      restore();
    }
  }
}
