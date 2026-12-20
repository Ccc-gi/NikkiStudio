import * as T from 'three';

const FADE_START_PIXELS=2.5;
const FADE_END_PIXELS=1.2;

// Keep the previous density curve and settings at a reference projection.
// A typical metre-wide clump at 26 m is about 46 px in that projection.
const REFERENCE_PIXELS_PER_METRE=1200;

export function grassModelBounds(sources){
  const bounds=new T.Box3(),part=new T.Box3();
  for(const source of sources){
    if(!source.geometry.boundingBox)source.geometry.computeBoundingBox();
    bounds.union(part.copy(source.geometry.boundingBox).applyMatrix4(source.matrixWorld));
  }
  return bounds;
}

export function grassModelHeight(bounds){
  return Math.max(bounds.max.y,0.001);
}

export function createGrassProjection(){
  return {view:new T.Matrix4(),xScale:0,yScale:0,maxScale:0,worldScale:1,perspective:true,minDepth:0};
}

export function updateGrassProjection(projection,camera,world,viewport){
  projection.view.multiplyMatrices(camera.matrixWorldInverse,world);
  projection.xScale=Math.abs(camera.projectionMatrix.elements[0])*viewport.x*.5;
  projection.yScale=Math.abs(camera.projectionMatrix.elements[5])*viewport.y*.5;
  projection.maxScale=Math.max(projection.xScale,projection.yScale);
  projection.worldScale=world.getMaxScaleOnAxis();
  projection.perspective=!camera.isOrthographicCamera;
}

export function setGrassDepthRange(projection,bounds){
  const m=projection.view.elements;
  const x=-m[2],y=-m[6],z=-m[10];
  projection.minDepth=-m[14]+Math.min(x*bounds.min.x,x*bounds.max.x)+Math.min(y*bounds.min.y,y*bounds.max.y)+Math.min(z*bounds.min.z,z*bounds.max.z);
}

export function fullyDistantGrass(projection,maxTuftHeight){
  const depth=projection.perspective?Math.max(.0001,projection.minDepth):1;
  return maxTuftHeight*projection.worldScale*projection.maxScale/depth<=FADE_END_PIXELS*.999;
}

export function nearestGrassDetailDistance(projection,maxDiameter){
  const depth=projection.perspective?Math.max(.0001,projection.minDepth):1;
  return REFERENCE_PIXELS_PER_METRE*depth/Math.max(maxDiameter*projection.worldScale*projection.maxScale,.0001);
}

function grassSpanSquared(x,y,z,size,m,i){
  const a=(x*m[i]+y*m[i+1]+z*m[i+2])*size.x;
  const b=(x*m[i+4]+y*m[i+5]+z*m[i+6])*size.y;
  const c=(x*m[i+8]+y*m[i+9]+z*m[i+10])*size.z;
  return a*a+b*b+c*c;
}

export function grassDetailDistance(projection,modelSize,transforms,i){
  const m=projection.view.elements;
  // Project the transformed ellipsoid enclosing the clump's main spans onto
  // the two screen axes. Both FOV/viewport axes and each tuft's scale/orientation
  // contribute, with perspective scale evaluated at its root.
  const horizontal=grassSpanSquared(m[0],m[4],m[8],modelSize,transforms,i);
  const vertical=grassSpanSquared(m[1],m[5],m[9],modelSize,transforms,i);
  const pixels=Math.max(Math.sqrt(horizontal)*projection.xScale,Math.sqrt(vertical)*projection.yScale);
  const depth=projection.perspective?Math.max(.0001,-(m[2]*transforms[i+12]+m[6]*transforms[i+13]+m[10]*transforms[i+14]+m[14])):1;
  return REFERENCE_PIXELS_PER_METRE*depth/Math.max(pixels,.0001);
}

export function applyGrassDistanceFade(material,uniforms,sourceMatrix,modelHeight){
  // The source primitive can have its own transform. Put the common base and
  // height axis into its local space so the real mesh and proxy fade together.
  const inverse=sourceMatrix.clone().invert(),prior=material.onBeforeCompile,key=material.customProgramCacheKey.bind(material);
  const origin={value:new T.Vector4(0,0,0,1).applyMatrix4(inverse)};
  const axis={value:new T.Vector4(0,modelHeight,0,0).applyMatrix4(inverse)};
  material.onBeforeCompile=(shader,...rest)=>{
    prior.call(material,shader,...rest);
    Object.assign(shader.uniforms,uniforms,{uGrassSourceOrigin:origin,uGrassSourceHeight:axis});
    shader.vertexShader=`uniform vec2 uGrassViewport;
      uniform float uGrassFadeEnabled;
      uniform vec4 uGrassSourceOrigin;
      uniform vec4 uGrassSourceHeight;
      varying float vGrassDistanceScale;
      `+shader.vertexShader.replace('#include <project_vertex>',`
      vGrassDistanceScale=1.0;
      if(uGrassFadeEnabled>0.0){
        vec4 grassOrigin=uGrassSourceOrigin;
        vec4 grassHeight=uGrassSourceHeight;
        #ifdef USE_INSTANCING
          grassOrigin=instanceMatrix*grassOrigin;
          grassHeight=instanceMatrix*grassHeight;
        #endif
        grassOrigin=modelViewMatrix*grassOrigin;
        grassHeight=modelViewMatrix*grassHeight;
        vec2 screenScale=abs(vec2(projectionMatrix[0][0],projectionMatrix[1][1]))*uGrassViewport*0.5;
        // Keep the blade height relevant for coverage in overhead views where
        // the vertical axis foreshortens but the canopy still fills the screen.
        float heightPixels=max(length(grassHeight.xy*screenScale),length(grassHeight.xyz)*min(screenScale.x,screenScale.y)*0.95);
        if(projectionMatrix[2][3]!=0.0)heightPixels/=max(0.0001,-grassOrigin.z);
        vGrassDistanceScale=smoothstep(${FADE_END_PIXELS},${FADE_START_PIXELS},heightPixels);
        // Shrink around the shared root without stochastic pixel rejection.
        transformed=uGrassSourceOrigin.xyz+(transformed-uGrassSourceOrigin.xyz)*vGrassDistanceScale;
      }
      #include <project_vertex>`);
    shader.fragmentShader='varying float vGrassDistanceScale;\n'+shader.fragmentShader.replace('#include <clipping_planes_fragment>',`#include <clipping_planes_fragment>
      if(vGrassDistanceScale<=0.0)discard;`);
  };
  material.customProgramCacheKey=()=>key()+'|grass-projected-size-v1';
  material.needsUpdate=true;
}
