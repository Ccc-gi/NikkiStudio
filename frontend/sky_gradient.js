// Distant morning sky. Volumetric clouds are baked only when their parameters
// change; normal frames draw one cubemap lookup, including camera navigation.
import * as T from 'three';
import {createCloudNoise,CLOUD_SKY_FRAGMENT} from './cloud_sky.js';

const VERTEX_SHADER=`
varying vec3 vDirection;
void main(){vDirection=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`;
const DISPLAY_FRAGMENT=`
uniform samplerCube uSkyRadiance;
uniform bool uDiagnosticClear;
uniform vec3 uZenith;
uniform vec3 uHorizon;
varying vec3 vDirection;
void main(){
  gl_FragColor=textureCube(uSkyRadiance,normalize(vDirection));
  if(uDiagnosticClear)gl_FragColor=vec4(mix(uHorizon,uZenith,pow(max(normalize(vDirection).y,0.0),.45)),1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createGradientSky({renderer,scene}){
  const noise=createCloudNoise();
  const uniforms={
    uCloudNoise:{value:noise},
    uZenith:{value:new T.Color(0x3479bf)},uHorizon:{value:new T.Color(0x75a4d2)},
    uGround:{value:new T.Color(0xf5f7fa)},uSunColor:{value:new T.Color(0xfff3e3)},
    uSunDirection:{value:new T.Vector3(0,1,0)},uSunGlow:{value:.85},
    uCloudHeight:{value:-70},uCloudOpacity:{value:1},uCloudScale:{value:.0024},uCloudCoverage:{value:.50},
    uSkyCloudScale:{value:.0016},uSkyCloudCoverage:{value:.62},uSkyCloudOpacity:{value:.85},
    // Kept for the editor's existing diagnostic interface. Distant mountain
    // silhouettes are supplied by the scene, rather than painted on the sky.
    uRidgeStrength:{value:0},uCameraPosition:{value:new T.Vector3()},uCloudTime:{value:0}
  };
  const geometry=new T.SphereGeometry(1,32,16);
  const bakeMaterial=new T.ShaderMaterial({name:'MorningCloudBake',uniforms,vertexShader:VERTEX_SHADER,fragmentShader:CLOUD_SKY_FRAGMENT,side:T.BackSide,depthTest:false,depthWrite:false,fog:false,toneMapped:false});
  const bakeScene=new T.Scene(),bakeMesh=new T.Mesh(geometry,bakeMaterial);bakeMesh.frustumCulled=false;bakeScene.add(bakeMesh);
  const cube=new T.WebGLCubeRenderTarget(1024,{type:T.HalfFloatType,generateMipmaps:true,minFilter:T.LinearMipmapLinearFilter,depthBuffer:false});
  cube.texture.name='MorningSkyRadiance';
  const cubeCamera=new T.CubeCamera(.1,10,cube);
  const material=new T.ShaderMaterial({name:'GradientSky',uniforms:{uSkyRadiance:{value:cube.texture},uDiagnosticClear:{value:false},uZenith:uniforms.uZenith,uHorizon:uniforms.uHorizon},vertexShader:VERTEX_SHADER,fragmentShader:DISPLAY_FRAGMENT,side:T.BackSide,depthTest:false,depthWrite:false,fog:false});
  const mesh=new T.Mesh(geometry,material);mesh.name='GradientSky';mesh.frustumCulled=false;mesh.renderOrder=-1000;mesh.userData.noCastShadow=true;scene.add(mesh);
  // Reflections keep the previous 256px PMREM resolution. A detailed visible
  // sky does not require a 1024px lighting atlas on every garden material.
  const environmentScene=new T.Scene();
  const environmentMaterial=new T.ShaderMaterial({uniforms:{...material.uniforms,uDiagnosticClear:{value:false}},vertexShader:VERTEX_SHADER,fragmentShader:DISPLAY_FRAGMENT,side:T.BackSide,depthTest:false,depthWrite:false,fog:false,toneMapped:false});
  const environmentMesh=new T.Mesh(geometry,environmentMaterial);environmentMesh.frustumCulled=false;environmentScene.add(environmentMesh);
  const pmrem=new T.PMREMGenerator(renderer);let environment=null,dirty=true,lastSignature='';
  const metrics={bakes:0,bakeCpuMs:0,cubeSize:1024};
  function refresh(){
    // Save renderer state: a sky bake must not render scene shadows or run the
    // screen's tone mapping before PMREM gets its linear HDR radiance.
    const shadow=renderer.shadowMap.autoUpdate,needs=renderer.shadowMap.needsUpdate;
    const tone=renderer.toneMapping,auto=renderer.autoClear;
    const start=performance.now();
    try{
      renderer.shadowMap.autoUpdate=false;renderer.shadowMap.needsUpdate=false;
      renderer.toneMapping=T.NoToneMapping;renderer.autoClear=true;
      cubeCamera.update(renderer,bakeScene);
      const next=pmrem.fromScene(environmentScene,.02,.1,10,{size:256});
      const old=environment;environment=next;scene.environment=next.texture;old?.dispose();
      dirty=false;metrics.bakes++;metrics.bakeCpuMs=performance.now()-start;
    }finally{renderer.shadowMap.autoUpdate=shadow;renderer.shadowMap.needsUpdate=needs;renderer.toneMapping=tone;renderer.autoClear=auto;}
  }
  return {
    mesh,material,uniforms,metrics,
    get environment(){return environment;},
    setDiagnosticClear(value){material.uniforms.uDiagnosticClear.value=Boolean(value);},
    apply(sky){
      for(const [key,value] of Object.entries({uZenith:sky.zenith,uHorizon:sky.horizon,uGround:sky.cloud??sky.horizon,uSunColor:sky.glow??0xfff3e3})){
        if(uniforms[key].value.getHex()!==value){uniforms[key].value.setHex(value);dirty=true;}
      }
      for(const [key,value] of Object.entries({uSunGlow:sky.glowStrength??.85,uCloudHeight:sky.cloudHeight??sky.height??-70,uCloudOpacity:sky.cloudOpacity??sky.opacity??1,uCloudScale:sky.cloudScale??sky.scale??.0024,uCloudCoverage:sky.cloudCoverage??sky.coverage??.50,uSkyCloudOpacity:sky.skyCloudOpacity??.85,uSkyCloudScale:sky.skyCloudScale??.0016,uSkyCloudCoverage:sky.skyCloudCoverage??.62})){
        if(uniforms[key].value!==value){uniforms[key].value=value;dirty=true;}
      }
    },
    setSunDirection(direction){if(!uniforms.uSunDirection.value.equals(direction)){uniforms.uSunDirection.value.copy(direction);dirty=true;}},
    setClouds(height,opacity=1){if(uniforms.uCloudHeight.value!==height||uniforms.uCloudOpacity.value!==opacity){uniforms.uCloudHeight.value=height;uniforms.uCloudOpacity.value=opacity;dirty=true;}},
    sync(camera){
      mesh.position.copy(camera.position);uniforms.uCameraPosition.value.copy(camera.position);
      // Diagnostics can write uniforms directly. Camera position and time do
      // not enter the signature: navigation must never trigger another bake.
      const signature=[uniforms.uCloudOpacity.value,uniforms.uSkyCloudOpacity.value].join(',');
      if(signature!==lastSignature){lastSignature=signature;dirty=true;}
      if(dirty)refresh();
    },
    dispose(){scene.remove(mesh);if(scene.environment===environment?.texture)scene.environment=null;geometry.dispose();material.dispose();environmentMaterial.dispose();bakeMaterial.dispose();noise.dispose();cube.dispose();pmrem.dispose();environment?.dispose();}
  };
}
