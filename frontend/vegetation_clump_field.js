import * as T from 'three';

const CARPET_NOISE = `
float cnHash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float cnNoise(vec2 p){
  vec2 i=floor(p),f=fract(p);f=f*f*(3.0-2.0*f);
  return mix(mix(cnHash(i),cnHash(i+vec2(1.0,0.0)),f.x),
             mix(cnHash(i+vec2(0.0,1.0)),cnHash(i+vec2(1.0,1.0)),f.x),f.y);
}
float cnFbm(vec2 p){
  float v=0.0,a=0.5;
  for(int k=0;k<3;k++){v+=a*cnNoise(p);p=p*2.11+vec2(4.7,9.3);a*=0.5;}
  return v;
}
`;

export function clumpFieldShader(scale){
  return CARPET_NOISE+`
float cnField(vec2 world){
  return .65*cnFbm(world*${scale.toFixed(2)})+.35*cnFbm(world*${(scale*3.4).toFixed(2)}+vec2(8.1,3.3));
}`;
}

// The field depends only on world XZ, so every overlapping leaf at the same
// location can sample it. A zero reciprocal span selects the analytic fallback.
const fields=new WeakMap();
const resolution=1024;

export function clumpUniforms(renderer,scale){
  if(!renderer)return {cnTile:{value:null},cnRegion:{value:new T.Vector3()}};
  let scales=fields.get(renderer);
  if(!scales){
    scales=new Map();fields.set(renderer,scales);
    renderer.domElement?.addEventListener('webglcontextrestored',()=>{
      for(const field of scales.values())field.uniforms.cnRegion.value.z=0;
    });
  }
  if(!scales.has(scale))scales.set(scale,{
    uniforms:{cnTile:{value:null},cnRegion:{value:new T.Vector3()}},tile:null
  });
  return scales.get(scale).uniforms;
}

function createTile(scale){
  const target=new T.WebGLRenderTarget(resolution,resolution,{
    minFilter:T.LinearFilter,magFilter:T.LinearFilter,format:T.RedFormat,depthBuffer:false,generateMipmaps:false
  });
  const uniforms={origin:{value:new T.Vector2()},spacing:{value:0}};
  const material=new T.ShaderMaterial({
    uniforms,depthTest:false,depthWrite:false,toneMapped:false,blending:T.NoBlending,
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',
    fragmentShader:clumpFieldShader(scale)+`
      uniform vec2 origin;
      uniform float spacing;
      void main(){gl_FragColor=vec4(cnField(origin+gl_FragCoord.xy*spacing),0.,0.,1.);}`
  });
  const quad=new T.Mesh(new T.PlaneGeometry(2,2),material);quad.frustumCulled=false;
  // Keep this auxiliary pass independent of the scene's sorting and lighting.
  const scene=new T.Scene();scene.add(quad);
  return {target,uniforms,scene,camera:new T.Camera()};
}

export function updateClumpFields(renderer,camera){
  const scales=fields.get(renderer);if(!scales)return;
  for(const [scale,field] of scales){
    // Fixed world-space texels. Recenter in quarter-tile steps so walking
    // does not move the pattern or cause a render-target allocation per frame.
    const span=64/scale,step=span/4;
    const region=field.uniforms.cnRegion.value;
    // The inner half of the previous tile remains valid on direction changes.
    if(region.z && Math.abs(camera.position.x-region.x-span/2)<=step
                && Math.abs(camera.position.z-region.y-span/2)<=step)continue;
    const x=(Math.round(camera.position.x/step)-2)*step;
    const z=(Math.round(camera.position.z/step)-2)*step;

    const tile=field.tile??=createTile(scale),previous=renderer.getRenderTarget();
    const face=renderer.getActiveCubeFace(),mip=renderer.getActiveMipmapLevel();
    tile.uniforms.origin.value.set(x,z);tile.uniforms.spacing.value=span/resolution;
    try{
      renderer.setRenderTarget(tile.target);renderer.render(tile.scene,tile.camera);
    }finally{renderer.setRenderTarget(previous,face,mip);}
    region.set(x,z,1/span);field.uniforms.cnTile.value=tile.target.texture;
  }
}
