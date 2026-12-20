// Skip GTAO for views with no nearby solid surface. The editor can stop at
// the first solid. Diagnostic callers may also request the exclusions list.
export function hasAOContent(scene,camera,maxDistance=160,excluded=null){
  const limit=maxDistance*maxDistance,{x:cx,y:cy,z:cz}=camera.position;
  let content=false;
  const stack=[scene];
  if(excluded)excluded.length=0;
  while(stack.length){
    const object=stack.pop();
    if(!object.visible)continue;
    if(object.isPoints||object.isLine||object.isLine2){
      excluded?.push(object);
      continue;
    }
    if(object.isSprite)content=true;
    if(object.isMesh&&(!object.isInstancedMesh||object.count>0)){
      const material=object.material;
      const cutout=Array.isArray(material)?material.some(m=>m?.alphaTest>0):material?.alphaTest>0;
      if(object.userData.isHomeGrass||cutout){
        excluded?.push(object);
        continue;
      }
      const geometry=object.geometry;
      if(!geometry.boundingSphere)geometry.computeBoundingSphere();
      const sphere=geometry.boundingSphere;
      if(sphere){
        const e=object.matrixWorld.elements,dx=e[12]-cx,dy=e[13]-cy,dz=e[14]-cz;
        if(dx*dx+dy*dy+dz*dz-sphere.radius*sphere.radius>limit){
          excluded?.push(object);
          continue;
        }
        // The sky neither tests nor writes depth, so it cannot establish AO.
        if(!content)content=Array.isArray(material)
          ?material.some(m=>m?.depthTest!==false||m?.depthWrite!==false)
          :material?.depthTest!==false||material?.depthWrite!==false;
      }
    }
    if(content&&!excluded)return true;
    for(const child of object.children)stack.push(child);
  }
  return content;
}
