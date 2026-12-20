import {LAWN_FIELD} from './lawn_shading.js';
import * as T from 'three';
import {createGrassField} from './grass_field.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {applyFurnitureMaterials} from './furniture_materials.js';
import {grassWindSpeed,grassWindStrength} from './vegetation_settings.js';
import {createQualitySwitcher,materialStage,assertMaterialMaps} from './environment_texture_quality.js';
import {bakeGrassCover} from './grass_cover.js';
import {grassModelBounds,grassModelHeight,applyGrassDistanceFade} from './grass_distance.js';

const CELL=12, SPACING=.62, MAX_TUFT_HEIGHT_SCALE=.26;
const rand=(x,z,s=0)=>{let n=Math.imul(x|0,73856093)^Math.imul(z|0,19349663)^Math.imul(s|0,83492791);n=Math.imul(n^(n>>>16),0x45d9f3b);n=Math.imul(n^(n>>>16),0x45d9f3b);return ((n^(n>>>16))>>>0)/4294967296;};

// Index the original floor's upward triangles in world space; never sample the
// invisible generated editor ground or the river and garden meshes.
export function indexFloor(root){
  root.updateMatrixWorld(true);
  const triangles=[],cells=new Map(),a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3();
  root.traverse(mesh=>{
    if(!mesh.isMesh || !(Array.isArray(mesh.material)?mesh.material:[mesh.material]).some(m=>m?.name==='MI_NH_Ground_12'))return;
    const p=mesh.geometry.getAttribute('position'),idx=mesh.geometry.index,count=idx?idx.count:p.count;
    const point=(v,i)=>v.fromBufferAttribute(p,idx?idx.getX(i):i).applyMatrix4(mesh.matrixWorld);
    for(let i=0;i+2<count;i+=3){
      point(a,i);point(b,i+1);point(c,i+2);
      const normal=new T.Vector3().subVectors(b,a).cross(new T.Vector3().subVectors(c,a)).normalize();
      if(normal.y<0)normal.negate();if(normal.y<.9)continue;
      const denom=(b.z-c.z)*(a.x-c.x)+(c.x-b.x)*(a.z-c.z);if(Math.abs(denom)<1e-8)continue;
      const t={a:a.clone(),b:b.clone(),c:c.clone(),normal,denom};const id=triangles.push(t)-1;
      const x0=Math.floor(Math.min(a.x,b.x,c.x)/CELL),x1=Math.floor(Math.max(a.x,b.x,c.x)/CELL);
      const z0=Math.floor(Math.min(a.z,b.z,c.z)/CELL),z1=Math.floor(Math.max(a.z,b.z,c.z)/CELL);
      for(let x=x0;x<=x1;x++)for(let z=z0;z<=z1;z++){const key=x+','+z;if(!cells.has(key))cells.set(key,[]);cells.get(key).push(id);}
    }
  });
  return {triangles,cells};
}

export function floorHeight(index,x,z){
  let best=null;
  for(const id of index.cells.get(Math.floor(x/CELL)+','+Math.floor(z/CELL))??[]){
    const t=index.triangles[id],{a,b,c}=t;
    const u=((b.z-c.z)*(x-c.x)+(c.x-b.x)*(z-c.z))/t.denom;
    const v=((c.z-a.z)*(x-c.x)+(a.x-c.x)*(z-c.z))/t.denom,w=1-u-v;
    if(u < -1e-6 || v < -1e-6 || w < -1e-6)continue;
    const y=u*a.y+v*b.y+w*c.y;if(best===null||y>best.y)best={y,normal:t.normal};
  }
  return best;
}

