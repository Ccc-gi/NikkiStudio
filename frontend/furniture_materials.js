import * as T from 'three';
import {KTX2Loader} from 'three/addons/loaders/KTX2Loader.js';
import {textureQueue,textureBlob,textureBuffer} from './asset_loading.js';
import {prepareFoliageForm} from './foliage_form.js';
import {applyViewCutaway} from './view_cutaway.js';
import {applyCarpetNoise,applyFoliageShading} from './foliage_material.js';
import {applyAerialFade} from './aerial_fade.js';
import {applyRockGrass} from './rock_grass_material.js';
import {applyRockDetail,applyStoneStain,isRockMaterial,isStoneSurface} from './rock_detail.js';
import {applyCloudShadow} from './cloud_shadow.js';
import {registerTextureFiltering,configureTextureFiltering} from './texture_filtering.js';
import {resolveDyePlan,resolveDyeDescriptor,applyDyeShader} from './furniture_dye.js';
import {applyTextureQuality} from './texture_quality.js';

let dyeManifest=null;
// Lazy: importing this module in Node (tests) has no base URL, so an eager fetch
// of a relative path throws at import time and takes the whole test down.
function loadDyeManifest(){
  if(!dyeManifest){const pending=fetch('/furniture_dye_manifest.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('染色映射加载失败');return r.json();});dyeManifest=pending;pending.catch(()=>{if(dyeManifest===pending)dyeManifest=null;});}
  return dyeManifest;
}
export function updateDyeManifest(data,{merge=false}={}){
  if(!merge){dyeManifest=Promise.resolve(data);return dyeManifest;}
  const previous=loadDyeManifest();
  dyeManifest=previous.then(current=>({...current,
    configs:{...current.configs,...data.configs},parts:{...current.parts,...data.parts},
    materials:{...current.materials,...data.materials}}));
  return dyeManifest;
}
export async function furnitureDyeConfig(id){return (await loadDyeManifest()).configs[String(id)]??null;}
export async function furnitureDyeContext(id,colors,partIndex=0){
  const data=await loadDyeManifest(),plan=resolveDyePlan(data.configs[String(id)],colors);
  return {...plan,offset:data.parts[String(id)]?.[partIndex]?.offset??0};
}

const textureCache = new Map(), materialCache = new Map();
export const materialDiagnostics = {errors: new Set(), textured: new Set(), fallback: new Set(), mipmapped:new Set()};
let manifestPromise = null;
function loadMaterialManifest(){
  if (!manifestPromise) manifestPromise = fetch('/scene_material_manifest.json').then(r => {
    if (!r.ok) throw new Error('材质映射加载失败');
    return r.json();
  });
  return manifestPromise;
}
export function updateMaterialManifest(data){manifestPromise=Promise.resolve(data);}
const loader = new T.TextureLoader();
const gpuLoader=new KTX2Loader();let textureRenderer;
gpuLoader.setTranscoderPath('/vendor/examples/jsm/libs/basis/');
// A browser can stall on the transcoder worker instead of failing, which used to
// leave a material without its base colour texture.
const KTX2_TIMEOUT_MS=4000;
const within=(promise,ms,label)=>Promise.race([promise,new Promise((_,reject)=>setTimeout(()=>reject(Error(label)),ms))]);
export function setTextureRenderer(renderer){textureRenderer=renderer;gpuLoader.detectSupport(renderer);configureTextureFiltering(undefined,renderer.capabilities.getMaxAnisotropy());}
async function textureBufferForQuality(url,quality){
  const size=quality==='light'?512:quality==='preview'?1024:0;
  if(!size||!url.startsWith('/asset/'))return textureBuffer(url);
  try{return await textureBuffer(url.replace('/asset/','/api/texture-mips/'+size+'/'));}
  catch{return textureBuffer(url);}
}
async function loadTexture(url,quality){
  if(url.endsWith('.ktx2')){
    const png=()=>loadTexture(url.replace('/asset/','/api/texture-png/').replace('.ktx2','.png'),quality);
    const buffer=await textureBufferForQuality(url,quality);
    const header=new DataView(buffer),format=header.getUint32(12,true);
    // A cropped mip can start between BC blocks. WebGL rejects that upload
    // after decoding succeeds, so choose the PNG before handing it to the GPU.
    if(header.getUint32(20,true)%4 || header.getUint32(24,true)%4)return png();
    const extension=format===145?'EXT_texture_compression_bptc':format===139||format===141?'EXT_texture_compression_rgtc':'WEBGL_compressed_texture_s3tc';
    if(!textureRenderer?.extensions.has(extension))return png();
    try{
      const decode=new Promise((resolve,reject)=>gpuLoader.parse(buffer,t=>resolve(applyTextureQuality(t,quality)),reject));
      return await within(decode,KTX2_TIMEOUT_MS,'ktx2 解码超时');
    }catch{
      // A GPU that advertises BPTC can still fail or hang on a specific block
      // format or transcoder; the exported PNG always exists for every texture.
      return png();
    }
  }
  const objectUrl=URL.createObjectURL(await textureBlob(url,quality));
  try{return await loader.loadAsync(objectUrl);}finally{URL.revokeObjectURL(objectUrl);}
}
export const clayMaterial = new T.MeshStandardMaterial({color:0xc9d5dc, roughness:.8, side:T.DoubleSide});
applyViewCutaway(clayMaterial);
async function texture(url, color = false, quality='preview') {
  if (!url) return null;
  const key = url + ':' + color + ':' + quality;
  if (!textureCache.has(key)) textureCache.set(key, textureQueue(async()=>{
    return loadTexture(url,quality);
  }).then(t => {
    t.flipY = false;
    t.wrapS = t.wrapT = T.RepeatWrapping;
    t.colorSpace = color ? T.SRGBColorSpace : T.NoColorSpace;
    t.magFilter=T.LinearFilter;
    t.minFilter=!t.isCompressedTexture || t.mipmaps.length>1 ? T.LinearMipmapLinearFilter : T.LinearFilter;
    registerTextureFiltering(t);
    if(!t.isCompressedTexture || t.mipmaps.length>1)materialDiagnostics.mipmapped.add(url);
    return t;
  }).catch(() => {textureCache.delete(key);materialDiagnostics.errors.add(url); return null;}));
  return textureCache.get(key);
}
export {texture as gameTexture};
async function material(desc,quality) {
  const key = quality+':'+JSON.stringify(desc);
  if (!materialCache.has(key)) materialCache.set(key, (async () => {
    let [map, normalMap, orm, palette, dyeMask] = await Promise.all([
      texture(desc.color,true,quality), texture(desc.normal,false,quality), texture(['ORM','OR'].includes(desc.ormLayout) ? desc.orm : null,false,quality),
      texture(desc.dyePalette,true,quality),texture(desc.dyeMask,false,quality)
    ]);
    if(desc.layeredTerrain&&Number.isFinite(desc.uvRepeat)&&desc.uvRepeat>0){
      const repeat=t=>{if(!t)return null;const copy=t.clone();copy.repeat.setScalar(desc.uvRepeat);copy.needsUpdate=true;return copy;};
      map=repeat(map);normalMap=repeat(normalMap);orm=repeat(orm);
    }
    const water = desc.effect === 'water',glass=desc.effect==='glass';
    const m = new T.MeshStandardMaterial({name:desc.name, map, normalMap,
      normalScale:new T.Vector2(desc.foliage ? .55 : desc.normalIntensity??.7,desc.foliage ? -.55 : -(desc.normalIntensity??.7)), roughness:water ? .15 : desc.roughness ?? .8,
      metalness:0, side:desc.twoSided || desc.masked ? T.DoubleSide : T.FrontSide,
      alphaTest:desc.masked && !water && map ? desc.alphaTest : 0,
      transparent:water||glass, opacity:water ? .65 : glass ? .55 : 1,
      color:water ? 0x609caa : map ? 0xffffff : 0xc9d5dc});
    if (desc.tint) m.color.setRGB(...desc.tint);
    // Only explicitly identified ORM textures use standard glTF channel packing.
    if (orm) {m.aoMap=orm; m.aoMapIntensity=.75; m.roughnessMap=orm; m.roughness=1;if(desc.ormLayout==='ORM'){m.metalnessMap=orm;m.metalness=1;}}
    if(/^MI_INT_Prop_Gameplay_393a$/i.test(desc.name)){
      m.metalness=0;
      m.normalScale.multiplyScalar(.55);
      const originalKey=m.customProgramCacheKey();
      m.onBeforeCompile=shader=>{
        shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\nroughnessFactor=mix(0.48,0.75,roughnessFactor);');
      };
      m.customProgramCacheKey=()=>originalKey+'|carved-stone';
    }
    if(desc.foliage && map){
      const blossom=!/leaf|leaves|branch|stem|_green/i.test(desc.name||'') && /flower|bloom|petal|rose|hydrangea|wisteria|gardenShrub|lily|peony|tulip/i.test(desc.name||'');
      // Grass and meadow tufts stand on the lawn; a height ramp measured from
      // world y=0 would darken the whole field.
      const groundVegetation = /grass/i.test(desc.name || '');
      const shadeOpts = groundVegetation
        ? {heightOcclusion:false,transmission:.38,wrapBias:.55,rimStrength:.30}
        : (blossom ? {transmission:.50,wrapBias:.55,rimStrength:.10,blossom:true} : {});
      applyFoliageShading(m, shadeOpts);
      // Ground-cover flower carpets are one large card; at the global cutout of
      // 0.2 the whole card survives and reads as spilled paint. Trim it back so
      // the individual blossoms separate.
      if(/Shrub_69/i.test(desc.name||''))m.alphaTest=.46;
      // Shrubs and climbers are large cards of flat colour; a little world-space
      // clumping stops whole hedges reading as one painted mass.
      if(/Shrub/i.test(desc.name||''))applyCarpetNoise(m,{scale:2.2,amount:.22});
    }
    if(desc.topGrass){const grassMap=await texture(desc.topGrass,true,quality);if(grassMap)applyRockGrass(m,grassMap,desc.topGrassTint);}
    if(desc.topGrass||isRockMaterial(desc.name))applyRockDetail(m);
    if(isStoneSurface(desc.name))applyStoneStain(m);
    if(normalMap?.format===T.RED_GREEN_RGTC2_Format){
      const prior=m.onBeforeCompile,priorKey=m.customProgramCacheKey.bind(m);
      m.onBeforeCompile=(shader,renderer)=>{prior.call(m,shader,renderer);shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_maps>',T.ShaderChunk.normal_fragment_maps.replace('mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;','mapN = texture2D( normalMap, vNormalMapUv ).xyz * 2.0 - 1.0;\nmapN.z=sqrt(max(0.0,1.0-dot(mapN.xy,mapN.xy)));'));};
      m.customProgramCacheKey=()=>priorKey()+'|bc5-normal';
    }
    applyAerialFade(m);
    applyCloudShadow(m);
    if(palette&&dyeMask)applyDyeShader(m,palette,dyeMask);
    if(!m.transparent && !desc.layeredTerrain && !/^MI_NH_Ground_/.test(m.name))applyViewCutaway(m);
    m.userData.dyePalette=Boolean(palette&&dyeMask);
    m.userData.textured=Boolean(map);
    m.userData.textureQuality=quality;
    m.userData.textureErrors=[desc.color&&!map?'color':null,desc.normal&&!normalMap?'normal':null].filter(Boolean);
    if(m.userData.textureErrors.length)materialCache.delete(key);
    m.userData.resolved=Boolean(map||desc.effect||desc.tint);
    m.userData.approximation=Boolean(water || desc.inferredLocalTexture);
    if (map) materialDiagnostics.textured.add(key); else materialDiagnostics.fallback.add(key);
    return m;
  })());
  return materialCache.get(key);
}
export async function gameMaterial(desc,quality='preview'){return material(desc,quality);}
export async function applyFurnitureMaterials(part,path,asset,quality='preview',dye={slots:{},missing:[],offset:0}) {
  const knownSlots=asset.materialSlots??(await loadMaterialManifest())[path];
  let slots=knownSlots??{};const meshes=[];
  if(path.startsWith('/asset/')&&!knownSlots){try{const response=await fetch(path.replace('/asset/','/api/material/'));if(response.ok)slots=await response.json();else materialDiagnostics.errors.add(path+' · 材质解析失败');}catch(e){materialDiagnostics.errors.add(path+' · '+e.message);}}
  if(path.startsWith('/cached-asset/')){try{const response=await fetch(path.replace('/cached-asset/','/api/cached-material/'));if(response.ok)slots=await response.json();}catch(e){materialDiagnostics.errors.add(path+' · '+e.message);}}
  part.traverse(o=>{if(o.isMesh)meshes.push(o)});
  const counts={textured:0,fallback:0,dyeIssues:[...(dye.missing??[])],dyedSlots:0};
  let slotIndex=dye.offset??0;
  const meshOffsets=meshes.map(o=>{const start=slotIndex;slotIndex+=Array.isArray(o.material)?o.material.length:1;return start;});
  await Promise.all(meshes.map(async (o,meshIndex)=>{
    if(!o.userData.sourceMaterials)o.userData.sourceMaterials=Array.isArray(o.material)?o.material:[o.material];
    const originals=o.userData.sourceMaterials;
    const resolved=await Promise.all(originals.map(async(original,index)=>{
      let desc=slots[original.name];
      if(!desc && originals.length===1 && Object.keys(slots).length===1)desc=Object.values(slots)[0];
      if(!desc && asset.textures?.color)desc={name:original.name,...asset.textures,roughness:.9};
      if(!desc){
        // Texture-less exported glTF defaults to metallic=1, roughness=1.
        // A missing UE descriptor must stay a visible, explicitly unresolved placeholder.
        const fallback=original.clone();
        if(!fallback.map){fallback.color.set(0xc9d5dc);fallback.metalness=0;fallback.roughness=.8;}
        if(fallback.isMeshStandardMaterial&&!fallback.transparent)applyViewCutaway(fallback);
        fallback.userData.textured=Boolean(fallback.map);
        fallback.userData.resolved=false;
        return fallback;
      }
      const slot=desc.slotIndex==null?meshOffsets[meshIndex]+index:Number(dye.offset??0)+desc.slotIndex;
      const choice=dye.slots[slot];
      const registry=desc.variants?desc:(await loadDyeManifest()).materials[path]?.[original.name];
      const result=resolveDyeDescriptor(desc,registry,choice);
      let layered=false;
      if(dye.instanceColorLayer!==null&&dye.instanceColorLayer!==undefined&&desc.variants?.foliageColor?.[dye.instanceColorLayer]){
        result.desc={...result.desc,color:desc.variants.foliageColor[dye.instanceColorLayer]};layered=true;
      }
      // Colour-variant trees share a grayscale leaf map; tint only their
      // foliage so trunks keep their own material.
      if(!layered&&dye.foliageTint&&result.desc.foliage&&!result.desc.tint)result.desc={...result.desc,tint:dye.foliageTint};
      if(choice&&(choice.pattern||choice.tint)){
        if(!result.issues.length&&(!result.desc.dyePalette||o.geometry.attributes.uv2))counts.dyedSlots++;
        counts.dyeIssues.push(...result.issues.map(issue=>original.name+' · '+issue));
      }
      if(result.desc.dyePalette&&!o.geometry.attributes.uv2){counts.dyeIssues.push(original.name+' · 缺少染色 UV');delete result.desc.dyePalette;}
      return material(result.desc,quality);
    }));
    if(resolved.some(m=>m.userData.canopyShading))prepareFoliageForm(o.geometry);
    for(const m of resolved){if(m.userData.textured)counts.textured++;else if(!m.userData.resolved)counts.fallback++;}
    if(o.geometry.attributes.uv && !o.geometry.attributes.uv1 && resolved.some(m=>m.aoMap))o.geometry.setAttribute('uv1',o.geometry.attributes.uv);
    o.userData.renderMaterial=Array.isArray(o.material)?resolved:resolved[0];
    o.material=o.userData.renderMaterial;
  }));
  return counts;
}
export function setClayMode(group,enabled){group.traverse(o=>{if(o.isMesh&&o.userData.renderMaterial)o.material=enabled?clayMaterial:o.userData.renderMaterial})}
