import * as T from 'three';

export function cameraPose(camera,controls){
  return {position:camera.position.clone(),quaternion:camera.quaternion.clone(),target:controls.target.clone(),near:camera.near};
}
export function applyCameraPose(camera,controls,pose){
  camera.position.copy(pose.position);camera.quaternion.copy(pose.quaternion);controls.target.copy(pose.target);
  camera.near=pose.near;camera.updateProjectionMatrix();camera.updateMatrixWorld();
}

// Pull back along the opening view, then approach from above and behind the
// destination. Keep the lens unchanged and avoid adding camera roll.
export function createPovTransition(from,to,duration=1.5){
  const distance=from.position.distanceTo(to.position),forward=new T.Vector3(0,0,-1);
  const pull=T.MathUtils.clamp(distance*.12,.8,10),arc=T.MathUtils.clamp(distance*.16,.5,12);
  const c1=from.position.clone().addScaledVector(forward.clone().applyQuaternion(from.quaternion),-pull);
  const c2=to.position.clone().addScaledVector(forward.clone().applyQuaternion(to.quaternion),-Math.min(arc,8));
  c1.y+=arc*.3;c2.y+=arc;
  const curve=new T.CubicBezierCurve3(from.position,c1,c2,to.position);
  let elapsed=0;
  return {get remaining(){return Math.max(0,duration-elapsed);},update(dt,camera,controls){
    elapsed+=Math.max(0,dt);
    const t=duration>0?Math.min(1,elapsed/duration):1;
    const ease=t*t*t*(t*(t*6-15)+10);
    curve.getPoint(ease,camera.position);camera.quaternion.slerpQuaternions(from.quaternion,to.quaternion,ease);
    controls.target.lerpVectors(from.target,to.target,ease);
    camera.near=T.MathUtils.lerp(from.near,to.near,ease);camera.updateProjectionMatrix();camera.updateMatrixWorld();
    if(t===1)applyCameraPose(camera,controls,to);
    return t===1;
  }};
}
