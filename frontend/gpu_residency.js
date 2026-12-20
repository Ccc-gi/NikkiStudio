import * as T from 'three';
import {isNativeLowerGeometry} from './native_lod.js';

function geometryBytes(geometry){const arrays=new Set();let bytes=0;for(const a of [geometry.index,...Object.values(geometry.attributes)]){const array=a?.isInterleavedBufferAttribute?a.data.array:a?.array;if(array&&!arrays.has(array)){arrays.add(array);bytes+=array.byteLength;}}return bytes;}
function textureBytes(texture){
  if(texture.mipmaps?.length)return texture.mipmaps.reduce((n,m)=>n+(m.data?.byteLength??0),0);
  const image=texture.image;if(!image)return 0;
  const bytes=image.data?.byteLength??((image.width??0)*(image.height??0)*(image.depth??1)*(texture.type===T.HalfFloatType?8:4));
  return bytes*(texture.generateMipmaps?4/3:1);
}
function textures(material){
  const result=new Set();
  const asset=texture=>texture?.isTexture&&!texture.isRenderTargetTexture&&!texture.isVideoTexture&&!texture.isExternalTexture;
  for(const value of Object.values(material??{}))if(asset(value))result.add(value);
  for(const uniform of Object.values(material?.uniforms??{}))if(asset(uniform?.value))result.add(uniform.value);
  return [...result];
}
function adjustCell(counts,cell,delta){
  const count=(counts.get(cell)??0)+delta;
  if(count>0)counts.set(cell,count);else counts.delete(cell);
}
function buffers(resource,kind){
  if(kind==='instance')return [resource.instanceMatrix,resource.instanceColor];
  if(kind==='geometry')return [resource.index,...Object.values(resource.attributes)];
  return [];
}

