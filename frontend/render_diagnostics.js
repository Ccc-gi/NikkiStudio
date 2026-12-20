import * as T from 'three';

// Explicit debug URLs only; never change saved preferences or scene documents.
export function createDiagnosticClay(source){
  const material=new T.MeshStandardMaterial({
    color:0x999999,roughness:.9,side:source.side,
    map:source.alphaTest>0?source.map:null,alphaTest:source.alphaTest,
    polygonOffset:source.polygonOffset,polygonOffsetFactor:source.polygonOffsetFactor,
    polygonOffsetUnits:source.polygonOffsetUnits
  });
  // Preserve the texture's alpha so foliage remains leaves, not solid cards.
  material.onBeforeCompile=shader=>{
    shader.fragmentShader=shader.fragmentShader.replace('#include <color_fragment>',
      '#include <color_fragment>\n diffuseColor.rgb=diffuse;');
  };
  material.customProgramCacheKey=()=> 'diagnostic-clay-cutout';
  material.userData.diagnosticClay=true;
  return material;
}

export function installRenderDiagnostics({scene,rig,camera,controls,parameters}){
  const mode=parameters.has('debug')?parameters.get('renderCheck'):null;
  const view=parameters.has('debug')?parameters.get('renderView'):null;
  const materials=new WeakMap();
  const clay=source=>{
    if(source.userData.diagnosticClay)return source;
    if(!materials.has(source))materials.set(source,createDiagnosticClay(source));
    return materials.get(source);
  };
  return {
    beforeDraw(){
      if(view==='garden'||view==='detail'){
        controls.target.set(25,4,65);
        if(view==='detail')camera.position.set(65,6,105);else camera.position.set(85,7,130);
        controls.update();
      }
      if(mode==='clear-sky'){
        // Keep the reflected environment unchanged; isolate the visible backdrop.
        rig.sky.setDiagnosticClear(true);
      }else if(mode==='no-grass'){
        scene.getObjectByName('GameHomeGrass')?.traverse(o=>{o.visible=false;});
      }else if(mode==='clay'){
        scene.traverse(o=>{
          if(!o.isMesh||o===rig.sky.mesh||o.userData.noCastShadow)return;
          o.material=Array.isArray(o.material)?o.material.map(clay):clay(o.material);
        });
      }
    }
  };
}
