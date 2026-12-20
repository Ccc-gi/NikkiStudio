import * as T from 'three';
import {Pass,FullScreenQuad} from 'three/addons/postprocessing/Pass.js';

// All screen-space effects use positive distances in view metres. The main
// camera uses logarithmic depth, while orthographic cameras stay linear.
export const VIEW_POSITION = `
uniform vec2 uProjectionScale;
uniform vec2 uJitter;
uniform vec2 uClip;
uniform float uLogDepth;
uniform float uPerspective;
vec3 gardenPosition(vec2 uv,float depth){
  float z;
  if(uPerspective<0.5) z=mix(uClip.x,uClip.y,depth);
  else if(uLogDepth>0.5) z=exp2(depth*log2(uClip.y+1.0))-1.0;
  else z=uClip.x*uClip.y/mix(uClip.y,uClip.x,depth);
  return vec3((uv*2.0-1.0+uJitter)*uProjectionScale*mix(1.0,z,uPerspective),-z);
}`;

export function createViewUniforms(renderer){
  return {
    uJitter:{value:new T.Vector2()},uBeautyDepth:{value:null},uProjectionScale:{value:new T.Vector2()},uTexel:{value:new T.Vector2()},
    uClip:{value:new T.Vector2()},uPerspective:{value:1},uLogDepth:{value:Number(renderer.capabilities.logarithmicDepthBuffer)}
  };
}

// Resolve the visible surface once, before GTAO or bloom can change HDR alpha.
// RGB: view-space normal encoded as UNORM. A: 0 on land, .5 + slope on water.
// The depth neighbours are the ones that survived masking, wind and LOD.
export class SurfacePass extends Pass {
  constructor(view){
    super();
    this.needsSwap=false;
    this.target=new T.WebGLRenderTarget(1,1,{depthBuffer:false,minFilter:T.NearestFilter,magFilter:T.NearestFilter});
    this.target.texture.name='GardenSurface';
    this.material=new T.ShaderMaterial({
      uniforms:{...view,tBeauty:{value:null}},depthWrite:false,depthTest:false,blending:T.NoBlending,
      vertexShader:`varying vec2 vUv;
        void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}`,
      fragmentShader:VIEW_POSITION+`
        varying vec2 vUv;
        uniform highp sampler2D uBeautyDepth;
        uniform sampler2D tBeauty;
        uniform vec2 uTexel;
        vec3 atPixel(vec2 uv){return gardenPosition(uv,texture2D(uBeautyDepth,uv).x);}
        void main(){
          float alpha=texture2D(tBeauty,vUv).a;
          float water=alpha<0.0?clamp(alpha+1.5,0.26,0.74):0.0;
          vec3 p=atPixel(vUv);
          vec2 x=vec2(uTexel.x,0.0),y=vec2(0.0,uTexel.y);
          vec3 l=p-atPixel(vUv-x),r=atPixel(vUv+x)-p;
          vec3 b=p-atPixel(vUv-y),t=atPixel(vUv+y)-p;
          vec3 n=cross(abs(l.z)<abs(r.z)?l:r,abs(b.z)<abs(t.z)?b:t);
          n=dot(n,n)>1.e-18?normalize(n):vec3(0.0,0.0,1.0);
          gl_FragColor=vec4(n*0.5+0.5,water);
        }`
    });
    this.quad=new FullScreenQuad(this.material);
  }
  setSize(w,h){this.target.setSize(w,h);}
  render(renderer,write,read){
    this.material.uniforms.tBeauty.value=read.texture;
    renderer.setRenderTarget(this.target);
    this.quad.render(renderer);
  }
  dispose(){this.target.dispose();this.material.dispose();this.quad.dispose();}
}

// Three's default GTAO and bilateral denoiser both unproject ordinary depth.
// Keep their sampling kernels, but feed the same resolved depth and normals
// used by contact shading. No override-material geometry pass is necessary.
export function useSurfaceForAO(ao,view,surface){
  const maxDistance={value:160};
  for(const material of [ao.gtaoMaterial,ao.pdMaterial]){
    const source=material.fragmentShader;
    const start=source.indexOf('vec3 getViewPosition('),end=source.indexOf('float getDepth(',start);
    if(start<0||end<0)throw new Error('Unsupported GTAO depth shader');
    material.fragmentShader=source.slice(0,start)+VIEW_POSITION+`
      uniform float uAODistance;
      vec3 getViewPosition(vec2 uv,float depth){return gardenPosition(uv,depth);}
      `+source.slice(end);
    Object.assign(material.uniforms,view,{uAODistance:maxDistance});
  }
  ao.gtaoMaterial.fragmentShader=ao.gtaoMaterial.fragmentShader.replace(
    'vec3 viewPos = getViewPosition(vUv, depth);',
    '$&\nif(length(viewPos)>uAODistance)discard;');
  return depth=>{
    maxDistance.value=ao.maxDistance;
    // EffectComposer swaps read/write after GTAO. Always bind this frame's
    // actual RenderPass input rather than the previous frame's depth texture.
    if(ao.depthTexture!==depth)ao.setGBuffer(depth,surface.target.texture);
  };
}
