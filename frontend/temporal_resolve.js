import * as T from 'three';
import {Pass,FullScreenQuad} from 'three/addons/postprocessing/Pass.js';
import {OutputPass} from 'three/addons/postprocessing/OutputPass.js';
import {VIEW_POSITION} from './surface_buffer.js';

// A short, centred subpixel pattern. The editor and CPU culling always use the
// original projection. The offset is scoped to rendering the colour pass.
const pattern=[[0,-3],[-2,3],[2,-1],[-3,-2],[1,1],[-1,0],[3,2],[0,0]];

const fragmentShader=VIEW_POSITION+`
  varying vec2 vUv;
  uniform sampler2D tCurrent,tHistory,uSurface;
  uniform highp sampler2D uBeautyDepth;
  uniform vec2 uTexel;
  uniform mat4 uPreviousClip;
  uniform bool uValid;
  void main(){
    vec3 colour=texture2D(tCurrent,vUv).rgb;
    float depth=texture2D(uBeautyDepth,vUv).r;
    vec3 point=gardenPosition(vUv,depth);
    gl_FragColor=vec4(colour,-point.z);
    if(!uValid||depth>=1.0||texture2D(uSurface,vUv).a>0.0)return;
    // Compute the camera motion vector directly from visible geometry. Reject
    // disocclusions and never reuse a sample behind the previous near plane.
    vec4 clip=uPreviousClip*vec4(point,1.0);
    if(clip.w<=0.0)return;
    vec2 prev=clip.xy/clip.w*.5+.5;
    if(any(lessThan(prev,uTexel))||any(greaterThan(prev,1.0-uTexel)))return;
    vec2 velocity=(vUv-prev)/uTexel;
    vec4 old=texture2D(tHistory,prev);
    float error=abs(old.a-clip.w)/max(1.0,clip.w);
    if(error>.025)return;
    // Clip history to the current neighbourhood before blending moving leaves.
    vec3 lo=colour,hi=colour;
    for(int i=0;i<4;i++){
      vec2 axis=i<2?vec2(uTexel.x,0.):vec2(0.,uTexel.y);
      vec3 tap=texture2D(tCurrent,vUv+(i%2==0?axis:-axis)).rgb;
      lo=min(lo,tap);hi=max(hi,tap);
    }
    vec3 clipped=clamp(old.rgb,lo,hi);
    float change=length(colour-clipped)/(0.15+length(colour));
    float trust=(1.0-smoothstep(.004,.025,error))*(1.0-.68*smoothstep(.14,.68,change));
    float weight=mix(.82,.46,smoothstep(1.,16.,length(velocity)));
    gl_FragColor.rgb=mix(colour,clipped,weight*trust);
  }
`;

export class TemporalResolve extends Pass {
  constructor(view,surface,camera){
    super();
    this.enabled=false;this.needsSwap=false;this.camera=camera;
    this.projection=new T.Matrix4();this.inverse=new T.Matrix4();
    this.previous=new T.Matrix4();
    const target=new T.WebGLRenderTarget(1,1,{type:T.HalfFloatType,depthBuffer:false});
    this.history=target;this.next=target.clone();
    this.uniforms={...view,uSurface:{value:surface.target.texture},uValid:{value:false},
      tCurrent:{value:null},tHistory:{value:null},uPreviousClip:{value:new T.Matrix4()}};
    this.material=new T.ShaderMaterial({
      uniforms:this.uniforms,depthTest:false,depthWrite:false,blending:T.NoBlending,
      vertexShader:'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}',
      fragmentShader
    });
    this.quad=new FullScreenQuad(this.material);this.reset();
  }
  reset(){this.index=0;this.valid=false;}
  configure(enabled){
    if(this.enabled&&!enabled){this.history.dispose();this.next.dispose();}
    this.enabled=Boolean(enabled&&this.camera.isPerspectiveCamera);this.reset();
  }
  setSize(w,h){
    this.history.setSize(w,h);this.next.setSize(w,h);this.reset();
  }
  begin(){
    const u=this.uniforms,c=this.camera;
    if(!this.enabled)return;
    this.projection.copy(c.projectionMatrix);this.inverse.copy(c.projectionMatrixInverse);
    const [x,y]=pattern[this.index%pattern.length];
    const offset=u.uJitter.value.set(x*u.uTexel.value.x*.21,y*u.uTexel.value.y*.21);
    c.projectionMatrix.elements[8]+=offset.x;c.projectionMatrix.elements[9]+=offset.y;
    c.projectionMatrixInverse.copy(c.projectionMatrix).invert();
  }
  end(){
    if(!this.enabled)return;
    this.camera.projectionMatrix.copy(this.projection);
    this.camera.projectionMatrixInverse.copy(this.inverse);
    this.uniforms.uJitter.value.set(0,0);
  }
  render(renderer,write,read){
    const u=this.uniforms,c=this.camera;
    u.tCurrent.value=read.texture;u.tHistory.value=this.history.texture;
    u.uPreviousClip.value.multiplyMatrices(this.previous,c.matrixWorld);
    u.uValid.value=this.valid;
    renderer.setRenderTarget(this.next);this.quad.render(renderer);
    this.previous.multiplyMatrices(c.projectionMatrix,c.matrixWorldInverse);
    [this.next,this.history]=[this.history,this.next];
    this.valid=true;this.index++;
  }
  dispose(){this.history.dispose();this.next.dispose();this.quad.dispose();this.material.dispose();}
}

export class GardenOutput extends OutputPass {
  constructor(temporal){super();this.temporal=temporal;}
  render(renderer,write,read){
    super.render(renderer,write,this.temporal.enabled?this.temporal.history:read);
  }
}
