import {RiverMirror} from './river_mirror.js';
// Linear HDR colour, visible surface, ambient occlusion and display output.
import {VIEW_POSITION,SurfacePass,createViewUniforms,useSurfaceForAO} from './surface_buffer.js';
import * as T from 'three';
import {RIVER_REFLECTION} from './river_reflection.js';
import {hasAOContent} from './ao_visibility.js';
import {EffectComposer} from 'three/addons/postprocessing/EffectComposer.js';
import {RenderPass} from 'three/addons/postprocessing/RenderPass.js';
import {GTAOPass} from 'three/addons/postprocessing/GTAOPass.js';
import {TemporalResolve,GardenOutput} from './temporal_resolve.js';
import {UnrealBloomPass} from 'three/addons/postprocessing/UnrealBloomPass.js';

// A restrained cool white balance offsets the warm sun and ground bounce.
// Apply it in linear space without changing exposure, contrast or saturation.
// Tone mapping and the sRGB encode are the final full-screen pass anyway, so the
// grade rides along inside OutputPass instead of costing a pass of its own.
// three's OutputShader writes gl_FragColor first, so the grade runs right after
// the texture fetch and before tone mapping — still in linear space.
const GRADE_UNIFORMS = {
  uSaturation: {value: 0.99},
  uWarmth: {value: .985},
  uGreenShift: {value: -.006},
  uContrast: {value: 1.055},
  uLift: {value: .010},
  uGamma: {value: 1.0},
  uSplit: {value: .015},
  uVignette: {value: .85}
};

const GRADE_DECLARATIONS = `
uniform float uSaturation;
uniform float uWarmth;
uniform float uGreenShift;
uniform float uContrast;
uniform float uLift;
uniform float uGamma;
uniform float uSplit;
uniform float uVignette;
`;

const GRADE_BODY = `
  {
    vec3 c = gl_FragColor.rgb;
    float luminance = dot(c, vec3(0.2126, 0.7152, 0.0722));
    c = mix(vec3(luminance), c, uSaturation);
    c *= vec3(uWarmth, 1.0 + uGreenShift, 2.0 - uWarmth);
    // Keep contrast close to neutral: a strong linear contrast offset clips
    // low-light foliage before the output pass can recover its colour.
    c = pow(max(c, 0.0), vec3(uGamma));
    // Preserve HDR highlight differences until the final tone mapping.
    vec3 curved = max((c - 0.18) * uContrast + 0.18, 0.0);
    // A small neutral lift preserves the black point without a grey veil.
    c = curved + uLift * exp(-curved * 4.0);
    // Split tone: cool the shadows a touch and keep the sunlit tops warm.
    float shadowWeight = 1.0 - smoothstep(0.10, 0.55, luminance);
    c += vec3(-0.35, 0.0, 0.55) * uSplit * shadowWeight * 0.09;
    // Restrained edge shading keeps foreground plants legible in wide views.
    float vignette = smoothstep(0.42, 1.02, length(vUv - 0.5) * 1.34);
    c *= mix(1.0, 0.82, vignette * uVignette);
    gl_FragColor.rgb = max(c, 0.0);
  }
`;

