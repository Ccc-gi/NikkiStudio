import {Group,MeshDepthMaterial,FrontSide,BackSide,DoubleSide} from 'three';

const shadowSides=[BackSide,FrontSide,DoubleSide];

// The directional shadow pass renders against a null scene. Keep its light
// layout, but omit the environment and fog when preparing depth programs.
function compileShadowVariants(renderer,scene,camera,temporary){
  const casters=new Group();
  casters.traverseVisible=visit=>scene.traverseVisible(o=>{if(o.isLight)visit(o);});
  casters.traverse=visit=>{
    const variants=new Set();
    scene.traverseVisible(o=>{
      if(!o.castShadow||!o.isMesh||!o.layers.test(camera.layers)||o.customDepthMaterial||
        o.morphTargetInfluences||o.isBatchedMesh)return;
      for(const m of Array.isArray(o.material)?o.material:[o.material]){
        if(!m?.visible||m.displacementMap||m.clippingPlanes?.length)continue;
        const side=m.shadowSide??shadowSides[m.side],alphaTest=m.alphaToCoverage ? .5 : m.alphaTest;
        const key=[side,m.map?.channel,m.alphaMap?.channel,alphaTest>0,!!o.isSkinnedMesh,!!o.isInstancedMesh,!!o.instanceColor].join('|');
        if(variants.has(key))continue;
        variants.add(key);
        const material=new MeshDepthMaterial({side,map:m.map??null,alphaMap:m.alphaMap??null,alphaTest});
        temporary.add(material);
        // Only the compiler sees the substitute material. Keep live meshes intact.
        visit(Object.assign(Object.create(o),{material}));
      }
    });
  };
  return renderer.compileAsync(casters,camera);
}

// WebGLRenderer.compileAsync traverses hidden meshes too. Batched furniture
// retains hidden source meshes for editing; compiling them doubles shader
// variants even though the renderer will draw only their instance batches.
export function compileVisible(renderer,scene,camera,target=renderer.getRenderTarget(),temporary=null){
  const visible=new Group();
  visible.traverse=visit=>{
    const seen=new Map();
    scene.traverseVisible(object=>{
      if(!object.layers.test(camera.layers))return;
      if(object.isMesh&&!object.isBatchedMesh){
        // The same source geometry can require separate regular, skinned
        // and instanced programs. Repeated copies within one layout share it.
        const key=object.geometry.id*16+(object.isSkinnedMesh?1:0)+(object.isInstancedMesh?2:0)+
          (object.instanceColor?4:0)+(object.morphTexture?8:0);
        let materials=seen.get(key);
        if(!materials)seen.set(key,materials=new Set());
        const current=object.material;
        if(Array.isArray(current)){
          if(current.every(m=>materials.has(m)))return;
          for(const material of current)materials.add(material);
        }else{
          if(materials.has(current))return;
          materials.add(current);
        }
      }
      visit(object);
    });
  };
  // The composer renders scene materials into a linear HDR target. Compiling
  // against the screen instead builds sRGB/tone-mapped variants which are never
  // drawn, and leaves the actual programs to compile synchronously at first use.
  const previous=renderer.getRenderTarget();
  const face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel();
  try{
    renderer.setRenderTarget(target);
    const known=new Set(renderer.info?.programs);
    const main=renderer.compileAsync(visible,camera,scene);
    const shadows=temporary&&renderer.shadowMap?.enabled&&compileShadowVariants(renderer,scene,camera,temporary);
    return Promise.all([main,shadows]).then(([result])=>{
      // Three lazily reflects uniforms and attributes together on first use.
      // Do this for ready new programs before mixing draws and texture uploads
      // with synchronous WebGL queries. Keep shader diagnostics enabled.
      for(const program of renderer.info?.programs??[]){
        if(!known.has(program)&&program.isReady?.())program.getUniforms?.();
      }
      return result;
    });
  }finally{
    // compileAsync submits synchronously, then polls. Restore before yielding so
    // the live animation loop cannot accidentally draw into the warmup target.
    renderer.setRenderTarget(previous,face,mip);
  }
}
