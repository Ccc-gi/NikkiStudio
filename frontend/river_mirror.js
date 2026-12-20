import * as T from 'three';
import {Pass} from 'three/addons/postprocessing/Pass.js';
import {StaticSceneGroup} from './static_scene_group.js';

// Mirror the view about the predominant height, excluding the sloping ends.
// An oblique near plane clips the shore below the water without adding shader
// variants to every material. The regular log-depth write still uses view Z.
export function reflectCamera(camera,mirror,height){
  mirror.copy(camera,false);
  const forward=camera.getWorldDirection(new T.Vector3());
  forward.y=-forward.y;
  mirror.position.setFromMatrixPosition(camera.matrixWorld);
  mirror.position.y=2*height-mirror.position.y;
  mirror.up.set(0,1,0).applyQuaternion(camera.quaternion);mirror.up.y=-mirror.up.y;
  mirror.lookAt(forward.add(mirror.position));
  mirror.updateMatrixWorld();
  const plane=new T.Plane(new T.Vector3(0,1,0),-height+.08).applyMatrix4(mirror.matrixWorldInverse);
  const clip=new T.Vector4(...plane.normal.toArray(),plane.constant);
  const p=mirror.projectionMatrix.elements;
  const q=new T.Vector4(Math.sign(clip.x),Math.sign(clip.y),1,1).applyMatrix4(mirror.projectionMatrixInverse);
  if(clip.dot(q)<.001)return false;
  clip.multiplyScalar(2/clip.dot(q));
  p[2]=clip.x;p[6]=clip.y;p[10]=clip.z+1;p[14]=clip.w;
  mirror.projectionMatrixInverse.copy(mirror.projectionMatrix).invert();
  return true;
}

export function riverHeight(root){
  const heights=[],p=new T.Vector3();
  root.traverse(o=>{
    if(!o.isMesh)return;
    const attr=o.geometry.attributes.position;
    for(let i=0;i<attr.count;i++)heights.push(p.fromBufferAttribute(attr,i).applyMatrix4(o.matrixWorld).y);
  });
  heights.sort((a,b)=>a-b);
  return heights[heights.length>>1];
}

export class RiverMirror extends Pass {
  constructor(scene,camera){
    super();
    this.scene=scene;this.camera=camera;this.enabled=false;this.needsSwap=false;
    this.target=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType});
    this.mirror=new T.PerspectiveCamera();this.vp=new T.Matrix4();
    this.pose=new T.Matrix4();this.bounds=new T.Box3();this.frustum=new T.Frustum();
    this.uniforms={uMirror:{value:this.target.texture},uMirrorClip:{value:new T.Matrix4()},
      uMirrorValid:{value:0},uMirrorLevel:{value:0}};
    this.renders=0;this.reset();
  }
  reset(){this.valid=false;this.age=0;this.uniforms.uMirrorValid.value=0;}
  configure(v){
    const enabled=Boolean(v.planarReflection&&v.waterReflection>0);
    if(this.enabled&&!enabled)this.target.dispose();
    this.enabled=enabled;this.reset();
  }
  setSize(w,h){
    const scale=Math.min(.5,896/Math.max(w,h));
    this.target.setSize(Math.max(1,Math.round(w*scale)),Math.max(1,Math.round(h*scale)));
    this.reset();
  }
  render(renderer){
    const {camera,scene,uniforms:u}=this;
    u.uMirrorValid.value=0;
    if(!this.river?.parent){
      this.river=scene.getObjectByName('GameHomeRiver');
      if(!this.river)return;
      this.bounds.setFromObject(this.river);
      this.level=riverHeight(this.river);this.reset();
    }
    if(!Number.isFinite(this.level)||!camera.isPerspectiveCamera||camera.position.y<this.level+.2||
       this.bounds.distanceToPoint(camera.position)>125)return;
    this.frustum.setFromProjectionMatrix(this.vp.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse));
    if(!this.frustum.intersectsBox(this.bounds))return;
    const changed=!this.pose.equals(camera.matrixWorld);
    // A cached world projection remains usable during short camera movements.
    // Do not project a stale bank into the image across a camera cut.
    const movedFar=changed&&new T.Vector3().setFromMatrixPosition(this.pose).distanceTo(camera.position)>5;
    if(!this.valid||movedFar||(changed&&this.age>=3)){
      if(!reflectCamera(camera,this.mirror,this.level))return;
      this.capture(renderer);
      this.pose.copy(camera.matrixWorld);this.valid=true;this.age=0;this.renders++;
    }
    this.age++;
    u.uMirrorClip.value.multiplyMatrices(this.mirror.projectionMatrix,this.mirror.matrixWorldInverse).multiply(camera.matrixWorld);
    u.uMirrorLevel.value=camera.position.y-this.level;
    u.uMirrorValid.value=1;
  }
  capture(renderer){
    const {scene,river}=this,hidden=[],background=scene.background;
    const before=renderer.getRenderTarget(),shadows=renderer.shadowMap.needsUpdate;
    const colour=renderer.getClearColor(new T.Color()),alpha=renderer.getClearAlpha();
    const auto=renderer.autoClear;
    try{
      // Only reflect static world branches. Never mirror gizmos, the gradient
      // dome, or grass that was generated specifically for the main camera.
      for(const item of [...scene.children,river]){
        if(!item.visible||item.isLight||(item!==river&&item instanceof StaticSceneGroup))continue;
        hidden.push(item);item.visible=false;
      }
      renderer.shadowMap.needsUpdate=false;
      scene.background=null;renderer.setClearColor(0,0);renderer.autoClear=true;
      renderer.setRenderTarget(this.target);renderer.render(scene,this.mirror);
    }finally{
      for(const item of hidden)item.visible=true;
      scene.background=background;renderer.setClearColor(colour,alpha);
      renderer.shadowMap.needsUpdate=shadows;renderer.autoClear=auto;
      renderer.setRenderTarget(before);
    }
  }
  dispose(){this.target.dispose();}
}