// Retain decoded CPU assets and document nodes. Dispose only the WebGL-backed
// allocation of cold resources; Three re-uploads those same arrays/images when
// next used. Shared resources are tracked once across all spatial cells/passes.
export class GpuResidency {
  constructor(renderer,{now=()=>performance.now(),coldMs=10000,idleMs=60000,intervalMs=250,maxEvictions=16,dynamic=true}={}){
    this.renderer=renderer;this.now=now;this.coldMs=coldMs;this.idleMs=idleMs;this.intervalMs=intervalMs;this.maxEvictions=maxEvictions;this.dynamic=dynamic;
    this.enabled=true;this.budgetMiB=1024;this.records=new Map();this.materialTextures=new WeakMap();this.bufferUsers=new Map();this.links=new WeakMap();this.lastSweep=-Infinity;
    this.metrics={estimatedMiB:0,releasedMiB:0,evictions:0,restores:0,cells:0,resources:0};
    this.frameTime=null;this.frameGeometry=null;this.frameObjects=null;this.frameMaterials=null;
    this.membership=new WeakMap();this.cellCounts=new Map();
    const original=renderer.renderBufferDirect,owner=this;
    function draw(camera,scene,geometry,material,object,...rest){
      if(owner.enabled&&geometry.drawRange.count!==0&&(!object.isInstancedMesh||object.count>0))owner.touch(geometry,material,object);
      return original.call(this,camera,scene,geometry,material,object,...rest);
    }
    renderer.renderBufferDirect=draw;this.restore=()=>{if(renderer.renderBufferDirect===draw)renderer.renderBufferDirect=original;};
  }
  beginFrame(){
    this.frameTime=this.now();this.frameGeometry=new WeakSet();this.frameObjects=new WeakSet();this.frameMaterials=new WeakSet();
  }
  linkBuffers(record){
    for(const attribute of buffers(record.resource,record.kind)){
      const key=attribute?.isInterleavedBufferAttribute?attribute.data:attribute;
      if(!key)continue;
      if(!this.bufferUsers.has(key))this.bufferUsers.set(key,new Set());
      this.bufferUsers.get(key).add(record);
    }
  }
  releaseRecord(record){
    this.records.delete(record.resource);
    for(const attribute of buffers(record.resource,record.kind)){
      const key=attribute?.isInterleavedBufferAttribute?attribute.data:attribute;
      const users=this.bufferUsers.get(key);
      if(!users)continue;
      users.delete(record);
      if(!users.size)this.bufferUsers.delete(key);
    }
    this.links=new WeakMap();
  }
  unregisterMesh(mesh){
    const previous=this.membership.get(mesh);
    if(!previous)return;
    this.membership.delete(mesh);
    adjustCell(this.cellCounts,previous.cell,-1);
    for(const record of previous.records){
      adjustCell(record.cells,previous.cell,-1);
      // A retired instance batch disposed its own buffers. Keep geometry
      // aliases linked until eviction so a live mesh can protect shared data.
      if(!record.cells.size&&(!record.resident||record.kind==='instance'&&!mesh.parent))this.releaseRecord(record);
    }
  }
  register(roots,{resetResidency=false,partial=false}={}){
    const previous=this.records,next=partial?previous:new Map(),position=new T.Vector3(),bounds=new T.Box3();
    if(!partial){
      this.membership=new WeakMap();this.cellCounts.clear();
      this.materialTextures=new WeakMap();this.bufferUsers.clear();
    }
    const add=(resource,kind,binding)=>{
      let record=next.get(resource);
      if(!record){
        record=previous.get(resource)??{resource,kind,bytes:kind==='geometry'?geometryBytes(resource):kind==='instance'?resource.instanceMatrix.array.byteLength+(resource.instanceColor?.array.byteLength??0):textureBytes(resource),lastUsed:this.now(),resident:true};
        record.cells=new Map();next.set(resource,record);
      }
      const first=!record.cells.size;
      binding.records.push(record);adjustCell(record.cells,binding.cell,1);
      if(first)this.linkBuffers(record);
    };
    for(const root of roots)if(root)root.traverse(mesh=>{
      if(!mesh.isMesh||!mesh.geometry)return;
      if(partial){
        this.unregisterMesh(mesh);
        if(!root.parent)return;
      }else if(this.membership.has(mesh))return;
      mesh.updateWorldMatrix(true,false);position.setFromMatrixPosition(mesh.matrixWorld);
      if(mesh.isInstancedMesh&&mesh.boundingBox){bounds.copy(mesh.boundingBox).applyMatrix4(mesh.matrixWorld);bounds.getCenter(position);}
      const cell=Math.floor(position.x/48)+','+Math.floor(position.z/48);
      const binding={cell,records:[]};this.membership.set(mesh,binding);
      adjustCell(this.cellCounts,cell,1);add(mesh.geometry,'geometry',binding);
      if(mesh.isInstancedMesh)add(mesh,'instance',binding);
      for(const material of Array.isArray(mesh.material)?mesh.material:[mesh.material]){
        let maps=this.materialTextures.get(material);
        if(!maps){maps=textures(material);this.materialTextures.set(material,maps);}
        for(const texture of maps)add(texture,'texture',binding);
      }
    });
    // Old documents/quality variants must not stay allocated just because their
    // material cache still retains CPU copies. Give their resources normal LRU.
    if(!partial)for(const [resource,record] of previous)if(!next.has(resource)&&record.resident){
      record.cells.clear();next.set(resource,record);this.linkBuffers(record);
    }
    // While disabled, Three may have re-uploaded any previously evicted asset.
    // Treat all as resident with a fresh grace period when tracking resumes.
    if(resetResidency){const now=this.now();for(const record of next.values()){record.resident=true;record.lastUsed=now;}}
    this.records=next;this.links=new WeakMap();this.frameGeometry=null;this.frameObjects=null;this.frameMaterials=null;this.metrics.cells=this.cellCounts.size;this.metrics.resources=next.size;
  }
  linked(resource){
    if(this.links.has(resource))return this.links.get(resource);
    const linked=new Set(),attributes=resource.isInstancedMesh?[resource.instanceMatrix,resource.instanceColor]:[resource.index,...Object.values(resource.attributes)];
    for(const attribute of attributes){const key=attribute?.isInterleavedBufferAttribute?attribute.data:attribute;for(const record of this.bufferUsers.get(key)??[])linked.add(record);}
    const result=[...linked];this.links.set(resource,result);return result;
  }
  trackDynamic(object,material,geometry){
    const cell=Math.floor(object.matrixWorld.elements[12]/48)+','+Math.floor(object.matrixWorld.elements[14]/48);
    const add=(resource,kind,bytes)=>{
      if(this.records.has(resource))return;
      const record={resource,kind,bytes:bytes(),lastUsed:this.frameTime??this.now(),resident:true,cells:new Map([[cell,1]])};this.records.set(resource,record);
      this.linkBuffers(record);
      this.links=new WeakMap();
    };
    add(geometry,'geometry',()=>geometryBytes(geometry));
    if(object.isInstancedMesh)add(object,'instance',()=>object.instanceMatrix.array.byteLength+(object.instanceColor?.array.byteLength??0));
    for(const texture of textures(material))add(texture,'texture',()=>textureBytes(texture));
    this.metrics.resources=this.records.size;
  }
  touch(geometry,material,object){
    if(!this.enabled)return;
    if(this.dynamic&&object&&(object.userData.isHomeGrass||object.userData.nativeLodRender||isNativeLowerGeometry(geometry))&&(!this.records.has(geometry)||object.isInstancedMesh&&!this.records.has(object)||!this.materialTextures.has(material)))this.trackDynamic(object,material,geometry);
    const now=this.frameTime??this.now(),seen=record=>{if(!record)return;if(!record.resident){record.resident=true;this.metrics.restores++;}record.lastUsed=now;};
    if(!this.frameGeometry?.has(geometry)){
      this.frameGeometry?.add(geometry);seen(this.records.get(geometry));
      for(const record of this.linked(geometry))seen(record);
    }
    if(object&&!this.frameObjects?.has(object)){
      this.frameObjects?.add(object);seen(this.records.get(object));
      if(object.isInstancedMesh)for(const record of this.linked(object))seen(record);
    }
    if(material&&!this.frameMaterials?.has(material)){
      this.frameMaterials?.add(material);
      let maps=this.materialTextures.get(material);if(!maps){maps=textures(material);this.materialTextures.set(material,maps);}
      for(const texture of maps)seen(this.records.get(texture));
    }
  }
  endFrame(){
    const now=this.now();if(now-this.lastSweep<this.intervalMs)return;this.lastSweep=now;
    let bytes=0;for(const record of this.records.values())if(record.resident)bytes+=record.bytes;
    if(this.enabled){
      const budget=this.budgetMiB*1024**2;
      const candidates=[...this.records.values()].filter(record=>record.resident&&now-record.lastUsed>this.coldMs).sort((a,b)=>a.lastUsed-b.lastUsed||b.bytes-a.bytes);
      let count=0;
      for(const record of candidates){
        if(bytes<=budget&&now-record.lastUsed<this.idleMs)continue;
        record.resource.dispose();record.resident=false;bytes-=record.bytes;this.metrics.releasedMiB+=record.bytes/1024**2;this.metrics.evictions++;
        if(!record.cells.size)this.releaseRecord(record);
        if(++count>=this.maxEvictions)break;
      }
    }
    this.metrics.estimatedMiB=bytes/1024**2;
    this.metrics.resources=this.records.size;
  }
  forget(resources){
    const removed=new Set();for(const resource of resources){const record=this.records.get(resource);if(record)removed.add(record);this.records.delete(resource);}
    // Keep links between surviving shared vertex buffers. A discarded async
    // load need not trigger register(), so clearing all links here is unsafe.
    for(const [attribute,users] of this.bufferUsers){for(const record of removed)users.delete(record);if(!users.size)this.bufferUsers.delete(attribute);}
    this.links=new WeakMap();this.materialTextures=new WeakMap();this.frameGeometry=null;this.frameObjects=null;this.frameMaterials=null;
  }
  dispose(){this.restore();this.records.clear();this.bufferUsers.clear();}
}