// The beauty pass has already discarded transparent texels and applied wind and
// instancing. Use that depth for short-range contacts, independent of GTAO.
const CONTACT_SHADER = VIEW_POSITION + `
uniform highp sampler2D uBeautyDepth;
uniform sampler2D uSurface;
uniform vec2 uTexel;
uniform float uContactShade;
uniform float uIllustration;
vec3 contactPosition(vec2 uv){
  return gardenPosition(uv,texture2D(uBeautyDepth,uv).x);
}
float contactShade(vec2 uv,vec3 n){
  vec3 p=contactPosition(uv);
  if(p.z < -120.0)return 1.0;
  // Keep the contact footprint resolved at garden overview distances.
  float radius=mix(0.35,0.78,smoothstep(20.0,95.0,-p.z));
  vec2 reach=min(vec2(18.0)*uTexel,0.5*radius/(uProjectionScale*mix(1.0,-p.z,uPerspective)));
  float sum=0.0;
  for(int i=0;i<8;i++){
    float angle=float(i)*0.78539816;
    vec2 offset=vec2(cos(angle),sin(angle))*reach*mix(0.48,0.92,mod(float(i),2.0));
    // The depth texture uses nearest sampling. Reconstruct at the matching
    // pixel centre, otherwise a flat slope occludes itself when orbiting.
    vec3 delta=contactPosition(uv+floor(offset/uTexel+0.5)*uTexel)-p;
    float len=length(delta);
    float horizon=max(0.0,(dot(n,delta)-0.008)/max(len,0.001));
    sum+=horizon*(1.0-smoothstep(0.26*radius,radius,len));
  }
  return 1.0-uContactShade*min(0.42,sum*0.22)*(1.0-smoothstep(68.0,120.0,-p.z));
}`;
// Compare four overlapping quadrants using the same nine texels. Averaging the
// quietest neighbourhood calms distant leaves while keeping silhouette edges.
const BRUSH_SHADER = `
void chooseBrush(vec3 a,vec3 b,vec3 c,vec3 d,inout float best,inout vec3 colour){
  vec3 weights=vec3(.2126,.7152,.0722);
  vec4 l=log2(1.0+vec4(dot(a,weights),dot(b,weights),dot(c,weights),dot(d,weights)));
  l-=dot(l,vec4(.25));
  float variance=dot(l,l);
  if(variance<best){best=variance;colour=(a+b+c+d)*.25;}
}
vec3 brushColour(vec3 centre){
  vec2 s=uTexel*1.65;
  vec3 l=texture2D(tDiffuse,vUv-vec2(s.x,0.0)).rgb,r=texture2D(tDiffuse,vUv+vec2(s.x,0.0)).rgb;
  vec3 b=texture2D(tDiffuse,vUv-vec2(0.0,s.y)).rgb,t=texture2D(tDiffuse,vUv+vec2(0.0,s.y)).rgb;
  float best=1e6;vec3 colour=centre;
  chooseBrush(centre,l,b,texture2D(tDiffuse,vUv-s).rgb,best,colour);
  chooseBrush(centre,r,t,texture2D(tDiffuse,vUv+s).rgb,best,colour);
  chooseBrush(centre,l,t,texture2D(tDiffuse,vUv+vec2(-s.x,s.y)).rgb,best,colour);
  chooseBrush(centre,r,b,texture2D(tDiffuse,vUv+vec2(s.x,-s.y)).rgb,best,colour);
  return mix(centre,colour,0.58*uIllustration);
}`;
// The illustration wash is display-referred. At zero the daylight image must
// leave OutputPass untouched, including neutral greys and saturated leaves.
const GARDEN_GRADE = `
  if(uIllustration>0.0){
    float y=clamp(dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722)),0.0,1.0);
    vec3 lift=vec3(.91,.98,.85)*(.116*pow(max(0.0,sin(3.14159*y)),.87));
    gl_FragColor.rgb+=uIllustration*lift;
  }`;


