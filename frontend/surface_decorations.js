import * as T from 'three';
import {createGrassField} from './grass_field.js';
import {grassWindSpeed,grassWindStrength} from './vegetation_settings.js';
import {packedDensity,surfaceGrassIndex,surfaceGrassTufts,surfaceSeed} from './surface_grass_scatter.js';
import {assertMaterialMaps} from './environment_texture_quality.js';
export {packedDensity,surfaceGrassIndex,surfaceHeight,surfaceVerticalScale} from './surface_grass_scatter.js';

export function surfaceWeight(data,u,v){
  const w=data.resolution?.X??0,h=data.resolution?.Y??0,table=data.weights??data.coverage;
  if(w<1||h<1||!table||table.length!==w*h)return 0;
  const x=Math.min(w-1,Math.max(0,Math.floor(u*w))),y=Math.min(h-1,Math.max(0,Math.floor(v*h)));
  return Math.min(1,Math.max(0,(table[y*w+x]??0)/255));
}
export function surfaceCoverage(data,u,v){return surfaceWeight(data,u,v)>0;}

export function speciesBudget(data,width,depth){
  // Kept for callers that still estimate density from the surface area.
  const area=Math.max(1,(Math.abs(width)*Math.abs(depth))/10000);
  return Math.min(1500,Math.max(240,Math.round(area*.6)));
}

function windMaterial(src,windUniform,field){
  const m=src.clone();
  m.onBeforeCompile=src.onBeforeCompile;m.customProgramCacheKey=src.customProgramCacheKey;
  const prior=m.onBeforeCompile,priorKey=m.customProgramCacheKey&&m.customProgramCacheKey.bind(m);
  m.onBeforeCompile=(shader,...rest)=>{
    if(prior)prior.call(m,shader,...rest);
    shader.uniforms.uGrassWind=windUniform;
    shader.uniforms.uGrassWindSpeed=grassWindSpeed;shader.uniforms.uGrassWindStrength=grassWindStrength;
    shader.uniforms.uGrassContact=field.contactUniforms.texture;
    shader.uniforms.uGrassContactBounds=field.contactUniforms.bounds;
    shader.vertexShader=`uniform float uGrassWind;
      uniform float uGrassWindSpeed;
      uniform float uGrassWindStrength;
      varying float vGrassTip;
      varying vec2 vHomeGrassXZ;
      `+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
        vGrassTip=clamp(position.y,0.0,1.0);
        #ifdef USE_INSTANCING
          vec3 windOrigin=(modelMatrix*instanceMatrix[3]).xyz;
        #else
          vec3 windOrigin=vec3(0.0);
        #endif
        float windPhase=uGrassWind*1.6*uGrassWindSpeed+windOrigin.x*.42+windOrigin.z*.31;
        float windBend=sin(windPhase)*.62+sin(windPhase*2.3+1.7)*.38;
        float windTip=clamp(position.y,0.0,1.0);
        transformed.x+=windBend*windTip*.012*uGrassWindStrength;
        transformed.z+=cos(windPhase*.77)*windTip*.006*uGrassWindStrength;`);
    shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`
      #ifdef USE_INSTANCING
        vHomeGrassXZ=(modelMatrix*instanceMatrix*vec4(transformed,1.0)).xz;
      #else
        vHomeGrassXZ=(modelMatrix*vec4(transformed,1.0)).xz;
      #endif
      #include <project_vertex>`);
    shader.fragmentShader=`varying float vGrassTip;
      varying vec2 vHomeGrassXZ;
      uniform sampler2D uGrassContact;
      uniform vec4 uGrassContactBounds;
      `+shader.fragmentShader.replace('#include <color_fragment>',`#include <color_fragment>
        vec2 contactUV=(vHomeGrassXZ-uGrassContactBounds.xy)/uGrassContactBounds.zw;
        if(all(greaterThanEqual(contactUV,vec2(0.0)))&&all(lessThanEqual(contactUV,vec2(1.0)))&&texture2D(uGrassContact,contactUV).r>.5)discard;
`);
  };
  m.customProgramCacheKey=()=>(priorKey?priorKey():'')+'|native-surface-grass|contact-mask';
  m.needsUpdate=true;
  return m;
}


