import * as T from 'three';
import {grassMultisampled} from './vegetation_settings.js';
import {applyAerialFade} from './aerial_fade.js';
import {applyFoliageShading} from './foliage_material.js';
import {applyCloudShadow} from './cloud_shadow.js';

// A clump remains present at every distance. Its cheap representation uses
// three views baked from the actual game model, not a different grass texture.
export function createGrassCoverGeometry(bounds){
  const {min:a,max:b}=bounds,c=bounds.getCenter(new T.Vector3()),positions=[],uvs=[],normals=[];
  function quad(points,slot){
    const uv=[[0,0],[1,0],[1,1],[0,1]];
    for(const i of [0,1,2,0,2,3]){positions.push(...points[i]);uvs.push((slot+(.015+uv[i][0]*.97))/3,.015+uv[i][1]*.97);normals.push(0,1,0);}
  }
  quad([[a.x,c.y,b.z],[b.x,c.y,b.z],[b.x,c.y,a.z],[a.x,c.y,a.z]],0);
  quad([[a.x,a.y,c.z],[b.x,a.y,c.z],[b.x,b.y,c.z],[a.x,b.y,c.z]],1);
  quad([[c.x,a.y,b.z],[c.x,a.y,a.z],[c.x,b.y,a.z],[c.x,b.y,b.z]],2);
  const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));geometry.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));geometry.setAttribute('normal',new T.Float32BufferAttribute(normals,3));geometry.computeBoundingBox();geometry.computeBoundingSphere();return geometry;
}

