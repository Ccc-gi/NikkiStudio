import {LAWN_FIELD} from './lawn_shading.js';
import * as T from 'three';
import {canopyShadowUniform, canopyBoundsUniform} from './canopy_shadow_map.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {createQueue,modelBuffer} from './asset_loading.js';
import {unrealQuaternionToScene,saveRotationToScene} from './unreal_transform.js';
import {applyFurnitureMaterials,gameTexture} from './furniture_materials.js';
import {createQualitySwitcher,materialStage,assertMaterialMaps} from './environment_texture_quality.js';
import {showReconstructedTerrain} from './terrain_display.js';
import {applyAerialFade, aerialUniform, aerialFocusUniform, aerialRangeUniform, AERIAL_GLSL, HOME_FOG_FRAGMENT} from './aerial_fade.js';

// Linear Layer 01 tint on the home lawn. Use the same exposure compensation
// for the floor and its transitions into paths, shore and rock.
const LAWN_TINT=[.711775,.822917,.617009].map(channel=>channel*1.88);
const LAWN_GLSL=`vec3(${LAWN_TINT.join(',')})`;

// Shared across every ground copy: the material cache key is identical for all
// of them, so three reuses one program and only the first uniform object is
// uploaded to the GPU.
// Use the same world-space grass projection on both the main island and shore.
export function matchHomeFloorGrass(model){
  model.traverse(object=>{
    if(!object.isMesh)return;
    const adjust=material=>{
      if(material?.name!=='MI_NH_Ground_12')return material;
      const copy=material.clone(),compile=material.onBeforeCompile.bind(material),key=material.customProgramCacheKey.bind(material);
      copy.color.fromArray(LAWN_TINT);copy.aoMap=null;
      copy.onBeforeCompile=(shader,renderer)=>{
        compile(shader,renderer);
        shader.vertexShader='varying vec3 floorGrassPosition;\nvarying float floorViewDepth;\n'+shader.vertexShader;
        shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
          vec4 floorVertex=vec4(transformed,1.0);
          #ifdef USE_INSTANCING
            floorVertex=instanceMatrix*floorVertex;
          #endif
          floorGrassPosition=(modelMatrix*floorVertex).xyz;
          floorViewDepth=-mvPosition.z;
        `);
        shader.uniforms.uAerialScale=aerialUniform;
        shader.uniforms.uAerialFocusDepth=aerialFocusUniform;
        shader.uniforms.uAerialRange=aerialRangeUniform;
        shader.uniforms.uCanopyShadow=canopyShadowUniform;
        shader.uniforms.uCanopyBounds=canopyBoundsUniform;
        copy.userData.aerial=true;
        shader.fragmentShader='varying vec3 floorGrassPosition;\nvarying float floorViewDepth;\nuniform sampler2D uCanopyShadow;\nuniform vec4 uCanopyBounds;\n'+AERIAL_GLSL+LAWN_FIELD+shader.fragmentShader;
        shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`#ifdef USE_MAP
          // Soften subpixel blades while retaining the source texture underfoot.
          float lawnDistance=smoothstep(15.0,75.0,floorViewDepth);
          vec4 floorGrass=texture2D(map,floorGrassPosition.xz/5.0,0.95*lawnDistance);
          diffuseColor*=floorGrass;
          diffuseColor.rgb*=lawnTint(floorGrassPosition.xz);
          // Soft pools of shade under the trees, baked from the canopy footprints.
          vec2 gCanopyUV=(floorGrassPosition.xz-uCanopyBounds.xy)/uCanopyBounds.z;
          if(gCanopyUV.x>0.0&&gCanopyUV.x<1.0&&gCanopyUV.y>0.0&&gCanopyUV.y<1.0){
            float gCanopy=texture2D(uCanopyShadow,gCanopyUV).r;
            diffuseColor.rgb*=1.0-gCanopy*0.27;
          }
        #endif`).replace('#include <fog_fragment>',`${HOME_FOG_FRAGMENT}
          // Apply after lighting, just like furniture: tinting the albedo alone
          // lets warm ground light turn distant blue-grey back into green.
          gl_FragColor.rgb=aerialColour(gl_FragColor.rgb,floorViewDepth);`);
      };
      copy.customProgramCacheKey=()=>key()+'|home-floor-world-lawn-v6';copy.needsUpdate=true;return copy;
    };
    object.material=Array.isArray(object.material)?object.material.map(adjust):adjust(object.material);
    // The rendered meshes are clones of this model, so onBeforeRender would be
    // dropped here; the render loop updates the shared aerial view every frame.
    object.userData.renderMaterial=object.material;
  });
}

// The home foundation's Ground_10/11 uses UE terrain layers. Reuse the actual
// home grass albedo on upward-facing portions while retaining the original rock
// on steep slopes; road and decorative material slots are left intact.
function restoreHomeGrass(model,grassMap,shoreLayers={},edgeBlend=null){
  if(!grassMap)return;
  model.traverse(object=>{
    if(!object.isMesh)return;
    const replace=original=>{
      const layers=shoreLayers[original?.name];
      if(layers?.length===3 && object.geometry.getAttribute('color')){
        const copy=original.clone();copy.vertexColors=false;copy.aoMap=null;
        copy.onBeforeCompile=shader=>{
          shader.uniforms.shoreLayer2={value:layers[0]};shader.uniforms.shoreLayer3={value:layers[1]};shader.uniforms.shoreLayer4={value:layers[2]};
          if(edgeBlend){shader.uniforms.floorEdgeMask=edgeBlend.mask;shader.uniforms.floorEdgeMap=edgeBlend.map;shader.uniforms.floorEdgeBounds=edgeBlend.bounds;}
          shader.vertexShader='attribute vec4 color; varying vec3 shoreWeights; varying vec3 shorePosition;\n'+shader.vertexShader;
          shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
            vec4 shoreVertex=vec4(transformed,1.0);
            #ifdef USE_INSTANCING
              shoreVertex=instanceMatrix*shoreVertex;
            #endif
            shorePosition=(modelMatrix*shoreVertex).xyz;shoreWeights=color.rgb;
          `);
          shader.fragmentShader='uniform sampler2D shoreLayer2; uniform sampler2D shoreLayer3; uniform sampler2D shoreLayer4; '+(edgeBlend?'uniform sampler2D floorEdgeMask; uniform sampler2D floorEdgeMap; uniform vec4 floorEdgeBounds; ':'')+'varying vec3 shoreWeights; varying vec3 shorePosition;\n'+shader.fragmentShader;
          shader.fragmentShader=LAWN_FIELD+shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
            vec2 shoreUV=shorePosition.xz/5.0;
            vec3 layer2=texture2D(shoreLayer2,shoreUV).rgb*diffuse;
            vec3 layer3=texture2D(shoreLayer3,shoreUV).rgb*diffuse;
            vec3 layer4=texture2D(shoreLayer4,shoreUV).rgb*diffuse;
            diffuseColor.rgb=mix(diffuseColor.rgb,layer2,smoothstep(0.05,0.95,shoreWeights.r));
            diffuseColor.rgb=mix(diffuseColor.rgb,layer3,smoothstep(0.05,0.95,shoreWeights.g));
            diffuseColor.rgb=mix(diffuseColor.rgb,layer4,smoothstep(0.05,0.95,shoreWeights.b));
            ${edgeBlend?`vec2 edgeUV=(shorePosition.xz-floorEdgeBounds.xy)/floorEdgeBounds.zw;
            if(all(greaterThanEqual(edgeUV,vec2(0.0))) && all(lessThanEqual(edgeUV,vec2(1.0)))) {
              float edgeWeight=texture2D(floorEdgeMask,edgeUV).r;
              vec3 floorGrass=texture2D(floorEdgeMap,shoreUV).rgb*${LAWN_GLSL}*lawnTint(shorePosition.xz);
              diffuseColor.rgb=mix(diffuseColor.rgb,floorGrass,edgeWeight);
            }`:''}
          `);
        };
        // Three clones userData but drops the original shader callbacks.
        // Reattach distance shading here and let prepare() rebind cloud light.
        delete copy.userData.aerial;
        delete copy.userData.cloudShadowUniforms;
        copy.customProgramCacheKey=()=>`home-shore-layers-${original.name}-edge-v4`;
        return applyAerialFade(copy);
      }
      if(original?.name==='MI_NH_Ground_13' && object.geometry.getAttribute('color')){
        const copy=original.clone(),compile=original.onBeforeCompile.bind(original),key=original.customProgramCacheKey.bind(original);
        // The path and its foundation occupy nearly identical heights.
        copy.polygonOffset=true;copy.polygonOffsetFactor=-1;copy.polygonOffsetUnits=-1;
        // The source layer contains an engine checkerboard placeholder, not an
        // actual AO/roughness texture. Do not render it as surface shading.
        copy.aoMap=null;copy.roughnessMap=null;copy.metalnessMap=null;copy.roughness=.9;copy.metalness=0;
        copy.vertexColors=false;
        copy.onBeforeCompile=(shader,renderer)=>{
          compile(shader,renderer);
          shader.uniforms.homeGrassMap={value:grassMap};
          if(edgeBlend){shader.uniforms.floorEdgeMask=edgeBlend.mask;shader.uniforms.floorEdgeMap=edgeBlend.map;shader.uniforms.floorEdgeBounds=edgeBlend.bounds;}
          shader.vertexShader='attribute vec4 color; varying float homeGrassWeight; varying vec3 homeGrassPosition;\n'+shader.vertexShader;
          shader.vertexShader=shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
            vec4 homeVertex=vec4(transformed,1.0);
            #ifdef USE_INSTANCING
              homeVertex=instanceMatrix*homeVertex;
            #endif
            homeGrassPosition=(modelMatrix*homeVertex).xyz;
            homeGrassWeight=color.b;
          `);
          shader.fragmentShader='uniform sampler2D homeGrassMap; '+(edgeBlend?'uniform sampler2D floorEdgeMask; uniform sampler2D floorEdgeMap; uniform vec4 floorEdgeBounds; ':'')+'varying float homeGrassWeight; varying vec3 homeGrassPosition;\n'+shader.fragmentShader;
          shader.fragmentShader=LAWN_FIELD+shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
            vec3 gardenGrass=texture2D(homeGrassMap,homeGrassPosition.xz/5.0).rgb;
            diffuseColor.rgb=mix(diffuseColor.rgb,gardenGrass*diffuse,smoothstep(0.12,0.9,homeGrassWeight));
            ${edgeBlend?`vec2 edgeUV=(homeGrassPosition.xz-floorEdgeBounds.xy)/floorEdgeBounds.zw;
            if(all(greaterThanEqual(edgeUV,vec2(0.0))) && all(lessThanEqual(edgeUV,vec2(1.0)))) {
              float edgeWeight=texture2D(floorEdgeMask,edgeUV).r;
              vec3 floorGrass=texture2D(floorEdgeMap,homeGrassPosition.xz/5.0).rgb*${LAWN_GLSL}*lawnTint(homeGrassPosition.xz);
              diffuseColor.rgb=mix(diffuseColor.rgb,floorGrass,edgeWeight);
            }`:''}
          `);
        };
        copy.customProgramCacheKey=()=>key()+'|home-garden-edge-grass-v2';
        copy.needsUpdate=true;
        return copy;
      }
      if(!original || !['MI_NH_Ground_10','MI_NH_Ground_11'].includes(original.name) || !original.userData.topGrass)return original;
      const copy=original.clone(),compile=original.onBeforeCompile.bind(original),key=original.customProgramCacheKey.bind(original);
      copy.onBeforeCompile=(shader,renderer)=>{
        compile(shader,renderer);
        if(shader.uniforms.rockGrassMap)shader.uniforms.rockGrassMap.value=grassMap;
      };
      copy.customProgramCacheKey=()=>key()+'|home-grass';
      copy.needsUpdate=true;
      return copy;
    };
    object.material=Array.isArray(object.material)?object.material.map(replace):replace(object.material);
    object.userData.renderMaterial=object.material;
  });
}

function blendRockEdge(model,edgeBlend){
  model.traverse(object=>{
    if(!object.isMesh)return;
    const adjust=original=>{
      if(!original?.userData.topGrass)return original;
      const copy=original.clone(),compile=original.onBeforeCompile.bind(original),key=original.customProgramCacheKey.bind(original);
      copy.onBeforeCompile=(shader,renderer)=>{
        compile(shader,renderer);
        shader.uniforms.floorEdgeMask=edgeBlend.mask;shader.uniforms.floorEdgeMap=edgeBlend.map;shader.uniforms.floorEdgeBounds=edgeBlend.bounds;
        shader.fragmentShader='uniform sampler2D floorEdgeMask; uniform sampler2D floorEdgeMap; uniform vec4 floorEdgeBounds;\n'+shader.fragmentShader;
        shader.fragmentShader=LAWN_FIELD+shader.fragmentShader.replace('diffuseColor.rgb=mix(diffuseColor.rgb,grassColor*rockGrassTint*diffuse,grassSlope*0.92);',`diffuseColor.rgb=mix(diffuseColor.rgb,grassColor*rockGrassTint*diffuse,grassSlope*0.92);
          vec2 edgeUV=(grassPosition.xz-floorEdgeBounds.xy)/floorEdgeBounds.zw;
          if(all(greaterThanEqual(edgeUV,vec2(0.0))) && all(lessThanEqual(edgeUV,vec2(1.0)))) {
            float edgeWeight=texture2D(floorEdgeMask,edgeUV).r*grassSlope;
            vec3 floorGrass=texture2D(floorEdgeMap,grassPosition.xz/5.0).rgb*${LAWN_GLSL}*lawnTint(grassPosition.xz);
            diffuseColor.rgb=mix(diffuseColor.rgb,floorGrass,edgeWeight);
          }`);
      };
      copy.customProgramCacheKey=()=>key()+'|home-rock-edge-v1';copy.needsUpdate=true;return copy;
    };
    object.material=Array.isArray(object.material)?object.material.map(adjust):adjust(object.material);
    object.userData.renderMaterial=object.material;
  });
}

const xyz=(value,defaults)=>[value?.X??defaults[0],value?.Z??defaults[1],value?.Y??defaults[2]];

// Rasterize the actual game floor, then measure outward distance from it. This
// keeps the blend anchored to the mesh even when the build outline changes.
function floorEdgeField(root){
  root.updateMatrixWorld(true);
  const meshes=[];root.traverse(o=>{if(o.isMesh && (Array.isArray(o.material)?o.material:[o.material]).some(m=>m?.name==='MI_NH_Ground_12'))meshes.push(o);});
  if(!meshes.length)return null;
  const box=new T.Box3();for(const mesh of meshes)box.union(new T.Box3().setFromObject(mesh));
  const margin=12,minX=box.min.x-margin,minZ=box.min.z-margin,width=box.max.x-box.min.x+2*margin,height=box.max.z-box.min.z+2*margin;
  const size=1024,canvas=document.createElement('canvas');canvas.width=canvas.height=size;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});ctx.fillStyle='#fff';
  const a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3();
  for(const mesh of meshes){
    const p=mesh.geometry.getAttribute('position'),idx=mesh.geometry.index,count=idx?idx.count:p.count;
    const point=(v,i)=>v.fromBufferAttribute(p,idx?idx.getX(i):i).applyMatrix4(mesh.matrixWorld);
    for(let i=0;i+2<count;i+=3){
      point(a,i);point(b,i+1);point(c,i+2);
      // Ignore the vertical sides and underside of the original mesh.
      const cross=(b.x-a.x)*(c.z-a.z)-(b.z-a.z)*(c.x-a.x);
      if(Math.abs(cross)<1e-6 || (a.y+b.y+c.y)/3<box.max.y-0.5)continue;
      ctx.beginPath();ctx.moveTo((a.x-minX)/width*size,(a.z-minZ)/height*size);
      ctx.lineTo((b.x-minX)/width*size,(b.z-minZ)/height*size);ctx.lineTo((c.x-minX)/width*size,(c.z-minZ)/height*size);ctx.closePath();ctx.fill();
    }
  }
  const pixels=ctx.getImageData(0,0,size,size).data,dist=new Float32Array(size*size),stepX=width/size,stepZ=height/size,diagonal=Math.hypot(stepX,stepZ);
  for(let i=0;i<dist.length;i++)dist[i]=pixels[i*4+3]>127?0:1e6;
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const i=y*size+x;let d=dist[i];if(x)d=Math.min(d,dist[i-1]+stepX);if(y)d=Math.min(d,dist[i-size]+stepZ);if(x&&y)d=Math.min(d,dist[i-size-1]+diagonal);if(x+1<size&&y)d=Math.min(d,dist[i-size+1]+diagonal);dist[i]=d;
  }
  for(let y=size-1;y>=0;y--)for(let x=size-1;x>=0;x--){
    const i=y*size+x;let d=dist[i];if(x+1<size)d=Math.min(d,dist[i+1]+stepX);if(y+1<size)d=Math.min(d,dist[i+size]+stepZ);if(x+1<size&&y+1<size)d=Math.min(d,dist[i+size+1]+diagonal);if(x&&y+1<size)d=Math.min(d,dist[i+size-1]+diagonal);dist[i]=d;
  }
  const data=new Uint8Array(size*size);for(let i=0;i<data.length;i++){const t=T.MathUtils.clamp(1-dist[i]/8,0,1);data[i]=Math.round(255*t*t*(3-2*t));}
  const texture=new T.DataTexture(data,size,size,T.RedFormat);texture.minFilter=texture.magFilter=T.LinearFilter;texture.needsUpdate=true;
  return {texture,bounds:new T.Vector4(minX,minZ,width,height)};
}

export function centralGround(points,sourceMaterial,anchors=[]){
  if(!Array.isArray(points)||points.length<3)return null;
  const shape=points.map(([x,z])=>new T.Vector2(x,z));
  let triangles=T.ShapeUtils.triangulateShape(shape,[]);
  if(!triangles.length)return null;
  const vertices=points.map(([x,z])=>[x,z]);
  // Subdivide the authored outline so elevation can vary smoothly across the
  // garden instead of stretching a single plane between boundary vertices.
  for(let pass=0;pass<4;pass++){
    const midpoints=new Map(),next=[];
    const midpoint=(a,b)=>{
      const key=a<b?`${a},${b}`:`${b},${a}`;
      if(midpoints.has(key))return midpoints.get(key);
      const p=vertices[a],q=vertices[b],id=vertices.length;
      vertices.push([(p[0]+q[0])/2,(p[1]+q[1])/2]);midpoints.set(key,id);return id;
    };
    for(const [a,b,c] of triangles){
      const ab=midpoint(a,b),bc=midpoint(b,c),ca=midpoint(c,a);
      next.push([a,ab,ca],[ab,b,bc],[ca,bc,c],[ab,bc,ca]);
    }
    triangles=next;
  }
  const height=(x,z)=>{
    let nearest=Infinity;
    for(let i=0;i<points.length;i++){
      const a=points[i],b=points[(i+1)%points.length],dx=b[0]-a[0],dz=b[1]-a[1];
      const t=T.MathUtils.clamp(((x-a[0])*dx+(z-a[1])*dz)/(dx*dx+dz*dz||1),0,1);
      nearest=Math.min(nearest,Math.hypot(x-a[0]-t*dx,z-a[1]-t*dz));
    }
    let sum=0,weight=0;
    for(const [ax,az,ay] of anchors){
      const d2=(x-ax)**2+(z-az)**2,w=Math.exp(-d2/(2*9*9));
      sum+=ay*w;weight+=w;
    }
    const edge=T.MathUtils.smoothstep(nearest,0,5);
    return 0.025+edge*(weight?Math.min(5,sum/weight)*Math.min(1,weight*2):0);
  };
  const positions=[],uvs=[];
  for(const [x,z] of vertices){positions.push(x,height(x,z),z);uvs.push(x/5,z/5);}
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
  geometry.setIndex(triangles.flat());geometry.computeVertexNormals();
  const material=centralMaterial(sourceMaterial);
  const ground=new T.Mesh(geometry,material);ground.name='HomeCentralGround';ground.visible=showReconstructedTerrain;ground.raycast=()=>{};
  return ground;
}

function centralMaterial(sourceMaterial){
  const material=sourceMaterial.clone();
  for(const key of ['map','normalMap','roughnessMap','metalnessMap']){
    if(material[key]){material[key]=material[key].clone();material[key].repeat.set(1,1);material[key].needsUpdate=true;}
  }
  material.side=T.DoubleSide;
  return material;
}

// UE spline meshes bend their original geometry along a cubic Hermite segment.
// CUE4Parse's exported mesh uses X as the fence's forward axis.
export function bendSplineGeometry(source,matrix,params){
  const geometry=source.clone();geometry.applyMatrix4(matrix);geometry.computeBoundingBox();
  const min=geometry.boundingBox.min.x,span=geometry.boundingBox.max.x-min;
  if(!(span>0))throw Error('围栏模型尺寸无效');
  const v=p=>new T.Vector3((p.X??0)/100,(p.Z??0)/100,(p.Y??0)/100);
  const start=v(params.StartPos),end=v(params.EndPos),a=v(params.StartTangent),b=v(params.EndTangent);
  const pos=geometry.attributes.position;
  for(let i=0;i<pos.count;i++){
    const t=T.MathUtils.clamp((pos.getX(i)-min)/span,0,1),t2=t*t,t3=t2*t;
    const centre=start.clone().multiplyScalar(2*t3-3*t2+1).addScaledVector(a,t3-2*t2+t)
      .addScaledVector(end,-2*t3+3*t2).addScaledVector(b,t3-t2);
    const tangent=start.clone().multiplyScalar(6*t2-6*t).addScaledVector(a,3*t2-4*t+1)
      .addScaledVector(end,-6*t2+6*t).addScaledVector(b,3*t2-2*t).normalize();
    const side=new T.Vector3(-tangent.z,0,tangent.x).normalize();
    centre.addScaledVector(side,pos.getZ(i));centre.y+=pos.getY(i);
    pos.setXYZ(i,centre.x,centre.y,centre.z);
  }
  pos.needsUpdate=true;geometry.computeVertexNormals();geometry.computeBoundingSphere();return geometry;
}

export async function loadHomeScene(scene,grassGround,{quality='preview',onModel=()=>{},appearance=null,visible=true}={}){
  const url=appearance===null?'/api/home-scene?materials=1':`/api/home-appearance/${appearance}?materials=1`;
  const response=await fetch(url,{cache:'no-store'});
  if(!response.ok)throw Error('公共场景资源暂不可用');
  const data=await response.json();
  if(data.schema!==1||!Array.isArray(data.components))throw Error('公共场景数据无效');
  const group=new T.Group();group.name=appearance===null?'GameHomePublicScene':`PublicAppearance${appearance}`;group.visible=visible;scene.add(group);
  async function loadShoreLayers(next){
    const layers={};
    await Promise.all(Object.entries(data.shoreLayers??{}).map(async([name,urls])=>{
      const textures=await Promise.all(urls.map(url=>gameTexture(url,true,next)));
      if(textures.some(t=>!t))throw Error('河岸贴图加载失败：'+name);
      layers[name]=textures;
    }));
    return layers;
  }
  const terrainMaterials=Promise.all([grassGround.materialForQuality(quality),loadShoreLayers(quality)]);
  const emptyMask=new T.DataTexture(new Uint8Array([0]),1,1,T.RedFormat);emptyMask.needsUpdate=true;
  const edgeBlend={mask:{value:emptyMask},map:{value:null},bounds:{value:new T.Vector4(0,0,1,1)}};
  const loader=new GLTFLoader(),modelQueue=createQueue(6),cache=new Map(),records=new Map(),targets=new Map();
  const meshesIn=root=>{const out=[];root.traverse(o=>{if(o.isMesh)out.push(o);});return out;};
  const bind=(source,target)=>{targets.get(source).push(target);target.userData.renderMaterial=target.material;};
  function applySurface(model,component,ground,layers){
    blendRockEdge(model,edgeBlend);
    if(component.package.includes('/S_NHBldg_Foundation_'))restoreHomeGrass(model,ground?.map,layers,edgeBlend);
    if(component.package.endsWith('/S_NHBldg_Foundation_15.uasset'))matchHomeFloorGrass(model);
  }
  function floorMap(materials,fallback){
    for(const material of materials.flatMap(m=>Array.isArray(m)?m:[m]))if(material?.name==='MI_NH_Ground_12'&&material.map)return material.map;
    return fallback;
  }
  const getTemplate=component=>{
    const key=JSON.stringify([component.path,component.materialKey,component.colorLayer]);
    if(!cache.has(key))cache.set(key,(async()=>{
      const model=(await modelQueue(async()=>loader.parseAsync(await modelBuffer(component.path),new URL('.',new URL(component.path,location.href)).href))).scene;
      onModel(component.path,model);
      await applyFurnitureMaterials(model,component.path,{materialSlots:data.materials?.[component.materialKey??component.path]},quality,{slots:{},instanceColorLayer:component.colorLayer});
      const [ground,layers]=await terrainMaterials;
      applySurface(model,component,ground,layers);
      const meshes=meshesIn(model);records.set(key,{component,meshes});
      for(const mesh of meshes)targets.set(mesh,[]);
      if(component.package.endsWith('/S_NHBldg_Foundation_15.uasset'))edgeBlend.map.value=floorMap(meshes.map(m=>m.material),ground.map);
      return model;
    })());
    return cache.get(key);
  };
  // Fetch independent templates concurrently; placement remains in source order.
  const templateQueue=createQueue(12);
  for(const component of [...data.components,...data.splines??[]]){
    templateQueue(()=>getTemplate(component)).catch(()=>{});
  }
  const [groundMaterial]=await terrainMaterials;
  edgeBlend.map.value??=groundMaterial.map;
  const centre=showReconstructedTerrain?centralGround(data.centralBoundary??[],groundMaterial,data.heightAnchors??[]):null;
  if(centre)group.add(centre);
  for(const component of data.components){
    try{
      const template=await getTemplate(component);
      const parent=new T.Group();parent.position.fromArray(xyz(component.location,[0,0,0]).map(v=>v/100));
      const rot=component.rotation??{};
      if(component.quaternion){const q=component.quaternion;parent.quaternion.fromArray(unrealQuaternionToScene([q.X??0,q.Y??0,q.Z??0,q.W??1]));}
      else parent.quaternion.fromArray(saveRotationToScene({x:rot.Pitch??0,y:rot.Yaw??0,z:rot.Roll??0}));
      parent.scale.fromArray(xyz(component.scale,[1,1,1]));
      group.add(parent);
      if(component.instances.length>10){
        template.updateMatrixWorld(true);
        const meshes=[];template.traverse(o=>{if(o.isMesh)meshes.push(o);});
        for(const mesh of meshes){
          const batch=new T.InstancedMesh(mesh.geometry,mesh.material,component.instances.length);
          batch.instanceMatrix.setUsage(T.DynamicDrawUsage);
          batch.raycast=()=>{};
          component.instances.forEach((instance,index)=>{
            const p=instance.Translation??{},q=instance.Rotation??{},s=instance.Scale3D??{};
            const position=new T.Vector3().fromArray(xyz(p,[0,0,0]).map(v=>v/100));
            const rotation=new T.Quaternion().fromArray(unrealQuaternionToScene([q.X??0,q.Y??0,q.Z??0,q.W??1]));
            const scale=new T.Vector3().fromArray(xyz(s,[1,1,1]));
            batch.setMatrixAt(index,new T.Matrix4().compose(position,rotation,scale).multiply(mesh.matrixWorld));
          });
          batch.instanceMatrix.needsUpdate=true;parent.add(batch);bind(mesh,batch);
        }
        continue;
      }
      for(const instance of component.instances){
        const item=template.clone(true),p=instance.Translation??{},q=instance.Rotation??{},s=instance.Scale3D??{};
        item.position.fromArray(xyz(p,[0,0,0]).map(v=>v/100));
        item.quaternion.fromArray(unrealQuaternionToScene([q.X??0,q.Y??0,q.Z??0,q.W??1]));
        item.scale.fromArray(xyz(s,[1,1,1]));
        const sourceMeshes=meshesIn(template);
        meshesIn(item).forEach((o,i)=>{o.raycast=()=>{};bind(sourceMeshes[i],o);});
        parent.add(item);
      }
    }catch(error){group.userData.errors??=[];group.userData.errors.push(component.path+': '+error.message);}
  }
  for(const component of data.splines??[]){
    try{
      const template=await getTemplate(component);template.updateMatrixWorld(true);
      const parent=new T.Group();parent.position.fromArray(xyz(component.location,[0,0,0]).map(v=>v/100));
      const rot=component.rotation??{};parent.quaternion.fromArray(saveRotationToScene({x:rot.Pitch??0,y:rot.Yaw??0,z:rot.Roll??0}));
      template.traverse(mesh=>{
        if(!mesh.isMesh)return;
        const fence=new T.Mesh(bendSplineGeometry(mesh.geometry,mesh.matrixWorld,component.spline),mesh.material);
        fence.raycast=()=>{};parent.add(fence);bind(mesh,fence);
      });
      group.add(parent);
    }catch(error){group.userData.errors??=[];group.userData.errors.push(component.path+': '+error.message);}
  }
  const edgeField=floorEdgeField(group);
  if(edgeField){edgeBlend.mask.value=edgeField.texture;edgeBlend.bounds.value.copy(edgeField.bounds);emptyMask.dispose();}
  group.userData.missingModels=data.missingModels;
  const initial={ground:groundMaterial,central:centre?.material,map:edgeBlend.map.value,entries:[...records.values()].map(record=>({sources:record.meshes,materials:record.meshes.map(m=>m.material)}))};
  const switcher=createQualitySwitcher({quality,value:initial,
    async load(next){
      const [ground,layers]=await Promise.all([grassGround.materialForQuality(next),loadShoreLayers(next)]);
      const entries=await Promise.all([...records.values()].map(async({component,meshes})=>{
        const stage=materialStage(meshes);
        await applyFurnitureMaterials(stage.root,component.path,{materialSlots:data.materials?.[component.materialKey??component.path]},next,{slots:{},instanceColorLayer:component.colorLayer});
        applySurface(stage.root,component,ground,layers);
        const materials=stage.meshes.map(m=>m.material);assertMaterialMaps(meshes,materials);
        return {sources:meshes,materials};
      }));
      return {ground,central:centre?centralMaterial(ground):null,map:floorMap(entries.flatMap(e=>e.materials),ground.map),entries};
    },
    apply(bundle,next){
      for(const {sources,materials} of bundle.entries)assertMaterialMaps(sources,materials);
      for(const {sources,materials} of bundle.entries)sources.forEach((source,i)=>{
        for(const target of targets.get(source))target.userData.renderMaterial=target.material=materials[i];
      });
      if(centre)centre.userData.renderMaterial=centre.material=bundle.central;
      edgeBlend.map.value=bundle.map;
      group.userData.textureQuality=next;
    }
  });
  group.userData.textureQuality=quality;
  group.setTextureQuality=next=>switcher.setQuality(next);
  return group;
}
