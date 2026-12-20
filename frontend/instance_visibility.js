import * as T from 'three';
import {installInstancePasses,InstanceDrawLists,markInstanceRange} from './instance_passes.js';
import {chooseNativeLevel,nativeLodSettings,lodViewportScale} from './native_lod.js';

// Items/ownerIndex keep permanent logical indices. Only the GPU prefix is packed;
// both directions are explicit so colours, ray hits and edits survive compaction.
export function packInstances(batch,indices,mainCount=indices.length,shadowCount=null){
  const {render,items}=batch,previous=batch.indices;
  batch.passes.set(mainCount,shadowCount??(render.castShadow?indices.length:0));
  const owners=render.userData.owners;
  let first=indices.length,end=0;
  // Clear displaced reverse mappings before installing the new order. A
  // retained instance may move from the shadow suffix to the visible prefix.
  for(let i=0;i<previous.length;i++){
    if(previous[i]!==indices[i])batch.toPacked[previous[i]]=-1;
  }
  for(let packed=0;packed<indices.length;packed++){
    const index=indices[packed];
    if(previous[packed]===index&&(!batch.dirty.size||!batch.dirty.has(index)))continue;
    previous[packed]=index;batch.toPacked[index]=packed;owners[packed]=items[index].owner;
    render.setMatrixAt(packed,items[index].mesh.matrixWorld);
    const colors=render.instanceColor.array;
    for(let k=0;k<3;k++)colors[packed*3+k]=batch.colours[index*3+k];
    if(packed<first)first=packed;
    end=packed+1;
  }
  if(end){
    markInstanceRange(render.instanceMatrix,first,end);
    markInstanceRange(render.instanceColor,first,end);
  }
  previous.length=owners.length=indices.length;
  if(batch.boundsDirty){
    // Keep the full logical bounds stable while the camera moves. Changing the
    // bounding-sphere centre also changes Three's draw sorting and can expose
    // coplanar flicker even when every visible instance is retained.
    const bounds=new T.Box3(),sphere=new T.Sphere(),part=new T.Box3(),partSphere=new T.Sphere();
    for(const item of items){if(!item.shown)continue;
      if(!item.mesh.geometry.boundingBox)item.mesh.geometry.computeBoundingBox();
      bounds.union(part.copy(item.mesh.geometry.boundingBox).applyMatrix4(item.mesh.matrixWorld));
      partSphere.copy(item.mesh.geometry.boundingSphere).applyMatrix4(item.mesh.matrixWorld);sphere.union(partSphere);
    }
    render.boundingBox=bounds;render.boundingSphere=sphere;batch.boundsDirty=false;
  }
  batch.dirty.clear();return end>0;
}

export function prepareInstanceVisibility(batch){
  batch.passes=installInstancePasses(batch.render);
  const count=batch.items.length;
  batch.indices=[];batch.toPacked=new Int32Array(count).fill(-1);
  batch.colours=new Float32Array(count*3).fill(1);batch.dirty=new Set();
  batch.setColorAt=(index,colour)=>{
    colour.toArray(batch.colours,index*3);
    const packed=batch.toPacked[index];
    if(packed>=0){batch.render.setColorAt(packed,colour);markInstanceRange(batch.render.instanceColor,packed,packed+1);}
  };
  for(const item of batch.items)item.sphere??=new T.Sphere();
}

export function updateInstanceItem(batch,item,index){
  let shown=item.owner.visible;
  for(let p=item.mesh.parent;p&&p!==item.owner;p=p.parent)shown=shown&&p.visible;
  item.shown=shown;
  if(!item.mesh.geometry.boundingSphere)item.mesh.geometry.computeBoundingSphere();
  item.sphere.copy(item.mesh.geometry.boundingSphere).applyMatrix4(item.mesh.matrixWorld);
  // Conservative guard for floating point error and vertex shader motion.
  item.sphere.radius+=.25;batch.dirty.add(index);batch.boundsDirty=true;
}

export class InstanceVisibility {
  lists=new InstanceDrawLists();
  constructor(){this.view=new T.Frustum();this.shadow=new T.Frustum();this.clip=new T.Matrix4();this.last=[];this.dirty=true;this.enabled=true;this.separatePasses=true;this.metrics={total:0,submitted:0,culled:0,resident:0,shadow:0};}
  update(buckets,camera,shadowCamera=null){
    camera.updateMatrixWorld();
    this.clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
    this.view.setFromProjectionMatrix(this.clip);
    const state=[this.enabled,this.separatePasses,nativeLodSettings.enabled,nativeLodSettings.pixels,lodViewportScale(camera),...this.clip.elements];
    if(shadowCamera){
      shadowCamera.updateMatrixWorld();this.clip.multiplyMatrices(shadowCamera.projectionMatrix,shadowCamera.matrixWorldInverse);
      this.shadow.setFromProjectionMatrix(this.clip);state.push(...this.clip.elements);
    }
    if(!this.dirty&&state.length===this.last.length&&state.every((v,i)=>v===this.last[i]))return;
    this.last=state;this.dirty=false;
    let total=0,submitted=0,resident=0,shadow=0;
    const lists=this.lists;
    for(const {items,batches} of buckets){
      if(!batches.length)continue;
      const casts=shadowCamera&&batches[0].render.castShadow;
      const useLods=nativeLodSettings.enabled&&batches.length>1;
      lists.reset(batches.length,this.separatePasses||useLods);
      for(let index=0;index<items.length;index++){
        const item=items[index];
        if(!item.shown)continue;
        total++;
        if(useLods){
          const sphere=this.ownerBounds?.get(item.owner)?.lodSphere??item.sphere;
          item.lodLevel=chooseNativeLevel(sphere,camera,batches.length,item.lodLevel??0);
        }else item.lodLevel=0;
        const visible=!this.enabled||this.view.intersectsSphere(item.sphere);
        lists.add(index,item.lodLevel,visible,casts&&(!visible||item.lodLevel!==0)&&(!this.enabled||this.shadow.intersectsSphere(item.sphere)));
      }
      const baseCount=lists.finish();
      for(let level=0;level<batches.length;level++){
        const batch=batches[level],indices=lists.levels[level],main=level?indices.length:baseCount;
        packInstances(batch,indices,main,!level&&casts?indices.length:0);
        submitted+=main;resident+=indices.length;shadow+=batch.passes.shadow;
      }
    }
    this.metrics={total,submitted,culled:total-submitted,resident,shadow};
  }
}