export function installAmbientOcclusion({renderer, scene, camera, blendIntensity = .75, radius = 2.4, samples = 4}) {
  const size = renderer.getDrawingBufferSize(new T.Vector2());
  // GTAO runs at the requested fraction of each dimension. Surface data stays full resolution.
  let aoScale = .38;
  const target = new T.WebGLRenderTarget(size.x, size.y, {type: T.HalfFloatType, samples});
  target.depthTexture=new T.DepthTexture(size.x,size.y,T.UnsignedIntType);
  const composer = new EffectComposer(renderer, target);
  const beauty=new RenderPass(scene,camera);
  const view=createViewUniforms(renderer);
  const surface=new SurfacePass(view);
  const mirror=new RiverMirror(scene,camera);
  composer.addPass(beauty);
  composer.addPass(mirror);
  composer.addPass(surface);
  const ao = new GTAOPass(scene, camera, size.x, size.y);
  const bindAO=useSurfaceForAO(ao,view,surface);
  ao.maxDistance=160;
  ao.blendIntensity = blendIntensity;
  // Metres: the default radius is tuned for a tabletop scene and barely touches a
  // garden this size.
  ao.updateGtaoMaterial({radius,samples:16});
  composer.addPass(ao);
  ao.setSize(Math.max(1, Math.round(size.x * aoScale)), Math.max(1, Math.round(size.y * aoScale)));
  // Only highlights above the diffuse range bloom, so the sky, the sunlit water
  // and the brightest petals glow without turning the whole image milky.
  const bloom = new UnrealBloomPass(new T.Vector2(size.x, size.y), .30, .55, 1.32);
  composer.addPass(bloom);
  // Tone mapping and the sRGB encode happen here: a render target keeps the
  // scene linear, so nothing is applied twice. The grade is folded in above.
  const temporal=new TemporalResolve(view,surface,camera);
  composer.addPass(temporal);
  const output=new GardenOutput(temporal);
  const outputMaterial = output.material;
  const uniforms=outputMaterial.uniforms;
  Object.assign(uniforms,T.UniformsUtils.clone(GRADE_UNIFORMS),{
    ...view,...mirror.uniforms,uSurface:{value:surface.target.texture},
    uViewUp:{value:new T.Vector3()},uRiverReflection:{value:0},
    uContactShade:{value:0},uIllustration:{value:0}
  });
  outputMaterial.onBeforeCompile = shader => {

    shader.fragmentShader = shader.fragmentShader
      .replace('void main() {', GRADE_DECLARATIONS + CONTACT_SHADER + RIVER_REFLECTION + BRUSH_SHADER + '\nvoid main() {')
      .replace('gl_FragColor = texture2D( tDiffuse, vUv );', `
        gl_FragColor = texture2D( tDiffuse, vUv );
        vec4 surface=texture2D(uSurface,vUv);
        if(surface.a>0.0){
          gl_FragColor.rgb=reflectRiver(gl_FragColor.rgb,surface.a-0.5);
        }
        // The editor canvas is opaque. Neither coverage from distant grass
        // nor the river marker belongs in exported images.
        gl_FragColor.a=1.0;
        if(uIllustration>0.0)gl_FragColor.rgb=brushColour(gl_FragColor.rgb);
        if(uContactShade>0.0)gl_FragColor.rgb*=contactShade(vUv,normalize(surface.rgb*2.0-1.0));
      ` + GRADE_BODY)
      .replace(/}\s*$/,GARDEN_GRADE+'\n}');
  };
  composer.addPass(output);
  const grade = {
    get uniforms() { return outputMaterial.uniforms; },
    get enabled() { return true; },
    set enabled(value) {
      const u = outputMaterial.uniforms;
      u.uSaturation.value = value ? 0.99 : 1.0;
      u.uContrast.value = value ? 1.055 : 1.0;
      u.uLift.value = value ? .010 : 0;
      u.uSplit.value = value ? .015 : 0;
      u.uVignette.value = value ? .85 : 0;
    }
  };
  const current = size.clone();
  let contentCulling=true,aoSkipped=false;

  return {
    composer,beauty,surface,temporal,mirror,stages:{beauty,mirror,surface,ao,bloom,temporal,output},
    grade,
    ao,
    bloom,
    get samples() { return composer.renderTarget1.samples; },
    configure(v) {
      temporal.configure(v.temporalAA);mirror.configure(v);
      uniforms.uRiverReflection.value=v.waterReflection;
      uniforms.uContactShade.value=v.contactShade;
      uniforms.uIllustration.value=v.illustration;
      ao.enabled=v.ao;ao.blendIntensity=v.aoIntensity;ao.maxDistance=v.aoDistance;
      ao.updateGtaoMaterial({radius:v.aoRadius,samples:v.aoSamples});
      const scale=v.aoScale/100;
      if(scale!==aoScale){aoScale=scale;ao.setSize(Math.max(1,Math.round(current.x*aoScale)),Math.max(1,Math.round(current.y*aoScale)));}
      bloom.enabled=v.bloom;bloom.strength=v.bloomStrength;bloom.radius=v.bloomRadius;bloom.threshold=v.bloomThreshold;
      const effectiveSamples=Math.min(v.antialias,renderer.capabilities.maxSamples);
      for(const target of [composer.renderTarget1,composer.renderTarget2])if(target.samples!==effectiveSamples){target.samples=effectiveSamples;target.dispose();}
      for(const [key,uniform] of Object.entries({saturation:'uSaturation',warmth:'uWarmth',greenShift:'uGreenShift',contrast:'uContrast',lift:'uLift',gamma:'uGamma',split:'uSplit',vignette:'uVignette'}))outputMaterial.uniforms[uniform].value=v[key];
    },
    setBlend(value) { ao.blendIntensity = value; },
    // The editor resizes the canvas from its own observer, so the composer just
    // follows whatever drawing buffer the renderer ended up with.
    syncSize() {
      const next = renderer.getDrawingBufferSize(new T.Vector2());
      if (next.x === current.x && next.y === current.y) return false;
      current.copy(next);
      composer.setPixelRatio(renderer.getPixelRatio());
      composer.setSize(next.x / renderer.getPixelRatio(), next.y / renderer.getPixelRatio());
      // Composer resizes all stages to full resolution. Restore the requested AO size.
      ao.setSize(Math.max(1, Math.round(next.x * aoScale)), Math.max(1, Math.round(next.y * aoScale)));
      return true;
    },
    setContentCulling(value) { contentCulling=Boolean(value); },
    get aoSkipped() { return aoSkipped; },
    render() {
      if(camera.matrixWorldAutoUpdate)camera.updateWorldMatrix(true,false);
      uniforms.uViewUp.value.set(0,1,0).transformDirection(camera.matrixWorldInverse);
      uniforms.uBeautyDepth.value=composer.readBuffer.depthTexture;
      uniforms.uProjectionScale.value.set(1/camera.projectionMatrix.elements[0],1/camera.projectionMatrix.elements[5]);
      uniforms.uTexel.value.set(1/current.x,1/current.y);
      uniforms.uClip.value.set(camera.near,camera.far);
      uniforms.uPerspective.value=Number(Boolean(camera.isPerspectiveCamera));
      bindAO(uniforms.uBeautyDepth.value);
      const enabled=ao.enabled;
      const content=enabled&&(!contentCulling||hasAOContent(scene,camera,ao.maxDistance));
      aoSkipped=Boolean(enabled&&contentCulling&&!content);
      if(aoSkipped)ao.enabled=false;
      temporal.begin();
      try{composer.render();}finally{
        temporal.end();
        ao.enabled=enabled;
      }
    },
    dispose() {
      ao.dispose();ao.gtaoMaterial.dispose();ao.blendMaterial.dispose();
      mirror.dispose();surface.dispose();bloom.dispose();temporal.dispose();output.dispose();
      composer.dispose();
    }
  };
}
