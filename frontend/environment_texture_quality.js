import * as T from 'three';

// Cache material bundles, not whole scenes. Only the latest requested quality
// may commit; a failed request can be retried without removing the visible one.
export function createQualitySwitcher({quality,value,load,apply}){
  const cache=new Map([[quality,Promise.resolve(value)]]);
  let revision=0,current=quality;
  return {
    async setQuality(next){
      const request=++revision;
      if(!cache.has(next)){
        const pending=Promise.resolve().then(()=>load(next));
        cache.set(next,pending);
        pending.catch(()=>{if(cache.get(next)===pending)cache.delete(next);});
      }
      const bundle=await cache.get(next);
      if(request!==revision)return false;
      try{apply(bundle,next);}catch(error){cache.delete(next);throw error;}
      current=next;return true;
    },
    get quality(){return current;}
  };
}

// The original exported slot names drive material resolution. Staging shares
// geometry and never copies or mutates live transforms, instances or shaders.
export function materialStage(sources){
  const root=new T.Group(),meshes=[];
  for(const source of sources){
    const originals=source.userData.sourceMaterials??(Array.isArray(source.material)?source.material:[source.material]);
    const mesh=new T.Mesh(source.geometry,Array.isArray(source.material)?originals:originals[0]);
    root.add(mesh);meshes.push(mesh);
  }
  return {root,meshes};
}

export function assertMaterialMaps(sources,materials){
  for(let i=0;i<sources.length;i++){
    const before=Array.isArray(sources[i].material)?sources[i].material:[sources[i].material];
    const after=Array.isArray(materials[i])?materials[i]:[materials[i]];
    for(const material of after)if(material?.userData.textureErrors?.length)throw Error('环境贴图加载失败：'+material.name+' / '+material.userData.textureErrors.join(', '));
    for(let slot=0;slot<before.length;slot++)for(const key of ['map','normalMap']){
      if(before[slot]?.[key]&&!after[slot]?.[key])throw Error('环境贴图加载失败：'+before[slot].name+' / '+key);
    }
  }
}

export function textureSummary(root){
  const textures=new Set(),samples=[];let max=0,geometryHash=2166136261;
  root.traverse(o=>{
    if(!o.isMesh)return;
    const key=o.uuid+o.geometry.uuid+o.matrix.toArray().join(',');
    for(const c of key)geometryHash=Math.imul(geometryHash^c.charCodeAt(0),16777619)>>>0;
    for(const material of Array.isArray(o.material)?o.material:[o.material]){
      const map=material?.map;if(!map||textures.has(map))continue;textures.add(map);
      const width=map.image?.width??0,height=map.image?.height??0;
      max=Math.max(max,width,height);
      samples.push({name:material.name,width,height,quality:material.userData.textureQuality});
    }
  });
  samples.sort((a,b)=>Math.max(b.width,b.height)-Math.max(a.width,a.height));
  return {max,count:textures.size,samples:samples.slice(0,8),geometryHash};
}
