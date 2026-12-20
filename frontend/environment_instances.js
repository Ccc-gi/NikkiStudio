import * as T from 'three';
import {installInstancePasses,InstanceDrawLists,markInstanceRange} from './instance_passes.js';
import {nativeLevels,chooseNativeLevel,nativeLodSettings,lodViewportScale} from './native_lod.js';

function pack(entry,target,indices,main,shadow){
  const {mesh}=target;
  let first=indices.length,end=0;
  for(let i=0;i<indices.length;i++){
    const index=indices[i];
    if(target.indices[i]===index)continue;
    target.indices[i]=index;
    for(let k=0;k<16;k++)mesh.instanceMatrix.array[i*16+k]=entry.matrices[index*16+k];
    if(entry.colours)for(let k=0;k<3;k++)mesh.instanceColor.array[i*3+k]=entry.colours[index*3+k];
    if(i<first)first=i;
    end=i+1;
  }
  target.indices.length=indices.length;
  if(end){
    markInstanceRange(mesh.instanceMatrix,first,end);
    if(entry.colours)markInstanceRange(mesh.instanceColor,first,end);
  }
  target.passes.set(main,shadow);
}

function supported(mesh){
  const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
  return mesh.isInstancedMesh&&mesh.count>0&&!mesh.morphTexture
    &&!materials.some(m=>m?.transparent)
    &&!Object.values(mesh.geometry.attributes).some(a=>a.isInstancedBufferAttribute);
}