export function installSurfaceDecorations({getModel,prepareMaterial,assignMaterials,clone,onModel=()=>{}}){
  const plans=new Map(),models=new Map(),fields=new Set(),byGroup=new Map(),recipes=new Map();
  let generation=0,indexes=new WeakMap(),targetQuality=null,cullingEnabled=true,drawMerging=true,viewCaching=true;
  function plan(id,version){
    const key=version+'/'+String(id);
    if(!plans.has(key))plans.set(key,fetch('/api/decorations/'+encodeURIComponent(version)+'/'+encodeURIComponent(String(id))).then(async r=>{
      if(!r.ok)throw Error((await r.json()).error??'花草装饰解析失败');return r.json();
    }).catch(error=>{plans.delete(key);throw error;}));
    return plans.get(key);
  }
  async function modelFor(variety,quality){
    const key=variety.path+'|'+String(variety.colorLayer??'')+'|'+quality;
    if(!models.has(key))models.set(key,(async()=>{
      const template=(await getModel(variety.path)).scene;onModel(variety.path,template);
      const model=clone(template);
      assignMaterials(model,await prepareMaterial(variety.path,{materialColorLayer:variety.colorLayer},quality));
      model.updateMatrixWorld(true);return model;
    })().catch(error=>{models.delete(key);throw error;}));
    return models.get(key);
  }
  function sourcesIn(model){const sources=[];model.traverse(o=>{if(o.isMesh)sources.push(o);});return sources;}
  async function latestModel(variety,fallback){
    let quality=targetQuality??fallback;
    for(;;){const model=await modelFor(variety,quality),latest=targetQuality??fallback;if(latest===quality)return {model,quality};quality=latest;}
  }
  function indexFor(desc,local,part){
    if(!indexes.has(desc))indexes.set(desc,new Map());
    const cache=indexes.get(desc),key=local.scale.toArray().join(',');
    if(!cache.has(key))cache.set(key,surfaceGrassIndex(desc,local,part));
    return cache.get(key);
  }
  function register(group,local,recipe,model,quality){
    const sources=sourcesIn(model);if(!sources.length)return;
    const windUniform={value:0};let field;
    const materials=sources.map(source=>windMaterial(source.material,windUniform,{get contactUniforms(){return field.contactUniforms;}}));
    function* scatter(){
      for(const tuft of surfaceGrassTufts(recipe.desc,recipe.type,recipe.index,recipe.seed))
        yield tuft?.varietyIndex===recipe.varietyIndex?tuft:null;
    }
    const variety=recipe.variety,maxScale=Math.max(1,...Object.values(variety.scale??{}).flatMap(range=>[Math.abs(Number(range.Min??1)),Math.abs(Number(range.Max??1))]))
      *Math.max(1,...Object.values(variety.meshScale??{}).map(value=>Math.abs(Number(value))));
    let padding=3;
    for(const source of sources){if(!source.geometry.boundingSphere)source.geometry.computeBoundingSphere();const sphere=source.geometry.boundingSphere.clone().applyMatrix4(source.matrixWorld);padding=Math.max(padding,(sphere.center.length()+sphere.radius)*maxScale+.1);}
    field=createGrassField({group,index:recipe.index,sources,materials,scatter,contactMask:false,boundsPadding:padding,
      sampleHeight:(x,z)=>{const y=recipe.index.sampleHeight(x,z);return y===null?null:{y};},
      onRender:()=>{windUniform.value=performance.now()*.001;}});
    field.setCullingEnabled(cullingEnabled);
    field.setDrawMerging(drawMerging);
    field.setViewCaching(viewCaching);
    group.userData.surfaceDecorations=true;group.userData.surfaceRecipe=recipe.key;
    group.userData.distribution='baked-density';
    group.userData.textureQuality=quality;
    const entry={field,group,local,recipe,sources,materials,windUniform,quality,request:0};
    fields.add(entry);byGroup.set(group,entry);local.userData.surfaceGrass=true;return entry;
  }
  function discardClone(group){
    // Cloned instance buffers belong to the clone, while geometry/materials are
    // shared. Re-register its own live field instead of rendering a frozen copy.
    group.traverse(o=>{if(o.isInstancedMesh)o.dispose();});group.clear();
  }
  async function attach(mesh,id,asset,quality){
    if(!asset.blueprint?.includes('/Grass/'))return;
    const ticket=generation;
    try{
      const version=asset.path?.split('/')[2];if(!version)return;
      const data=await plan(id,version);if(ticket!==generation)return;
      for(const [componentIndex,component] of (asset.components??[]).entries()){
        const desc=data.components.find(d=>d.mesh===component.package),local=mesh.children[componentIndex];
        if(!desc||!local)continue;
        for(const child of [...local.children])if(child.userData.surfaceRecipe){discardClone(child);local.remove(child);}
        const part=local.children[0];if(!part)continue;
        const index=indexFor(desc,local,part);if(!index)continue;
        for(const [typeIndex,raw] of (desc.types??[]).entries()){
          const type={...raw,field:raw.field??typeIndex,varieties:(raw.varieties??[]).filter(v=>v.path&&Number(v.density)>0)};
          for(const [varietyIndex,variety] of type.varieties.entries()){
            const key=JSON.stringify([version,id,component.package,local.scale.toArray(),type.field,variety.path]);
            if(local.children.some(c=>byGroup.has(c)&&c.userData.surfaceRecipe===key))continue;
            const recipe={key,index,desc,type,varietyIndex,variety,seed:surfaceSeed(version+'/'+id+'/'+component.package+'/'+type.field)};
            const latest=await latestModel(variety,quality);if(ticket!==generation)return;
            const group=new T.Group();group.name='SurfaceGrass';
            group.scale.set(1/(local.scale.x||1),1/(local.scale.y||1),1/(local.scale.z||1));
            recipes.set(key,recipe);local.add(group);register(group,local,recipe,latest.model,latest.quality);
          }
        }
      }
      mesh.userData.decorationStatus='烘焙密度与高度场 · 确定性近似';
    }catch(error){if(ticket===generation){mesh.userData.decorationError=error.message;console.warn('花草装饰：'+error.message);}}
  }
  function attachedAndVisible(group){
    for(let p=group;p;p=p.parent){if(!p.visible)return false;if(p.isScene)return true;}
    return false;
  }
  let nextField=0;
  attach.update=(camera,active,detail=1,workBudgetMs=3)=>{
    // A frame has one construction budget, shared by every surface grass field.
    // Round-robin continuation prevents later visible fields from starving.
    const entries=[...fields],deadline=performance.now()+Math.max(0,workBudgetMs);
    for(let i=0;i<entries.length;i++){
      const entry=entries[(i+nextField)%entries.length];
      // Hidden/deleted/undo-cached owners must not generate or spend draw budget.
      if(!active){entry.group.visible=false;continue;}
      entry.group.visible=true;
      if(attachedAndVisible(entry.group))entry.field.update(camera,true,detail,Math.max(0,deadline-performance.now()));
    }
    if(entries.length)nextField=(nextField+1)%entries.length;
  };
  attach.sync=root=>{
    const ticket=generation;
    root.traverse(group=>{
      const key=group.userData.surfaceRecipe;
      if(!key||byGroup.has(group)||!recipes.has(key))return;
      const recipe=recipes.get(key),quality=group.userData.textureQuality??'preview';
      discardClone(group);
      latestModel(recipe.variety,quality).then(latest=>{
        if(ticket===generation&&group.parent&&!byGroup.has(group))register(group,group.parent,recipe,latest.model,latest.quality);
      }).catch(error=>{group.userData.decorationError=error.message;});
    });
  };
  attach.setTextureQuality=async quality=>{
    targetQuality=quality;
    await Promise.all([...fields].map(async entry=>{
      const request=++entry.request;if(entry.quality===quality)return;
      const model=await modelFor(entry.recipe.variety,quality);
      if(!fields.has(entry)||request!==entry.request)return;
      const sources=sourcesIn(model);if(sources.length!==entry.materials.length)throw Error('表面草材质槽数量变化');
      assertMaterialMaps(entry.sources,sources.map(source=>source.material));
      const materials=sources.map(source=>windMaterial(source.material,entry.windUniform,entry.field));
      entry.field.setMaterials(materials);for(const material of entry.materials)material.dispose();
      entry.sources=sources;entry.materials=materials;entry.quality=quality;entry.group.userData.textureQuality=quality;
    }));
  };
  attach.setCullingEnabled=value=>{cullingEnabled=Boolean(value);for(const entry of fields)entry.field.setCullingEnabled(cullingEnabled);};
  attach.setDrawMerging=value=>{drawMerging=Boolean(value);for(const entry of fields)entry.field.setDrawMerging(drawMerging);};
  attach.setViewCaching=value=>{viewCaching=Boolean(value);for(const entry of fields)entry.field.setViewCaching(viewCaching);};
  attach.clear=()=>{
    generation++;
    for(const entry of fields){entry.field.dispose();entry.local.remove(entry.group);delete entry.local.userData.surfaceGrass;for(const material of entry.materials)material.dispose();}
    fields.clear();byGroup.clear();recipes.clear();indexes=new WeakMap();
  };
  attach.stats=()=>({fields:fields.size,cachedFields:[...fields].filter(e=>e.group.userData.reusedView).length,building:[...fields].filter(e=>e.group.userData.state==='building').length,deferred:[...fields].filter(e=>e.group.userData.state==='deferred').length,instances:[...fields].reduce((n,e)=>n+(e.group.userData.instanceCount??0),0),
    drawn:[...fields].reduce((n,e)=>n+(attachedAndVisible(e.group)?e.group.userData.drawnCount??0:0),0)});
  return attach;
}
