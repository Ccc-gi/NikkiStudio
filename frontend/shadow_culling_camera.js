import * as T from 'three';

// A cached shadow texture must keep the sampling matrix from the same bake.
// Preparing next frame's caster coverage must never call shadow.updateMatrices:
// that also publishes a new sampling matrix, even when the texture is not redrawn.
export function createShadowCullingCamera(){
  const camera=new T.OrthographicCamera(),target=new T.Vector3();
  return (light,enabled=true)=>{
    if(!enabled||!light?.castShadow||!light.shadow)return null;
    light.updateWorldMatrix(true,false);light.target.updateWorldMatrix(true,false);
    camera.copy(light.shadow.camera,false);
    camera.position.setFromMatrixPosition(light.matrixWorld);
    target.setFromMatrixPosition(light.target.matrixWorld);
    camera.lookAt(target);camera.updateMatrixWorld();
    return camera;
  };
}

// The editor's sun casts onto static geometry. Orbiting the same focus can
// change the colour pass without changing any input to the depth map.
export function createShadowCache(scene,light,camera){
  const position=new T.Vector3(),target=new T.Vector3(),projection=new T.Matrix4();
  // Imported static props can still be skinned meshes. Track bone transforms
  // and morph weights, not just the presence of a skeleton.
  const animated=new Map();
  function rememberPose(mesh,pose){
    pose.world.copy(mesh.matrixWorld);
    pose.weights=mesh.morphTargetInfluences?.slice();
    pose.skeleton=mesh.skeleton;
    const bones=mesh.skeleton?.bones??[];
    pose.bones.length=bones.length;
    for(let i=0;i<bones.length;i++){
      const state=pose.bones[i]??={world:new T.Matrix4(),local:new T.Matrix4()};
      state.world.copy(bones[i].matrixWorld);
      state.local.copy(bones[i].matrix);
    }
  }
  const local=new T.Matrix4();
  function poseChanged(mesh,pose){
    if(mesh.customDepthMaterial||mesh.userData.dynamicShadow||mesh.skeleton!==pose.skeleton||
       !pose.world.equals(mesh.matrixWorld))return true;
    const weights=mesh.morphTargetInfluences;
    if(weights?.length!==pose.weights?.length||weights?.some((v,i)=>v!==pose.weights[i]))return true;
    const bones=mesh.skeleton?.bones;
    if((bones?.length??0)!==pose.bones.length)return true;
    for(let i=0;i<pose.bones.length;i++){
      const bone=bones[i],state=pose.bones[i];
      // An animation mixer may already have changed the local pose before
      // the renderer has updated matrixWorld for this frame.
      const matrix=bone.matrixAutoUpdate?local.compose(bone.position,bone.quaternion,bone.scale):bone.matrix;
      if(!state.local.equals(matrix)||!state.world.equals(bone.matrixWorld))return true;
    }
    return false;
  }
  let map=null,layers;
  function invalidate(){map=null;}
  function track(mesh){
    if(mesh.castShadow&&(mesh.isSkinnedMesh||mesh.morphTargetInfluences||mesh.customDepthMaterial||mesh.userData.dynamicShadow)){
      if(!animated.has(mesh))animated.set(mesh,{world:new T.Matrix4(),bones:[]});
    }else animated.delete(mesh);
  }
  function changed(){
    if(!map||map!==light.shadow.map||layers!==camera.layers.mask||
       !position.equals(light.position)||!target.equals(light.target.position)||
       !projection.equals(light.shadow.camera.projectionMatrix))return true;
    let dynamic=false;
    for(const [mesh,pose] of animated){
      let root=mesh;
      while(root.parent)root=root.parent;
      if(root!==scene)animated.delete(mesh);
      else if(mesh.castShadow&&poseChanged(mesh,pose))dynamic=true;
    }
    return dynamic;
  }
  function record(){
    map=light.shadow.map;layers=camera.layers.mask;
    for(const [mesh,pose] of animated){
      let root=mesh;
      while(root.parent)root=root.parent;
      if(root===scene)rememberPose(mesh,pose);else animated.delete(mesh);
    }
    position.copy(light.position);target.copy(light.target.position);
    projection.copy(light.shadow.camera.projectionMatrix);
  }
  return {track,changed,record,invalidate};
}
