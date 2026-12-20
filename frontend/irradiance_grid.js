import * as T from 'three';
import {FullScreenQuad} from 'three/addons/postprocessing/Pass.js';

// Low-frequency, single-bounce approximation for static furniture. The grid
// follows the building plot, never the camera. RGB is nearby diffuse radiance,
// alpha estimates how much of the sky is blocked by overhead surfaces.
const width=192,height=16,step=2;
const span=new T.Vector3(width,height,width).multiplyScalar(step);
const texels=width*height*width;
const probeUniforms={
  uGardenProbes:{value:null},uProbeOrigin:{value:new T.Vector3()},
  uProbeSpan:{value:span},uProbeStrength:{value:0},uProbeSun:{value:new T.Color()}
};

export function applyIrradiance(shader){
  if(!shader.fragmentShader?.includes('#include <lights_fragment_end>'))return;
  Object.assign(shader.uniforms,probeUniforms);
  shader.fragmentShader=`
    uniform highp sampler3D uGardenProbes;
    uniform vec3 uProbeSpan,uProbeOrigin,uProbeSun;
    uniform float uProbeStrength;
  `+shader.fragmentShader.replace('#include <lights_fragment_end>',`
    #if defined(STANDARD) && defined(RE_IndirectDiffuse)
    if(uProbeStrength>0.0){
      vec3 worldNormal=transpose(mat3(viewMatrix))*geometryNormal;
      vec3 wp=cameraPosition-transpose(mat3(viewMatrix))*vViewPosition;
      vec3 uvw=(wp+worldNormal*0.55-uProbeOrigin)/uProbeSpan;
      vec3 edge=min(uvw,1.0-uvw)*uProbeSpan;
      float strength=uProbeStrength*smoothstep(0.0,3.0,min(min(edge.x,edge.y),edge.z));
      vec4 probe=texture(uGardenProbes,uvw);
      float blocked=probe.a*strength;
      irradiance*=1.0-0.49*blocked;
      iblIrradiance*=1.0-0.52*blocked;
      // A wall or the underside of a porch sees more ground than a roof.
      float ground=clamp(0.55-0.6*worldNormal.y,0.0,1.0)*exp(-abs(wp.y)*0.23);
      vec3 bounce=probe.rgb*0.57+vec3(0.070,0.105,0.041)*ground;
      irradiance+=bounce*uProbeSun*strength*(1.0-0.57*probe.a);
    }
    #endif
    #include <lights_fragment_end>`);
}

// Compressed game textures are not CPU-readable. Reduce all new albedos to
// one small asynchronous readback per batch, weighting cutout texels by alpha.
// No readback or probe rebuild is needed while the user navigates the scene.
const albedos=new WeakMap();
async function sampleAlbedos(renderer,maps){
  const target=new T.WebGLRenderTarget(maps.length,1,{depthBuffer:false});
  const material=new T.ShaderMaterial({
    uniforms:{tMap:{value:null}},depthTest:false,depthWrite:false,
    vertexShader:'void main(){gl_Position=vec4(position.xy,0.0,1.0);}',
    fragmentShader:`uniform sampler2D tMap;
      void main(){
        vec4 total=vec4(0.0);
        for(int i=0;i<36;i++){
          vec2 uv=(vec2(float(i%6),float(i/6))+0.5)/6.0;
          vec4 c=textureLod(tMap,uv,3.0);
          total+=vec4(c.rgb*c.a,c.a);
        }
        gl_FragColor=vec4(total.rgb/max(total.a,0.001),total.a/36.0);
      }`
  });
  const quad=new FullScreenQuad(material),before=renderer.getRenderTarget();
  const auto=renderer.autoClear,shadow=renderer.shadowMap.needsUpdate;
  const data=new Uint8Array(4*maps.length);
  try{
    let pending;
    try{
      renderer.shadowMap.needsUpdate=false;renderer.autoClear=false;
      for(let i=0;i<maps.length;i++){
        target.viewport.set(i,0,1,1);
        renderer.setRenderTarget(target);
        material.uniforms.tMap.value=maps[i];
        quad.render(renderer);
      }
      pending=renderer.readRenderTargetPixelsAsync(target,0,0,maps.length,1,data);
    }finally{
      renderer.autoClear=auto;renderer.shadowMap.needsUpdate=shadow;
      renderer.setRenderTarget(before);
    }
    await pending;
    maps.forEach((map,i)=>{
      const c=new T.Color().fromArray(data,i*4).multiplyScalar(1/255);
      albedos.set(map,data[i*4+3]&&c.r+c.g+c.b>.005?c:null);
    });
  }finally{target.dispose();material.dispose();quad.dispose();}
}

const leaf=new T.Color(.16,.27,.08),stone=new T.Color(.39,.33,.26);
function makeSource(box,material){
  if(!material?.color||material.transparent||material.wireframe||!material.depthWrite||box.isEmpty())return;
  const half=box.getSize(new T.Vector3()).multiplyScalar(.5);
  const extent=Math.max(half.x,half.y,half.z);
  if(extent<.27||extent>20)return;
  const foliage=material.alphaTest>0;
  const colour=material.color.clone();
  if(material.map)colour.multiply(albedos.get(material.map)??(foliage?leaf:stone));
  return {centre:box.getCenter(new T.Vector3()),half,colour,foliage,
    weight:Math.min(.85,(half.x*half.z+half.y*(half.x+half.z))*.105)*(foliage?.58:1)};
}

