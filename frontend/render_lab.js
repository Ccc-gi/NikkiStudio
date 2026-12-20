// Independent WebGL experiment based on Three.js' open-source composer and GTAO.
// Scene data and coordinate transforms are shared with the editor, not its renderer.
import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {GTAOPass} from 'three/addons/postprocessing/GTAOPass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {unrealQuaternionToScene,saveRotationToScene} from './unreal_transform.js';
import {pcss} from './drei_pcss.js';
import {createLightingRig} from './scene_lighting.js';

const status=document.querySelector('#status');
const renderer=new T.WebGLRenderer({antialias:true,powerPreference:'high-performance'});
renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));renderer.setSize(innerWidth,innerHeight);
renderer.outputColorSpace=T.SRGBColorSpace;renderer.toneMapping=T.ACESFilmicToneMapping;renderer.toneMappingExposure=1.0;
// PCSS needs the raw depth texture, so the comparison sampler of PCFSoft is
// swapped for BasicShadowMap and the filtering happens in our shadow chunk.
renderer.shadowMap.enabled=true;renderer.shadowMap.type=T.BasicShadowMap;
pcss({size:12,samples:8});document.body.prepend(renderer.domElement);
const scene=new T.Scene();scene.background=new T.Color(0xcfe0ea);
const camera=new T.PerspectiveCamera(45,innerWidth/innerHeight,.1,3000);
const controls=new OrbitControls(camera,renderer.domElement);controls.enableDamping=true;controls.target.set(26,0,48);camera.position.set(230,190,340);controls.update();
const rig=createLightingRig({renderer,scene,preset:'garden'});const sun=rig.sun;
const renderTarget=new T.WebGLRenderTarget(innerWidth,innerHeight,{type:T.HalfFloatType,samples:4});
const composer=new EffectComposer(renderer,renderTarget);composer.addPass(new RenderPass(scene,camera));
// GTAOPass uses an override material for depth/normals; masked leaf cards then
// become solid rectangles. Exclude cutout foliage from that pass only.
class FoliageSafeGTAO extends GTAOPass{
  _overrideVisibility(){
    super._overrideVisibility();
    this.scene.traverse(o=>{if(!o.isMesh||!o.visible)return;const mats=Array.isArray(o.material)?o.material:[o.material];
      if(mats.some(m=>m?.alphaTest>0)){o.visible=false;this._visibilityCache.push(o);}});
  }
}
const ao=new FoliageSafeGTAO(scene,camera,innerWidth,innerHeight);ao.blendIntensity=.38;composer.addPass(ao);composer.addPass(new OutputPass());
document.querySelector('#ao').onchange=e=>ao.enabled=e.target.checked;
document.querySelector('#overview').onclick=()=>{controls.target.set(26,0,48);camera.position.set(230,190,340);controls.update();};
document.querySelector('#garden').onclick=()=>{controls.target.set(7,2,38);camera.position.set(28,20,65);controls.update();};
new ResizeObserver(()=>{camera.aspect=innerWidth/innerHeight;camera.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);composer.setSize(innerWidth,innerHeight);}).observe(document.body);