export async function createHomeGrass(scene,publicScene,{quality='preview',getModel=null,onModel=()=>{},renderer=null}={}){
  const floor=await fetch('/api/home-floor',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('无法读取游戏地面');return r.json();});
  const version=floor.path.split('/')[2];
  const data=await fetch('/api/decorations/'+encodeURIComponent(version)+'/1170000467').then(r=>{if(!r.ok)throw Error('无法读取游戏草种');return r.json();});
  const type=data.components?.flatMap(c=>c.types??[]).find(t=>t.path?.endsWith('/LGT_Grass_Common_Home.uasset'));
  const variety=type?.varieties?.find(v=>v.path?.includes('S_NHNature_Grass_03'));
  if(!variety)throw Error('游戏常用草丛模型不可用');
  const template=(await (getModel?getModel(variety.path):new GLTFLoader().loadAsync(variety.path))).scene;
  onModel(variety.path,template);
  const model=getModel?template.clone(true):template;
  await applyFurnitureMaterials(model,variety.path,{},quality);model.updateMatrixWorld(true);
  const source=[];model.traverse(o=>{if(o.isMesh)source.push(o);});
  const index=indexFloor(publicScene);if(!index.triangles.length||!source.length)throw Error('未找到游戏地面或草丛网格');
  const group=new T.Group();group.name='GameHomeGrass';group.visible=false;scene.add(group);
  const windUniform={value:0};
  const modelBounds=grassModelBounds(source),modelHeight=grassModelHeight(modelBounds);
  const fadeUniforms={uGrassViewport:{value:new T.Vector2()},uGrassFadeEnabled:{value:renderer?1:0}};
  // Sway the tips in the vertex shader: the instance matrix supplies the patch
  // of grass, so each tuft moves on its own phase while neighbours stay in step.
  const ownedMaterials=new Set();
  function withWind(materials,parts){
    return materials.map((src,i)=>{
    const m=src.clone();m.onBeforeCompile=src.onBeforeCompile;m.customProgramCacheKey=src.customProgramCacheKey;
    // Height is measured in the common source space, including local transforms
    // of a multi-part grass model and the identity transform of its atlas.
    const e=parts[i].matrixWorld.elements;
    const tipAxis={value:new T.Vector4(e[1],e[5],e[9],e[13]).divideScalar(modelHeight)};
    const prior=m.onBeforeCompile,priorKey=m.customProgramCacheKey&&m.customProgramCacheKey.bind(m);
    m.onBeforeCompile=(shader,...rest)=>{
      if(prior)prior.call(m,shader,...rest);
      shader.uniforms.uGrassWind=windUniform;
      shader.uniforms.uGrassTipAxis=tipAxis;
      shader.uniforms.uGrassWindSpeed=grassWindSpeed;shader.uniforms.uGrassWindStrength=grassWindStrength;
      shader.uniforms.uGrassContact=field.contactUniforms.texture;
      shader.uniforms.uGrassContactBounds=field.contactUniforms.bounds;
      shader.vertexShader='uniform vec4 uGrassTipAxis;\nuniform float uGrassWind;\nuniform float uGrassWindSpeed;\nuniform float uGrassWindStrength;\nvarying float vGrassTip;\nvarying vec2 vHomeGrassXZ;\n'+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
        vGrassTip=clamp(dot(uGrassTipAxis,vec4(position,1.0)),0.0,1.0);
        #ifdef USE_INSTANCING
          vec3 windOrigin=vec3(instanceMatrix[3][0],instanceMatrix[3][1],instanceMatrix[3][2]);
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
      // Blades are lit almost edge-on at eye height, so the sun rarely reaches the
      // tips. Brightening them by height is what makes the canopy read as backlit
      // grass instead of a flat green mass.
      shader.fragmentShader=LAWN_FIELD+'varying float vGrassTip;\nvarying vec2 vHomeGrassXZ;\nuniform sampler2D uGrassContact;\nuniform vec4 uGrassContactBounds;\n'+shader.fragmentShader.replace(
        '#include <color_fragment>',
        `#include <color_fragment>
         vec2 contactUV=(vHomeGrassXZ-uGrassContactBounds.xy)/uGrassContactBounds.zw;
         if(all(greaterThanEqual(contactUV,vec2(0.0)))&&all(lessThanEqual(contactUV,vec2(1.0)))&&texture2D(uGrassContact,contactUV).r>.5)discard;
         // Bases sit in their neighbours' shade, so they take the sky's colour;
         // tips sit in the sun and stay warm. A pure brightness ramp leaves the
         // whole canopy the same saturated green.
         vec3 grassShadeTint=vec3(0.60,0.76,0.90);
         vec3 grassLitTint=vec3(0.96,1.0,0.96);
         diffuseColor.rgb*=mix(grassShadeTint,grassLitTint,smoothstep(0.15,1.0,vGrassTip));
         diffuseColor.rgb*=mix(0.98,1.06,smoothstep(0.20,1.0,vGrassTip));
         // A touch of desaturation towards the blade's own luma; matching the reference's
         // average saturation exactly turns the field to dust, so this stays small.
         float grassLuma=dot(diffuseColor.rgb,vec3(0.2126,0.7152,0.0722));
         diffuseColor.rgb=mix(diffuseColor.rgb,grassLuma*vec3(1.04,1.02,0.96),0.10);`);
      // Evaluate the colour field only after rejected cutout pixels are gone.
      shader.fragmentShader=shader.fragmentShader.replace('#include <roughnessmap_fragment>',`
        diffuseColor.rgb*=lawnTint(vHomeGrassXZ);
        #include <roughnessmap_fragment>`);
    };
    m.customProgramCacheKey=()=>(priorKey?priorKey():'')+'|mown-lawn|contact-mask';
    if(renderer)applyGrassDistanceFade(m,fadeUniforms,parts[i].matrixWorld,modelHeight);
    m.needsUpdate=true;ownedMaterials.add(m);return m;
    });
  }
  const initial=withWind(source.map(mesh=>mesh.material),source);
  const covers=new Map();
  function coverFor(materials){
    if(!renderer)return null;
    if(!covers.has(materials)){
      const cover=bakeGrassCover(renderer,source,materials);cover.materials=withWind([cover.material],[cover.source]);
      covers.set(materials,cover);
    }
    return covers.get(materials);
  }
  const cover=coverFor(initial);
  const switcher=createQualitySwitcher({quality,value:initial,
    async load(next){
      const stage=materialStage(source);
      await applyFurnitureMaterials(stage.root,variety.path,{},next);
      const materials=stage.meshes.map(mesh=>mesh.material);
      assertMaterialMaps(source,materials);
      return withWind(materials,source);
    },
    apply(materials,next){
      assertMaterialMaps(source,materials);
      field.setMaterials(materials);
      const cover=coverFor(materials);if(cover)field.setCoverageMaterials(cover.materials);
      group.userData.textureQuality=next;
    }
  });
  group.userData.textureQuality=quality;
  group.userData.style='mown-lawn';
  const matrix=new T.Matrix4(),position=new T.Vector3(),scale=new T.Vector3(),up=new T.Vector3(0,1,0),normal=new T.Vector3(),rotation=new T.Quaternion(),twist=new T.Quaternion(),leanQ=new T.Quaternion(),leanAxis=new T.Vector3(),tint=new T.Color();
  function tuftAt(ix,iz){
    const px=(ix+.5+(rand(ix,iz,1)-.5)*.18)*SPACING,pz=(iz+.5+(rand(ix,iz,2)-.5)*.18)*SPACING;
    const cellHit=floorHeight(index,px,pz);
    if(!cellHit)return null;
    const d={x:px,z:pz,y:cellHit.y,nx:cellHit.normal.x,ny:cellHit.normal.y,nz:cellHit.normal.z,
      roll3:rand(ix,iz,3),roll8:rand(ix,iz,8),shade:rand(ix,iz,6),yellow:rand(ix,iz,7),
      angle:rand(ix,iz,5)*Math.PI*2};
    d.windAng=d.angle;
    return d;
  }

  // A tuft's shape and tint are fixed in world space, independent of the camera.
  function makeTuft(ix,iz){
    const d=tuftAt(ix,iz);
    if(!d)return null;
    position.set(d.x,d.y+.006,d.z);normal.set(d.nx,d.ny,d.nz);
    rotation.setFromUnitVectors(up,normal);twist.setFromAxisAngle(up,d.angle);rotation.multiply(twist);
    // Nearly upright, evenly cut blades with only a slight natural lean.
    const lean=.008+d.roll8*.012;
    leanAxis.set(Math.cos(d.windAng),0,Math.sin(d.windAng));
    leanQ.setFromAxisAngle(leanAxis,lean);rotation.premultiply(leanQ);
    // The original mesh is ~56 cm tall and 1.9 m wide. Compress its height
    // to 12–15 cm, with less lateral spread so the blades stay slightly upright.
    const height=MAX_TUFT_HEIGHT_SCALE-.04+rand(ix,iz,9)*.04,width=.52+rand(ix,iz,10)*.03;
    scale.set(width,height,width);matrix.compose(position,rotation,scale);
    // Per-blade tint: one flat green across thousands of instances is what makes
    // a lawn look like carpet instead of grass. LOD changes draw counts,
    // never a tuft's colour or shape.
    const shade=.97+d.shade*.06,yellow=.45+(d.yellow-.5)*.08;
    tint.setRGB(shade*(1.0+yellow*.10),shade*(.99+yellow*.08),shade*(.88-yellow*.06));
    return {matrix,tint,rank:d.roll3};
  }
  const field=createGrassField({group,index,sources:source,materials:initial,makeTuft,
    coverage:cover?{sources:[cover.source],materials:cover.materials}:null,
    distanceFade:cover?{enabled:fadeUniforms.uGrassFadeEnabled,viewport:fadeUniforms.uGrassViewport,maxTuftHeight:modelHeight*MAX_TUFT_HEIGHT_SCALE}:null,
    sampleHeight:(x,z)=>floorHeight(index,x,z),spacing:SPACING,
    onRender:()=>{windUniform.value=performance.now()*.001;}});
  let enabled=false;
  return {group,
    setCullingEnabled:value=>field.setCullingEnabled(value),
    setDrawMerging:value=>field.setDrawMerging(value),
    setFarMerging:value=>field.setFarMerging(value),
    setViewCaching:value=>field.setViewCaching(value),
    setDistanceFadeEnabled(value){fadeUniforms.uGrassFadeEnabled.value=renderer&&value?1:0;},
    update(camera,active,detail=1,workBudgetMs=3){enabled=active;if(renderer)renderer.getDrawingBufferSize(fadeUniforms.uGrassViewport.value);field.update(camera,active,detail,workBudgetMs);},
    syncObjects:root=>field.occupancy.syncObjects(root),
    updateObjects:objects=>field.occupancy.updateObjects(objects),
    removeObjects:objects=>field.occupancy.removeObjects(objects),
    setTextureQuality:next=>switcher.setQuality(next),
    dispose(){scene.remove(group);field.dispose();for(const material of ownedMaterials)material.dispose();for(const cover of covers.values())cover.dispose();},
    get enabled(){return enabled;}
  };
}