// Native public-scene instances are immutable. Keep their source matrices and
// colours outside userData, and compact only the GPU draw prefix. Geometry,
// material ownership, texture switching and full sorting bounds stay unchanged.
export class EnvironmentInstances {
  lists=new InstanceDrawLists();
  constructor(root){
    this.root=root;this.entries=[];this.enabled=true;this.separatePasses=true;
    this.view=new T.Frustum();this.shadow=new T.Frustum();this.clip=new T.Matrix4();
    this.last=[];this.metrics={total:0,submitted:0,culled:0,resident:0,shadow:0};
    root.updateWorldMatrix(true,true);
    root.traverse(mesh=>{
      if(!supported(mesh))return;
      const count=mesh.count,matrix=new T.Matrix4(),local=[];
      if(!mesh.geometry.boundingSphere)mesh.geometry.computeBoundingSphere();
      if(!mesh.boundingBox)mesh.computeBoundingBox();
      if(!mesh.boundingSphere)mesh.computeBoundingSphere();
      for(let i=0;i<count;i++){mesh.getMatrixAt(i,matrix);local.push(mesh.geometry.boundingSphere.clone().applyMatrix4(matrix));}
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      if(mesh.instanceColor)mesh.instanceColor.setUsage(T.DynamicDrawUsage);
      this.entries.push({mesh,count,matrices:mesh.instanceMatrix.array.slice(0,count*16),colours:mesh.instanceColor?.array.slice(0,count*3),
        local,world:local.map(()=>new T.Sphere()),bounds:new T.Sphere(),worldMatrix:[],indices:Array.from({length:count},(_,i)=>i),
        desiredVisible:mesh.visible,lastVisible:mesh.visible,passes:installInstancePasses(mesh),variants:[],lodSelection:new Uint8Array(count)});
    });
  }
  update(camera,shadowCamera=null){
    camera.updateMatrixWorld();this.clip.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);this.view.setFromProjectionMatrix(this.clip);
    const viewState=[this.enabled,this.separatePasses,nativeLodSettings.enabled,nativeLodSettings.pixels,lodViewportScale(camera),...this.clip.elements];
    if(shadowCamera){shadowCamera.updateMatrixWorld();this.clip.multiplyMatrices(shadowCamera.projectionMatrix,shadowCamera.matrixWorldInverse);this.shadow.setFromProjectionMatrix(this.clip);viewState.push(...this.clip.elements);}
    const viewChanged=viewState.length!==this.last.length||viewState.some((value,i)=>value!==this.last[i]);
    this.last=viewState;
    const lists=this.lists;
    let total=0,submitted=0,resident=0,shadow=0;
    for(const entry of this.entries){
      const {mesh}=entry;mesh.updateWorldMatrix(true,false);
      const lods=nativeLevels(mesh.geometry);
      while(entry.variants.length<lods.length-1){
        const variant=new T.InstancedMesh(lods[entry.variants.length+1],mesh.material,entry.count);
        variant.instanceMatrix.setUsage(T.DynamicDrawUsage);
        if(entry.colours)variant.instanceColor=new T.InstancedBufferAttribute(new Float32Array(entry.count*3),3).setUsage(T.DynamicDrawUsage);
        variant.castShadow=false;variant.receiveShadow=mesh.receiveShadow;variant.raycast=()=>{};
        variant.boundingBox=mesh.boundingBox.clone();variant.boundingSphere=mesh.boundingSphere.clone();
        variant.matrixAutoUpdate=false;variant.matrixWorldAutoUpdate=false;variant.userData.nativeLodRender=true;
        mesh.parent.add(variant);entry.variants.push({mesh:variant,indices:[],passes:installInstancePasses(variant)});
      }
      for(const variant of entry.variants){variant.mesh.matrix.copy(mesh.matrix);variant.mesh.matrixWorld.copy(mesh.matrixWorld);variant.mesh.material=mesh.material;variant.mesh.userData.renderMaterial=mesh.userData.renderMaterial??mesh.material;variant.mesh.castShadow=false;variant.mesh.receiveShadow=mesh.receiveShadow;}
      if(mesh.visible!==entry.lastVisible)entry.desiredVisible=mesh.visible;
      let active=entry.desiredVisible;for(let p=mesh.parent;p;p=p.parent)active=active&&p.visible;
      mesh.userData.cullingSourceVisible=entry.desiredVisible;
      const elements=mesh.matrixWorld.elements;
      const changed=elements.some((value,i)=>value!==entry.worldMatrix[i]);
      if(changed){
        entry.worldMatrix=[...elements];entry.bounds.copy(mesh.boundingSphere).applyMatrix4(mesh.matrixWorld);entry.bounds.radius+=.25;
        entry.local.forEach((sphere,i)=>{entry.world[i].copy(sphere).applyMatrix4(mesh.matrixWorld);entry.world[i].radius+=.25;});
      }
      if(viewChanged||changed||entry.active!==active||entry.castShadow!==mesh.castShadow||entry.lodCount!==lods.length){
        entry.active=active;entry.castShadow=mesh.castShadow;entry.lodCount=lods.length;
        lists.reset(lods.length,this.separatePasses||(nativeLodSettings.enabled&&lods.length>1));
        const inView=!this.enabled||this.view.intersectsSphere(entry.bounds);
        const inShadow=Boolean(shadowCamera&&mesh.castShadow&&(!this.enabled||this.shadow.intersectsSphere(entry.bounds)));
        if(active&&(inView||inShadow))for(let i=0;i<entry.count;i++){
          const level=chooseNativeLevel(entry.world[i],camera,lods.length,entry.lodSelection[i]);entry.lodSelection[i]=level;
          const visible=inView&&(!this.enabled||this.view.intersectsSphere(entry.world[i]));
          lists.add(i,level,visible,inShadow&&(!visible||level!==0)&&(!this.enabled||this.shadow.intersectsSphere(entry.world[i])));
        }
        const main=lists.finish(),indices=lists.levels[0];
        pack(entry,entry,indices,main,mesh.castShadow&&shadowCamera?indices.length:0);
        for(let i=0;i<entry.variants.length;i++){
          const list=lists.levels[i+1];pack(entry,entry.variants[i],list,list.length,0);
        }
        entry.lastVisible=mesh.visible;
      }
      if(active)total+=entry.count;
      submitted+=entry.passes.main;resident+=entry.indices.length;shadow+=entry.passes.shadow;
      for(const variant of entry.variants){submitted+=variant.passes.main;resident+=variant.indices.length;}
    }
    this.metrics={total,submitted,culled:total-submitted,resident,shadow};
  }
}