const loader=new GLTFLoader(),textureLoader=new T.TextureLoader(),models=new Map(),textures=new Map(),terrainLayers={};
function texture(url,color){
  if(!url)return Promise.resolve(null);
  const key=url+':'+color;if(!textures.has(key))textures.set(key,(async()=>{
    const png=url.replace('/asset/','/api/texture-png/').replace(/\.ktx2$/,'.png');
    const t=await textureLoader.loadAsync(png);t.flipY=false;t.wrapS=t.wrapT=T.RepeatWrapping;t.colorSpace=color?T.SRGBColorSpace:T.NoColorSpace;t.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());return t;
  })().catch(()=>null));return textures.get(key);
}
async function model(path){
  if(!models.has(path))models.set(path,(async()=>{
    const [gltf,response]=await Promise.all([loader.loadAsync(path),fetch(path.replace('/asset/','/api/material/'))]);
    const plan=response.ok?await response.json():{},jobs=[];
    gltf.scene.traverse(mesh=>{if(!mesh.isMesh)return;
      const source=Array.isArray(mesh.material)?mesh.material:[mesh.material];
      jobs.push(Promise.all(source.map(async old=>{
        const d=plan[old.name];if(!d)return old;
        const [map,normalMap]=await Promise.all([texture(d.color,true),texture(d.normal,false)]);
        const m=new T.MeshStandardMaterial({name:old.name,map,normalMap,roughness:d.roughness??.85,metalness:0,side:d.twoSided||d.masked?T.DoubleSide:T.FrontSide,alphaTest:d.masked&&map?(d.alphaTest??.33):0});
        if(d.tint)m.color.setRGB(...d.tint);
        if(d.name==='MI_NH_Ground_12')m.color.setRGB(1.45,1.5,1.35);
        const grass=terrainLayers.MI_NH_Ground_10?.[2];
        if((d.name==='MI_NH_Ground_12'||d.name==='MI_NH_Ground_13')&&grass&&mesh.geometry.getAttribute('color')){
          const garden=d.name==='MI_NH_Ground_13';m.vertexColors=false;
          m.onBeforeCompile=shader=>{
            shader.uniforms.labGrass={value:grass};
            shader.vertexShader='attribute vec4 color; varying float labGrassWeight; varying vec3 labGrassWorld;\n'+shader.vertexShader;
            shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
              vec4 wp=vec4(transformed,1.0);
              #ifdef USE_INSTANCING
                wp=instanceMatrix*wp;
              #endif
              labGrassWorld=(modelMatrix*wp).xyz;labGrassWeight=color.b;
            `);
            shader.fragmentShader='uniform sampler2D labGrass; varying float labGrassWeight; varying vec3 labGrassWorld;\n'+shader.fragmentShader;
            shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
              vec3 g=texture2D(labGrass,labGrassWorld.xz/5.0).rgb*diffuse;
              diffuseColor.rgb=mix(diffuseColor.rgb,g,${garden?'smoothstep(.12,.9,labGrassWeight)':'1.0'});
            `);
          };m.customProgramCacheKey=()=>`lab-grass-${d.name}`;
        }
        const layers=terrainLayers[d.name];
        if(layers?.length===3&&mesh.geometry.getAttribute('color')){
          m.vertexColors=false;
          m.onBeforeCompile=shader=>{
            shader.uniforms.labLayerA={value:layers[0]};shader.uniforms.labLayerB={value:layers[1]};shader.uniforms.labLayerC={value:layers[2]};
            shader.vertexShader='attribute vec4 color; varying vec3 labWeights; varying vec3 labWorld;\n'+shader.vertexShader;
            shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
              vec4 wp=vec4(transformed,1.0);
              #ifdef USE_INSTANCING
                wp=instanceMatrix*wp;
              #endif
              labWorld=(modelMatrix*wp).xyz;labWeights=color.rgb;
            `);
            shader.fragmentShader='uniform sampler2D labLayerA; uniform sampler2D labLayerB; uniform sampler2D labLayerC; varying vec3 labWeights; varying vec3 labWorld;\n'+shader.fragmentShader;
            shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
              vec2 terrainUV=labWorld.xz/5.0;
              diffuseColor.rgb=mix(diffuseColor.rgb,texture2D(labLayerA,terrainUV).rgb*diffuse,smoothstep(0.05,0.95,labWeights.r));
              diffuseColor.rgb=mix(diffuseColor.rgb,texture2D(labLayerB,terrainUV).rgb*diffuse,smoothstep(0.05,0.95,labWeights.g));
              diffuseColor.rgb=mix(diffuseColor.rgb,texture2D(labLayerC,terrainUV).rgb*diffuse,smoothstep(0.05,0.95,labWeights.b));
            `);
          };
          m.customProgramCacheKey=()=>`lab-terrain-${d.name}`;
        }
        return m;
      })).then(materials=>{mesh.material=Array.isArray(mesh.material)?materials:materials[0];mesh.castShadow=true;mesh.receiveShadow=true;}));
    });await Promise.all(jobs);gltf.scene.updateMatrixWorld(true);return gltf.scene;
  })());return models.get(path);
}
const xyz=(v,defaults)=>[v?.X??defaults[0],v?.Z??defaults[1],v?.Y??defaults[2]];
async function place(component){
  const template=await model(component.path),parent=new T.Group();
  parent.position.fromArray(xyz(component.location,[0,0,0]).map(x=>x/100));
  const r=component.rotation??{};parent.quaternion.fromArray(saveRotationToScene({x:r.Pitch??0,y:r.Yaw??0,z:r.Roll??0}));
  parent.scale.fromArray(xyz(component.scale,[1,1,1]));scene.add(parent);
  if(component.instances.length>10){
    template.traverse(mesh=>{if(!mesh.isMesh)return;const batch=new T.InstancedMesh(mesh.geometry,mesh.material,component.instances.length);
      component.instances.forEach((instance,i)=>{const p=instance.Translation??{},q=instance.Rotation??{},s=instance.Scale3D??{};
        const m=new T.Matrix4().compose(new T.Vector3().fromArray(xyz(p,[0,0,0]).map(x=>x/100)),new T.Quaternion().fromArray(unrealQuaternionToScene([q.X??0,q.Y??0,q.Z??0,q.W??1])),new T.Vector3().fromArray(xyz(s,[1,1,1])));
        batch.setMatrixAt(i,m.multiply(mesh.matrixWorld));});batch.instanceMatrix.needsUpdate=true;batch.castShadow=true;batch.receiveShadow=true;parent.add(batch);});
  }else for(const instance of component.instances){const item=template.clone(true),p=instance.Translation??{},q=instance.Rotation??{},s=instance.Scale3D??{};
    item.position.fromArray(xyz(p,[0,0,0]).map(x=>x/100));item.quaternion.fromArray(unrealQuaternionToScene([q.X??0,q.Y??0,q.Z??0,q.W??1]));item.scale.fromArray(xyz(s,[1,1,1]));parent.add(item);}
}
async function start(){
  try{
    const [res,riverRes]=await Promise.all([fetch('/api/home-scene'),fetch('/api/home-river')]);if(!res.ok||!riverRes.ok)throw Error('请先在编辑器校验游戏资源');
    const [data,river]=await Promise.all([res.json(),riverRes.json()]);let next=0,done=0,failed=0;
    await Promise.all(Object.entries(data.shoreLayers??{}).map(async([name,urls])=>{
      const maps=await Promise.all(urls.map(url=>texture(url,true)));if(maps.every(Boolean))terrainLayers[name]=maps;
    }));
    await Promise.all(Array.from({length:5},async()=>{while(next<data.components.length){const c=data.components[next++];try{await place(c);}catch(e){console.warn(c.path,e);failed++;}status.textContent=`正在加载游戏场景 ${++done}/${data.components.length} · 失败 ${failed}`;}}));
    const water=(await loader.loadAsync(river.mesh)).scene;water.position.fromArray(river.position);water.traverse(o=>{if(o.isMesh){o.material=new T.MeshStandardMaterial({color:0x3578a5,roughness:.24,metalness:.05,side:T.DoubleSide});o.receiveShadow=true;}});scene.add(water);
    status.textContent=`独立实时渲染验证 · ${done-failed}/${done} 项资源\n固定日光，环境遮蔽可切换。`;
  }catch(error){status.textContent='加载失败：'+error.message;console.error(error);}
}
window.__lab={renderer,scene,camera,controls,sun,rig,composer,ao};window.THREE=T;
// The shadow radius tracks the camera distance: a fixed 90 m box wastes texels
// when the view is close and clips long tree shadows when it is far.
function shadowRadius(){return Math.ceil(Math.max(40,Math.min(150,camera.position.distanceTo(controls.target)*.8))/2)*2;}
renderer.setAnimationLoop(()=>{controls.update();rig.update(camera,controls.target,shadowRadius());composer.render();});start();
