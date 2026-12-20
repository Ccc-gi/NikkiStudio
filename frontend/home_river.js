import * as T from 'three';
import {applyAerialFade} from './aerial_fade.js';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';

export const waterUniforms={
  uWaterDepthTint:{value:0},uWaterRipple:{value:1},uWaterFoam:{value:1},uWaterFlow:{value:1},uWaterReflection:{value:.55}
};
let waterSpeed=1;
export function configureWater(values){
  waterUniforms.uWaterDepthTint.value=values.waterDepthTint??0;
  waterUniforms.uWaterRipple.value=values.waterRipple;
  waterUniforms.uWaterFoam.value=values.waterFoam;
  waterUniforms.uWaterFlow.value=values.waterFlow;
  waterUniforms.uWaterReflection.value=values.waterReflection;
  waterSpeed=values.waterSpeed;
}

// Weld coincident positions for the edge count, leaving the original geometry
// and normals untouched. Internal seams can split vertices across glTF primitives.
function bakeShoreDistance(meshes){
  const vertices=[],vertexIds=new Map(),edges=new Map();
  const world=new T.Vector3();
  const meshVertices=meshes.map(({geometry,matrixWorld})=>{
    const positions=geometry.getAttribute('position');
    const ids=new Uint32Array(positions.count);
    for(let i=0;i<positions.count;i++){
      world.fromBufferAttribute(positions,i).applyMatrix4(matrixWorld);
      const key=`${Math.round(world.x*1000)},${Math.round(world.y*1000)},${Math.round(world.z*1000)}`;
      if(!vertexIds.has(key)){
        vertexIds.set(key,vertices.length);
        vertices.push([world.x,world.z]);
      }
      ids[i]=vertexIds.get(key);
    }

    const index=geometry.index;
    const count=index?index.count:ids.length;
    for(let i=0;i+2<count;i+=3){
      const a=index?index.getX(i):i;
      const b=index?index.getX(i+1):i+1;
      const c=index?index.getX(i+2):i+2;
      addTriangle(ids[a],ids[b],ids[c]);
    }
    return ids;
  });

  function addTriangle(a,b,c){
    if(a===b||b===c||c===a)return;
    addEdge(a,b);addEdge(b,c);addEdge(c,a);
  }
  function addEdge(a,b){
    const pair=`${Math.min(a,b)},${Math.max(a,b)}`;
    const edge=edges.get(pair);
    if(edge)edge.count++;
    else edges.set(pair,{a,b,count:1});
  }

  const border=[];
  const maxDistance=4;
  for(const {a,b,count} of edges.values()){
    if(count!==1)continue;
    const [x,z]=vertices[a],[endX,endZ]=vertices[b];
    const dx=endX-x,dz=endZ-z;
    border.push({
      x,z,dx,dz,inverseLengthSq:1/(dx*dx+dz*dz||1),
      minX:Math.min(x,endX)-maxDistance,maxX:Math.max(x,endX)+maxDistance,
      minZ:Math.min(z,endZ)-maxDistance,maxZ:Math.max(z,endZ)+maxDistance
    });
  }
  const distances=Float32Array.from(vertices,([x,z])=>{
    let best=maxDistance*maxDistance;
    for(const edge of border){
      if(x<edge.minX||x>edge.maxX||z<edge.minZ||z>edge.maxZ)continue;
      const relX=x-edge.x,relZ=z-edge.z;
      const t=T.MathUtils.clamp((relX*edge.dx+relZ*edge.dz)*edge.inverseLengthSq,0,1);
      const dx=relX-t*edge.dx,dz=relZ-t*edge.dz;
      best=Math.min(best,dx*dx+dz*dz);
    }
    return Math.sqrt(best);
  });
  for(let i=0;i<meshes.length;i++){
    const mesh=meshes[i];
    mesh.geometry.setAttribute('aShoreDistance',
      new T.BufferAttribute(Float32Array.from(meshVertices[i],id=>distances[id]),1));
  }
}

async function loadWaterNormal(url){
  if(!url)return null;
  const texture=await new T.TextureLoader().loadAsync(url).catch(()=>null);
  if(texture){
    texture.wrapS=texture.wrapT=T.RepeatWrapping;
    texture.colorSpace=T.NoColorSpace;
  }
  return texture;
}

