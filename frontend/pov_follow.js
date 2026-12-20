import * as T from 'three';
import {GLTFLoader} from 'three/addons/loaders/GLTFLoader.js';
import {POV_EYE_HEIGHT,MOMO_WALK_SPEED} from './first_person.js';

export const MOMO_FOLLOW_DISTANCE=3.15;

export async function loadMomo(){
  const response=await fetch('/api/pov-momo');
  if(!response.ok){
    const error=await response.json().catch(()=>({}));
    throw new Error(error.error||'大喵资源加载失败');
  }
  const asset=await new GLTFLoader().parseAsync(await response.arrayBuffer(),'');
  asset.scene.traverse(mesh=>{
    if(!mesh.isMesh)return;
    mesh.receiveShadow=true;
    // Keep the face and badge legible under the workspace's bright morning sun.
    const name=mesh.material.name;
    mesh.material.color.setScalar(name.includes('eye') ? .78 : name.includes('fur') ? .57 : .76);
    if(name==='MI_damiao_eye_01' && mesh.material.emissiveMap){
      // Frame the game mask within the exposed iris, below the upper eyelid.
      const glint=mesh.material.emissiveMap;
      glint.repeat.set(.63,.63);
      glint.offset.set(-.025,.205);
      mesh.material.emissiveIntensity=1.1;
    }
    if(name==='hammer-patch'){
      mesh.material.polygonOffset=true;
      mesh.material.polygonOffsetFactor=-1;
      mesh.material.polygonOffsetUnits=-1;
      mesh.renderOrder=1;
    }
  });
  return asset;
}

export function disposeMomo(asset){
  const materials=new Set(),textures=new Set(),skeletons=new Set();
  asset.scene.traverse(mesh=>{
    if(!mesh.isMesh)return;
    mesh.geometry.dispose();
    if(mesh.skeleton)skeletons.add(mesh.skeleton);
    for(const material of [].concat(mesh.material))materials.add(material);
  });
  for(const material of materials){
    for(const texture of [material.map,material.normalMap,material.emissiveMap]){
      if(texture)textures.add(texture);
    }
    material.dispose();
  }
  for(const texture of textures){texture.dispose();texture.source?.data?.close?.();}
  for(const skeleton of skeletons)skeleton.dispose();
}

// Preserve the walker's eye pose between frames. Only the render camera is pulled back.
export function createMomoFollow(asset,scene,camera,controls){
  const actor=asset.scene,mixer=new T.AnimationMixer(actor);
  const action=name=>mixer.clipAction(T.AnimationClip.findByName(asset.animations,name)).play();
  const idle=action('idle'),walk=action('walk');
  walk.setEffectiveWeight(0);
  const eye=new T.Vector3(),rotation=new T.Quaternion(),target=new T.Vector3();
  const pivot=new T.Vector3(),back=new T.Vector3(),angles=new T.Euler(0,0,0,'YXZ');
  const lastPivot=new T.Vector3(),lastBack=new T.Vector3();
  let projected=false,started=false,distance=MOMO_FOLLOW_DISTANCE,framing=distance;
  let limit=distance,checkedDistance=0,lastVersion,weight=0;
  scene.add(actor);actor.visible=false;
  function restore(){
    if(!projected)return;
    camera.position.copy(eye);camera.quaternion.copy(rotation);controls.target.copy(target);
    camera.updateMatrixWorld();projected=false;
  }
  return {restore,hide(){
    restore();actor.visible=false;started=false;
  },dispose(){
    restore();actor.removeFromParent();mixer.stopAllAction();mixer.uncacheRoot(actor);disposeMomo(asset);
  },update(dt,surface,version,grounded,followDistance){
    eye.copy(camera.position);rotation.copy(camera.quaternion);target.copy(controls.target);projected=true;
    angles.setFromQuaternion(rotation,'YXZ');
    const dx=eye.x-actor.position.x,dz=eye.z-actor.position.z;
    const speed=started&&dt>0?Math.hypot(dx,dz)/Math.min(dt,.05):0;
    const smoothing=1-Math.exp(-12*Math.min(dt,.2));
    if(!started)actor.rotation.y=angles.y+Math.PI;
    else if(speed>.01){
      const delta=Math.atan2(dx,dz)-actor.rotation.y;
      actor.rotation.y+=Math.atan2(Math.sin(delta),Math.cos(delta))*smoothing;
    }
    actor.position.copy(eye);actor.position.y-=POV_EYE_HEIGHT;
    weight+=((grounded&&speed>.015?1:0)-weight)*smoothing;
    idle.setEffectiveWeight(1-weight);walk.setEffectiveWeight(weight);
    walk.setEffectiveTimeScale(T.MathUtils.clamp(speed/MOMO_WALK_SPEED,.75,2));
    mixer.update(Math.min(dt,.1));
    framing=started?T.MathUtils.lerp(framing,followDistance,smoothing):followDistance;
    if(Math.abs(framing-followDistance)<.001)framing=followDistance;
    pivot.copy(actor.position);pivot.y+=.9+.45*(1-T.MathUtils.smoothstep(framing,.8,MOMO_FOLLOW_DISTANCE));
    const pitch=T.MathUtils.clamp(.18-angles.x,-.22,1.13);
    back.set(Math.sin(angles.y)*Math.cos(pitch),Math.sin(pitch),Math.cos(angles.y)*Math.cos(pitch));
    const probe=Math.max(framing,followDistance);
    if(!started||probe>checkedDistance||!pivot.equals(lastPivot)||!back.equals(lastBack)||version!==lastVersion){
      limit=surface.cameraDistance(pivot,back,probe);
      lastPivot.copy(pivot);lastBack.copy(back);lastVersion=version;checkedDistance=probe;
    }
    const safeDistance=Math.min(framing,limit);
    distance=started&&distance<safeDistance?T.MathUtils.lerp(distance,safeDistance,smoothing):safeDistance;
    if(safeDistance-distance<.001)distance=safeDistance;
    camera.position.copy(pivot).addScaledVector(back,distance);camera.lookAt(pivot);
    camera.updateMatrixWorld();controls.target.copy(pivot);
    actor.visible=true;started=true;
  }};
}