export function bakeGrassCover(renderer,sources,materials){
  const bounds=new T.Box3(),part=new T.Box3(),scene=new T.Scene(),owned=[];
  for(const [i,source] of sources.entries()){
    if(!source.geometry.boundingBox)source.geometry.computeBoundingBox();bounds.union(part.copy(source.geometry.boundingBox).applyMatrix4(source.matrixWorld));
    const basic=material=>{const m=new T.MeshBasicMaterial({map:material.map,color:material.color,alphaMap:material.alphaMap,alphaTest:material.alphaTest,side:T.DoubleSide,vertexColors:material.vertexColors,toneMapped:false});owned.push(m);return m;};
    const mesh=new T.Mesh(source.geometry,Array.isArray(materials[i])?materials[i].map(basic):basic(materials[i]));mesh.matrix.copy(source.matrixWorld);mesh.matrixAutoUpdate=false;
    mesh.userData.albedo=mesh.material;
    const normal=m=>{const copy=m.clone();copy.onBeforeCompile=shader=>{shader.vertexShader='varying vec3 coverBakeNormal;\n'+shader.vertexShader.replace('#include <begin_vertex>','#include <begin_vertex>\n coverBakeNormal=normalize(mat3(modelMatrix)*normal);');shader.fragmentShader='varying vec3 coverBakeNormal;\n'+shader.fragmentShader.replace('#include <opaque_fragment>','outgoingLight=normalize(coverBakeNormal)*(gl_FrontFacing?0.5:-0.5)+0.5;\n #include <opaque_fragment>');};copy.customProgramCacheKey=()=> 'grass-cover-model-normal';owned.push(copy);return copy;};
    mesh.userData.normals=Array.isArray(mesh.material)?mesh.material.map(normal):normal(mesh.material);scene.add(mesh);
  }
  const size=bounds.getSize(new T.Vector3()),center=bounds.getCenter(new T.Vector3()),extent=Math.max(size.x,size.y,size.z,1);
  const target=new T.WebGLRenderTarget(768,256,{minFilter:T.LinearMipmapLinearFilter,magFilter:T.LinearFilter,generateMipmaps:true,depthBuffer:true});
  target.texture.name='Game grass clump views';
  const normalTarget=target.clone();normalTarget.texture.name='Game grass clump normals';
  const prior={target:renderer.getRenderTarget(),face:renderer.getActiveCubeFace(),mip:renderer.getActiveMipmapLevel(),viewport:renderer.getViewport(new T.Vector4()),scissor:renderer.getScissor(new T.Vector4()),scissorTest:renderer.getScissorTest(),color:renderer.getClearColor(new T.Color()),alpha:renderer.getClearAlpha(),autoClear:renderer.autoClear};
  try{
    renderer.autoClear=false;
    for(const [pass,output] of [['albedo',target],['normals',normalTarget]]){
    for(const mesh of scene.children)mesh.material=mesh.userData[pass];
    renderer.setRenderTarget(output);renderer.setClearColor(pass==='normals'?new T.Color(.5,.5,.5):0,0);renderer.setScissorTest(false);renderer.clear();
    for(const [slot,width,height,direction,up] of [[0,size.x,size.z,[0,1,0],[0,0,-1]],[1,size.x,size.y,[0,0,1],[0,1,0]],[2,size.z,size.y,[1,0,0],[0,1,0]]]){
      const w=Math.max(width,.001)/.97,h=Math.max(height,.001)/.97,camera=new T.OrthographicCamera(-w/2,w/2,h/2,-h/2,.01,extent*4);
      camera.position.copy(center).addScaledVector(new T.Vector3(...direction),extent*2);camera.up.set(...up);camera.lookAt(center);camera.updateMatrixWorld();
      renderer.setViewport(slot*256,0,256,256);renderer.setScissor(slot*256,0,256,256);renderer.setScissorTest(true);renderer.render(scene,camera);
    }
    }
  }catch(error){target.dispose();normalTarget.dispose();throw error;}
  finally{
    renderer.setRenderTarget(prior.target,prior.face,prior.mip);renderer.setViewport(prior.viewport);renderer.setScissor(prior.scissor);renderer.setScissorTest(prior.scissorTest);renderer.setClearColor(prior.color,prior.alpha);renderer.autoClear=prior.autoClear;for(const m of owned)m.dispose();
  }
  const material=new T.MeshStandardMaterial({map:target.texture,alphaTest:.10,alphaHash:true,side:T.DoubleSide,roughness:1,metalness:0});material.name='Home grass cover';
  applyFoliageShading(material,{heightOcclusion:false,transmission:.38,wrapBias:.55,rimStrength:.30});
  // Atlas mipmaps encode the fraction of a pixel occupied by blades.
  material.alphaToCoverage=true;
  const priorCompile=material.onBeforeCompile,priorKey=material.customProgramCacheKey;
  material.onBeforeCompile=shader=>{
    priorCompile(shader);shader.uniforms.uCoverNormals={value:normalTarget.texture};
    // Without a multisampled target the hardware ignores alpha-to-coverage.
    // In that case retain the engine's stable, object-space cutout fallback.
    shader.uniforms.uGrassMultisampled=grassMultisampled;
    shader.fragmentShader='uniform bool uGrassMultisampled;\n'+shader.fragmentShader.replace(
      '#include <alphahash_fragment>',`
      if(!uGrassMultisampled){
        #include <alphahash_fragment>
      }`);
    // At oblique angles blend out the edge-on projection of each tuft.
    // Keep side strips translucent at the base where both cards overlap.
    shader.fragmentShader=shader.fragmentShader.replace('#include <alphatest_fragment>',`
      vec3 cardAxis=vMapUv.x<0.33333?coverBasisY:(vMapUv.x<0.66667?coverBasisZ:coverBasisX);
      float projected=abs(dot(normalize(cardAxis),normalize(vViewPosition)));
      float sideWeight=0.15+0.58*smoothstep(0.14,0.82,vMapUv.y);
      diffuseColor.a*=smoothstep(0.10,0.77,projected)*(vMapUv.x<0.33333?0.93:sideWeight);
      if(diffuseColor.a<alphaTest)discard;`);
    const basis='varying vec3 coverBasisX;\nvarying vec3 coverBasisY;\nvarying vec3 coverBasisZ;\n';
    shader.vertexShader=basis+shader.vertexShader.replace('#include <begin_vertex>',`#include <begin_vertex>
      mat3 coverTransform=mat3(1.0);
      #ifdef USE_INSTANCING
        coverTransform=mat3(instanceMatrix);
        coverTransform[0]/=dot(coverTransform[0],coverTransform[0]);coverTransform[1]/=dot(coverTransform[1],coverTransform[1]);coverTransform[2]/=dot(coverTransform[2],coverTransform[2]);
      #endif
      coverBasisX=normalMatrix*coverTransform[0];coverBasisY=normalMatrix*coverTransform[1];coverBasisZ=normalMatrix*coverTransform[2];`);
    shader.fragmentShader=basis+'uniform sampler2D uCoverNormals;\n'+shader.fragmentShader.replace('#include <map_fragment>',T.ShaderChunk.map_fragment.replace('diffuseColor *= sampledDiffuseColor;','sampledDiffuseColor.rgb /= max(sampledDiffuseColor.a, 0.001);\n diffuseColor *= sampledDiffuseColor;')).replace('#include <normal_fragment_maps>',`vec3 coverNormal=texture2D(uCoverNormals,vMapUv).xyz*2.0-1.0;
      if(dot(coverNormal,coverNormal)<0.0001)coverNormal=vec3(0.0,1.0,0.0);
      vec3 bladeNormal=normalize(coverBasisX*coverNormal.x+coverBasisY*coverNormal.y+coverBasisZ*coverNormal.z);
      vec3 tuftUp=normalize(coverBasisY);
      if(dot(bladeNormal,tuftUp)<0.0)bladeNormal=-bladeNormal;
      normal=normalize(mix(bladeNormal,tuftUp,0.25));`);
  };
  material.customProgramCacheKey=()=>priorKey()+'|clump-atlas-normal-v2';
  applyAerialFade(material);
  applyCloudShadow(material);
  const geometry=createGrassCoverGeometry(bounds),source=new T.Mesh(geometry,material);source.updateMatrixWorld();
  return {source,material,dispose(){target.dispose();normalTarget.dispose();geometry.dispose();material.dispose();}};
}