function createWaterMaterial(time,source,normalMap){
  const color=new T.Color(0x365363);
  if(source?.color?.length===3){
    color.fromArray(source.color);
    // Preserve the source water hue through the daytime tone mapping.
    color.multiplyScalar(.22);
  }
  // The source uses Single Layer Water. Widen its lobe for the preview's
  // standard lighting, and keep the collision sheet clear of the riverbed.
  const material=new T.MeshStandardMaterial({
    name:'HomeRiver',color,roughness:Math.max(.29,source?.roughness??0),side:T.DoubleSide,
    polygonOffset:true,polygonOffsetFactor:-2,polygonOffsetUnits:-2
  });
  if(normalMap){
    material.riverDetailMap=normalMap;
    material.defines.HOME_RIVER_NORMAL=1;
    material.addEventListener('dispose',()=>normalMap.dispose());
  }
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,waterUniforms,{uRippleTime:time});
    if(normalMap)shader.uniforms.uRiverNormal={value:material.riverDetailMap};
    shader.vertexShader=`
      attribute float aShoreDistance;
      varying vec2 vWaterWorld;
      varying float vShoreDistance;
      `+shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
        vWaterWorld=(modelMatrix*vec4(transformed,1.0)).xz;
        vShoreDistance=aShoreDistance;`);
    shader.fragmentShader=`
      uniform float uWaterDepthTint;
      uniform float uWaterRipple;
      uniform float uWaterFoam;
      uniform float uWaterFlow;
      uniform float uWaterReflection;
      uniform float uRippleTime;
      varying vec2 vWaterWorld;
      varying float vShoreDistance;
      #ifdef HOME_RIVER_NORMAL
        uniform sampler2D uRiverNormal;
      #endif
      `+shader.fragmentShader.replace('#include <normal_fragment_maps>',`#include <normal_fragment_maps>
        float openWater=smoothstep(0.0,3.9,vShoreDistance);
        #ifdef HOME_RIVER_NORMAL
          vec2 uv=vWaterWorld*0.19+vec2(0.029,-0.017)*uRippleTime;
          vec2 rotated=mat2(0.68,0.73,-0.73,0.68)*vWaterWorld;
          vec2 first=(texture2D(uRiverNormal,uv).rg*2.0-1.0);
          vec2 second=(texture2D(uRiverNormal,rotated*0.11+vec2(-0.013,0.014)*uRippleTime).rg*2.0-1.0);
          // Retain a broad swell as the fine normal mips fade in wide shots.
          vec2 swell=texture2D(uRiverNormal,rotated*0.026+vec2(-0.004,0.003)*uRippleTime).rg*2.0-1.0;
          vec2 waves=second*0.13+swell*0.16;
          vec2 slope=first*0.12+vec2(0.68*waves.x+0.73*waves.y,-0.73*waves.x+0.68*waves.y);
          float flow=first.y*0.42+second.y*0.32+swell.y*0.4;
        #else
          float bend=sin(dot(vWaterWorld,vec2(0.22,-0.37))+uRippleTime*0.19);
          float waveA=cos(dot(vWaterWorld,vec2(0.91,0.65))+uRippleTime*0.54+bend*1.34);
          float waveB=cos(dot(vWaterWorld,vec2(-0.69,1.87))+uRippleTime*0.81-bend*1.71);
          vec2 slope=vec2(0.017,0.012)*waveA+vec2(-0.008,0.019)*waveB;
          float flow=(waveA+waveB)*0.22;
        #endif
        // Fade fine slope and flow variation at wide editor distances, where
        // the water's moving detail would otherwise read as a noisy surface.
        float rippleDetail=mix(1.0,0.6,smoothstep(20.0,50.0,length(vViewPosition)));
        vec2 waveSlope=slope*uWaterRipple*rippleDetail;
        normal=normalize(normal+mat3(viewMatrix)*vec3(waveSlope.x,0.0,waveSlope.y));

        float grazing=1.0-clamp(dot(nonPerturbedNormal,normalize(vViewPosition)),0.0,1.0);
        float fresnel=grazing*grazing*grazing;
        roughnessFactor=mix(0.36,roughnessFactor,openWater);
        // Attenuate the shallow bed colour with distance from the bank. The
        // source mesh has no underwater bathymetry, so keep the sheet opaque.
        vec3 bed=vec3(0.078,0.176,0.156)*(1.0+flow*0.24*uWaterFlow);
        // Refract the view ray through the ripples onto an estimated shallow
        // bed. No extra colour pass is needed and tall banks cannot leak in.
        vec3 throughWater=refract(-normalize(vViewPosition),normal,1.0/1.333);
        vec3 below=transpose(mat3(viewMatrix))*throughWater;
        vec2 bottom=vWaterWorld+below.xz*(.16+1.25*openWater)/max(.28,-below.y);
        float sand=sin(dot(bottom,vec2(7.3,1.9))+1.5*sin(dot(bottom,vec2(-2.9,5.5))));
        bed*=1.0+0.065*sand*(1.0-smoothstep(12.0,43.0,length(vViewPosition)))*uWaterRipple;
        vec3 channel=diffuseColor.rgb*vec3(0.70,1.01,1.04);
        // Tune only the body of the water. Preserve foam and the reflected sky.
        channel*=mix(vec3(1.0),vec3(.16,.48,.35),uWaterDepthTint);
        diffuseColor.rgb=mix(bed,channel,openWater);
        diffuseColor.rgb*=1.0+0.16*flow*uWaterFlow*rippleDetail;
        float shore=1.0-smoothstep(0.08,0.72,vShoreDistance);
        float crest=smoothstep(0.04,0.42,flow);
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(0.35,0.37,0.34),shore*crest*0.18*uWaterFoam);
      `).replace('#include <lights_fragment_maps>',`#include <lights_fragment_maps>
        // Three sets the scene environment intensity when a material has no
        // explicit envMap. Scale only this surface's specular sky contribution.
        #if defined(USE_ENVMAP) && defined(RE_IndirectSpecular)
          radiance *= uWaterReflection*(1.05+1.15*fresnel);
        #endif
      `).replace('#include <lights_fragment_end>',`#include <lights_fragment_end>
        reflectedLight.directSpecular *= 0.38;
      `).replace('#include <opaque_fragment>',`#include <opaque_fragment>
        // A negative alpha identifies river pixels only in the linear HDR
        // buffer. Carry the wave deflection into the existing output pass.
        gl_FragColor.a=-1.0+clamp(waveSlope.x+0.6*waveSlope.y,-0.24,0.24);
      `);
  };
  return applyAerialFade(material);
}

export async function loadHomeRiver(scene){
  const response=await fetch('/api/home-river',{cache:'no-store'});
  if(!response.ok)throw Error('河流资源暂不可用');
  const data=await response.json();
  if(data.schema!==1||!Array.isArray(data.position)||data.position.length!==3)throw Error('河流数据无效');
  const [gltf,normalMap]=await Promise.all([
    new GLTFLoader().loadAsync(data.mesh),loadWaterNormal(data.material?.normal)
  ]);
  const time={value:0};
  const material=createWaterMaterial(time,data.material,normalMap);
  const meshes=[];
  gltf.scene.name='GameHomeRiver';
  gltf.scene.position.fromArray(data.position);
  gltf.scene.position.y+=0.12;
  gltf.scene.updateMatrixWorld(true);
  let lastTime=performance.now();
  const advanceWater=(_renderer,_scene,_camera,_geometry,drawMaterial)=>{
    if(drawMaterial!==material)return;
    const now=performance.now();
    time.value+=(now-lastTime)*0.001*waterSpeed;
    lastTime=now;
  };
  const geometries=new Set();
  gltf.scene.traverse(object=>{
    if(!object.isMesh)return;
    if(geometries.has(object.geometry))object.geometry=object.geometry.clone();
    geometries.add(object.geometry);
    object.material=material;
    object.userData.noCastShadow=true;
    object.receiveShadow=true;
    object.raycast=()=>{};
    object.onBeforeRender=advanceWater;
    meshes.push(object);
  });
  bakeShoreDistance(meshes);
  scene.add(gltf.scene);
  return gltf.scene;
}