export class IrradianceGrid {
  constructor(renderer){
    this.renderer=renderer;this.owners=new Map();this.pending=new Map();
    this.origin=new T.Vector3(-span.x/2,-5,-span.z/2);
    this.stats={updates:0,sources:0,samples:0,changed:0};
    this.data=new Uint8Array(texels*4);
    this.sum=new Float32Array(texels*5);
    this.texture=new T.Data3DTexture(this.data,width,height,width);
    this.texture.minFilter=this.texture.magFilter=T.LinearFilter;
    this.texture.needsUpdate=true;
    probeUniforms.uGardenProbes.value=this.texture;
    probeUniforms.uProbeOrigin.value=this.origin;
  }
  configure(values){
    probeUniforms.uProbeStrength.value=values.indirectLight;
    probeUniforms.uProbeSun.value.set(values.sunColor).multiplyScalar(values.sunIntensity/8.2);
  }
  // Add and subtract the exact same kernel on edit, including the original
  // tint. A removal does not erase contributions from overlapping objects.
  stamp({centre,half,colour,weight,foliage},sign){
    const p=centre.clone().sub(this.origin).multiplyScalar(1/step).addScalar(-.5);
    const rx=(half.x+2.8)/step,rz=(half.z+2.8)/step,ry=(half.y+3.5)/step;
    for(let z=Math.max(0,Math.ceil(p.z-rz));z<=Math.min(width-1,p.z+rz);z++){
      const dz=(z-p.z)/rz;
      for(let x=Math.max(0,Math.ceil(p.x-rx));x<=Math.min(width-1,p.x+rx);x++){
        const dx=(x-p.x)/rx,radial=1-dx*dx-dz*dz;
        if(radial<=0)continue;
        for(let y=Math.max(0,Math.ceil(p.y-ry-2));y<=Math.min(height-1,p.y+ry);y++){
          const above=p.y-y;
          const w=sign*weight*radial*radial;
          const diffuse=w*Math.max(0,1-(above/ry)**2);
          const cover=w*Math.min(1,Math.max(0,above+.3))*Math.max(0,1-above/(ry+2))*(foliage?.85:1.45);
          const cell=x+width*(y+height*z),i=cell*5,j=cell*4,s=this.sum;
          s[i]+=diffuse*colour.r;s[i+1]+=diffuse*colour.g;s[i+2]+=diffuse*colour.b;
          s[i+3]+=diffuse;s[i+4]+=cover;
          const gain=330/(1+Math.max(0,s[i+3]));
          for(let k=0;k<3;k++)this.data[j+k]=T.MathUtils.clamp(Math.round(s[i+k]*gain),0,255);
          this.data[j+3]=Math.round(255*(1-Math.exp(-Math.max(0,s[i+4]))));
        }
      }
    }
    this.stats.sources+=sign;
  }
  rebuild(group,centre=[0,0]){
    this.owners.clear();this.pending.clear();this.sum.fill(0);this.data.fill(0);
    this.stats.sources=0;
    this.origin.set(centre[0]-span.x/2,-5,centre[1]-span.z/2);
    this.group=group;
    this.edit(group.children);this.texture.needsUpdate=true;
  }
  edit(nodes){
    for(const owner of nodes){
      for(const source of this.owners.get(owner)??[]){
        this.stamp(source,-1);
        const waiting=this.pending.get(source.map);
        if(waiting?.delete(owner)&&!waiting.size)this.pending.delete(source.map);
      }
      this.owners.delete(owner);
      if(owner.parent!==this.group||!owner.visible||owner.userData.unmatched)continue;
      const sources=[];
      owner.traverse(mesh=>{
        // Logical source meshes may be hidden by instance batching.
        if(!mesh.isMesh||mesh.isInstancedMesh||mesh.userData.isHomeGrass||mesh.userData.noCastShadow)return;
        const geometry=mesh.geometry;
        if(!geometry.boundingBox)geometry.computeBoundingBox();
        const box=geometry.boundingBox.clone().applyMatrix4(mesh.matrixWorld);
        const material=mesh.userData.renderMaterial??mesh.material;
        const m=Array.isArray(material)?material[0]:material;
        const source=makeSource(box,m);
        if(!source)return;
        if(m.map&&!albedos.has(m.map)&&this.renderer?.readRenderTargetPixelsAsync){
          if(!this.pending.has(m.map))this.pending.set(m.map,new Set());
          this.pending.get(m.map).add(owner);source.map=m.map;
        }
        this.stamp(source,1);sources.push(source);
      });
      if(sources.length)this.owners.set(owner,sources);
    }
    this.stats.updates++;this.stats.changed=nodes.length;this.texture.needsUpdate=true;
  }
  update(){
    if(!this.pending.size||this.busy||!probeUniforms.uProbeStrength.value)return;
    const maps=Array.from(this.pending.keys()).slice(0,256);
    this.busy=true;
    sampleAlbedos(this.renderer,maps).then(()=>{this.stats.samples+=maps.length;},error=>{
      console.warn('Indirect light uses material tints',error);
      for(const map of maps)albedos.set(map,null);
    }).finally(()=>{
      // Pending sets always refer to the live document, even after an async
      // load, undo, hide, or a second edit during GPU readback.
      const changed=new Set();
      for(const map of maps){
        for(const owner of this.pending.get(map)??[])changed.add(owner);
        this.pending.delete(map);
      }
      if(changed.size)this.edit([...changed]);
      this.busy=false;
    });
  }
  dispose(){this.pending.clear();this.owners.clear();this.texture.dispose();}
}
