import * as T from 'three';
import {StaticSceneGroup} from './static_scene_group.js';
import {InstanceVisibility,prepareInstanceVisibility,updateInstanceItem,packInstances} from './instance_visibility.js';
import {nativeLevels} from './native_lod.js';

// Logical nodes remain individual furniture; only their static render meshes are batched.
export class FurnitureInstances {
  constructor(scene){this.pool=new StaticSceneGroup();this.pool.name='FurnitureInstanceBatches';scene.add(this.pool);this.batches=[];this.ownerIndex=new Map();this.visibility=new InstanceVisibility();this.buckets=new Map();this.ownerKeys=new Map();this.group=null;}
  clear(){for(const b of this.batches){for(const item of b.items)item.mesh.visible=item.visible;b.render.dispose();}this.batches=[];this.ownerIndex.clear();this.buckets.clear();this.ownerKeys.clear();this.pool.clear();this.group=null;}
  key(mesh,owner){
    if(!mesh.isMesh||mesh.isInstancedMesh||mesh.isSkinnedMesh||mesh.morphTargetInfluences||!mesh.visible||owner.userData.unmatched||mesh.matrixWorld.determinant()<=0)return null;
    const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
    if(materials.some(m=>!m||m.transparent))return null;
    const p=new T.Vector3().setFromMatrixPosition(mesh.matrixWorld);
    return mesh.geometry.uuid+':'+materials.map(m=>m.uuid).join(',')+':'+Number(mesh.castShadow)+Number(mesh.receiveShadow)+':'+Math.floor(p.x/48)+','+Math.floor(p.z/48);
  }
  collect(owner,add){
    if(owner.parent!==this.group)return;
    owner.updateWorldMatrix(true,true);
    owner.traverse(mesh=>{const key=this.key(mesh,owner);if(key!==null)add(key,{mesh,owner,visible:mesh.visible});});
  }
  addBucket(key,items,colours=new Map()){
    const bucket={items,batches:[]};this.buckets.set(key,bucket);
    for(const item of items){if(!this.ownerKeys.has(item.owner))this.ownerKeys.set(item.owner,new Set());this.ownerKeys.get(item.owner).add(key);}
    if(items.length<3)return;
    this.appendLevels(bucket,nativeLevels(items[0].mesh.geometry),colours);
  }
  appendLevels(bucket,lods,colours){
    const {items}=bucket,first=items[0].mesh;
    const base=bucket.batches[0];
    for(let lodLevel=bucket.batches.length;lodLevel<lods.length;lodLevel++){
      const render=new T.InstancedMesh(lods[lodLevel],first.material,items.length);
      render.castShadow=lodLevel===0&&first.castShadow;render.receiveShadow=first.receiveShadow;
      render.userData.renderMaterial=first.userData.renderMaterial??first.material;
      render.userData.owners=[];render.instanceMatrix.setUsage(T.DynamicDrawUsage);
      render.instanceColor=new T.InstancedBufferAttribute(new Float32Array(items.length*3),3).setUsage(T.DynamicDrawUsage);
      const batch={render,items,lodLevel};prepareInstanceVisibility(batch);
      if(base)batch.colours.set(base.colours);
      const shown=[];
      items.forEach((item,index)=>{
        item.mesh.visible=false;
        if(!this.ownerIndex.has(item.owner))this.ownerIndex.set(item.owner,[]);
        this.ownerIndex.get(item.owner).push({batch,item,index});
        const colour=colours?.get(item.mesh);if(colour)batch.setColorAt(index,colour);
        updateInstanceItem(batch,item,index);
        if(item.shown)shown.push(index);
      });
      packInstances(batch,shown);
      this.pool.add(render);render.updateWorldMatrix(true,false);bucket.batches.push(batch);this.batches.push(batch);
    }
  }
  // Native levels only append. Late arrivals do not change the source
  // geometry, material buckets, picking bounds, or any existing GPU buffer.
  syncLods(){
    const before=this.batches.length;
    for(const bucket of this.buckets.values()){
      if(!bucket.batches.length)continue;
      const levels=nativeLevels(bucket.items[0].mesh.geometry);
      if(levels.length>bucket.batches.length)this.appendLevels(bucket,levels);
    }
    if(this.batches.length===before)return false;
    this.batches=this.batches.slice();
    this.visibility.dirty=true;
    return true;
  }
  removeBucket(key,colours,affected){
    const bucket=this.buckets.get(key);if(!bucket)return [];
    this.buckets.delete(key);
    for(const item of bucket.items){
      affected.add(item.owner);
      const keys=this.ownerKeys.get(item.owner);keys?.delete(key);if(keys&&!keys.size)this.ownerKeys.delete(item.owner);
    }
    for(const batch of bucket.batches){
      if(batch.lodLevel===0)batch.items.forEach((item,index)=>{colours.set(item.mesh,new T.Color().fromArray(batch.colours,index*3));item.mesh.visible=item.visible;});
      this.pool.remove(batch.render);batch.render.dispose();
      for(const item of batch.items){const entries=this.ownerIndex.get(item.owner);if(entries){const kept=entries.filter(entry=>entry.batch!==batch);if(kept.length)this.ownerIndex.set(item.owner,kept);else this.ownerIndex.delete(item.owner);}}
    }
    return bucket.items;
  }
  rebuild(group){
    this.clear();this.group=group;group.updateWorldMatrix(true,true);const buckets=new Map();
    for(const owner of group.children)this.collect(owner,(key,item)=>{if(!buckets.has(key))buckets.set(key,[]);buckets.get(key).push(item);});
    for(const [key,items] of buckets)this.addBucket(key,items);
    this.visibility.dirty=true;
  }
  // Restore sources before mutation, then rebuild only old/new buckets. Return
  // all affected owners so callers can refresh picking and other cached state.
  commitOwners(owners,mutate){
    if(!this.group)throw new Error('FurnitureInstances must be rebuilt before commitOwners');
    const changed=new Set(owners),affected=new Set(changed),colours=new Map(),removed=new Map(),keys=new Set();
    for(const owner of changed)for(const key of this.ownerKeys.get(owner)??[])keys.add(key);
    for(const key of keys)removed.set(key,this.removeBucket(key,colours,affected));
    let error;
    try{mutate();}catch(e){error=e;}
    const pending=new Map();
    const add=(key,item)=>{if(!pending.has(key))pending.set(key,[]);pending.get(key).push(item);};
    for(const [key,items] of removed)for(const item of items)if(!changed.has(item.owner))add(key,item);
    for(const owner of changed)this.collect(owner,add);
    // A new key may already have an unrelated bucket; merge it atomically.
    for(const key of pending.keys())if(this.buckets.has(key))for(const item of this.removeBucket(key,colours,affected))pending.get(key).push(item);
    this.batches=this.batches.filter(batch=>batch.render.parent===this.pool);
    for(const [key,items] of pending)if(items.length)this.addBucket(key,items,colours);
    this.visibility.dirty=true;
    if(error)throw error;
    return affected;
  }
  sync(group){
    group.updateWorldMatrix(true,true);
    for(const batch of this.batches){batch.items.forEach((item,i)=>updateInstanceItem(batch,item,i));packInstances(batch,batch.items.flatMap((item,i)=>item.shown?[i]:[]));}
    this.visibility.dirty=true;
  }
  owner(hit,group){
    if(hit.object.isInstancedMesh){const owner=hit.object.userData.owners?.[hit.instanceId];return hit.object.visible&&owner?.visible?owner:null;}
    for(let p=hit.object;p&&p!==group;p=p.parent)if(!p.visible)return null;
    let o=hit.object;while(o.parent&&o.parent!==group)o=o.parent;return o.parent===group?o:null;
  }
  syncOwners(owners){
    const touched=new Set();let writes=0;
    for(const owner of owners){owner.updateWorldMatrix(true,true);for(const {batch,item,index} of this.ownerIndex.get(owner)??[]){updateInstanceItem(batch,item,index);touched.add(batch);writes++;}}
    for(const batch of touched)packInstances(batch,[...new Set([...batch.indices,...batch.dirty])].filter(index=>batch.items[index].shown).sort((a,b)=>a-b));
    this.visibility.dirty=true;
    return writes;
  }
  updateCulling(camera,shadowCamera=null){this.visibility.update(this.buckets.values(),camera,shadowCamera);}
  get count(){return this.batches.reduce((n,b)=>n+(b.lodLevel?0:b.items.length),0);}
}
