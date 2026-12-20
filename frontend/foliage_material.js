import {foliageLight} from './vegetation_settings.js';
import {clumpUniforms,clumpFieldShader} from './vegetation_clump_field.js';
import * as T from 'three';

// World-space gusts share the grass clock. Only exposed crown vertices sway.
export const crownWind={value:new T.Vector2()};
export function updateCrownWind(time,values){
  crownWind.value.set(time*.001*values.windSpeed,values.wind?values.windStrength:0);
}

// Approximate UE TwoSidedFoliage on the existing leaf cards. Preserve alpha/shadows
// and share the standard light loop so instancing and selection stay compatible.
const FOLIAGE_TINT = `
float foliageTone(vec3 p){
  // Continuous across branches, LODs and the seams of terrain tiles.
  return 0.5+0.26*sin(dot(p.xz,vec2(0.23,0.17)))+0.24*cos(dot(p.xz,vec2(-0.09,0.38)));
}`;

// A blossom is a thin, translucent surface: light comes through it instead of
// bouncing off. Same light loop, bigger transmission and a softer wrap, so a
// flower mass turns warm at the edges when the sun is behind it.
export function applyFoliageShading(material, options){
  const transmission = options?.transmission ?? 0.30;
  const wrapBias = options?.wrapBias ?? 0.40;
  const rimStrength = options?.rimStrength ?? 0.12;
  const canopy=options?.heightOcclusion!==false;
  // A thin leaf may cover an MSAA sample but miss the pixel centre. At
  // grazing angles, extrapolating both weights there can multiply two huge
  // values and send a single bright pixel into every bloom level.
  const varyings='centroid varying float vFoliageTone;\n'+(canopy?'centroid varying vec4 vCrown;\n':'');
  const formVertex=canopy?`
      if(uCrownWind.y>0.0 && -mvPosition.z<65.0){
        float phase=uCrownWind.x*1.6+dot(treePoint.xz,vec2(.42,.31));
        float gust=sin(phase)*.62+sin(phase*2.3+1.7)*.38;
        float strength=foliageForm.w*foliageForm.w*(1.0-smoothstep(22.0,65.0,-mvPosition.z));
        vec3 offset=vec3(gust,.15*gust,.45*cos(phase*.77))*(.022*strength*uCrownWind.y);
        mvPosition.xyz+=mat3(viewMatrix)*offset;
        gl_Position=projectionMatrix*mvPosition;
      }
      vec3 crownNormal=foliageForm.xyz*2.0-1.0;
      #ifdef USE_INSTANCING
        mat3 axes=mat3(instanceMatrix);
        crownNormal=axes*(crownNormal/max(vec3(dot(axes[0],axes[0]),dot(axes[1],axes[1]),dot(axes[2],axes[2])),vec3(0.00001)));
      #endif
      vec3 crownView=normalMatrix*crownNormal;
      vCrown=vec4(crownView/max(length(crownView),0.0001),foliageForm.w);`:'';
  const scatter=options?.blossom?'vec3(1.20,0.80,0.94)':'vec3(1.12,1.08,0.53)';
  const directResponse=canopy?`
        float openSky=crownOpenness();
        float crownFacing=dot(vCrown.xyz,light.direction);
        float sunward=smoothstep(-0.33,0.62,crownFacing);
        float wrapped=clamp((facing+${wrapBias.toFixed(2)})/(1.0+${wrapBias.toFixed(2)}),0.0,1.0);
        // Broad crown lighting ties neighbouring cards together. Leaf normals
        // retain the smaller folds and highlights within that shape.
        float crownDiffuse=mix(0.055,1.02,sunward);
        float diffuse=mix(wrapped,crownDiffuse,0.69)*mix(0.48,1.04,openSky);
        // Thin exposed leaves glow when viewed towards the sun. Sheltered
        // petals retain their pigment and the interior stays legible.
        float backlit=smoothstep(-0.35,0.85,-dot(viewDir,light.direction));
        float grazing=1.0-clamp(dot(normal,viewDir),0.0,1.0);
        float thinEdge=${options?.blossom?'max(petalEdge,smoothstep(0.25,0.88,grazing))':'0.55'};
        float transmission=thinEdge*pow(max(-facing,0.0),1.5)*${transmission.toFixed(2)}*openSky*(0.08+0.92*backlit);
        float rim=pow(1.0-clamp(dot(normal,viewDir),0.0,1.0),3.0)*${rimStrength.toFixed(2)}*openSky*backlit;
        // The broad component follows the crown instead of individual cutouts.
        float through=backlit*openSky*smoothstep(-0.65,0.6,crownFacing);
        vec3 response=vec3(diffuse+rim)+${scatter}*(transmission+0.16*through);`:`
        float wrap=clamp((facing+${wrapBias.toFixed(2)})/1.55,0.0,1.0);
        float transmission=pow(max(-facing,0.0),1.6)*${transmission.toFixed(2)};
        float rim=pow(1.0-clamp(dot(normal,viewDir),0.0,1.0),2.6)*${rimStrength.toFixed(2)};
        vec3 response=vec3(wrap+transmission+rim);`;
  // Petals read muddy once the grade pulls the greens down; a small chroma
  // stretch keeps a pink hydrangea pink instead of dusty grey-pink.
  const blossomBoost = options?.blossom
    ? '\n      { float luma=dot(diffuseColor.rgb,vec3(0.299,0.587,0.114));\n        diffuseColor.rgb=mix(vec3(luma),diffuseColor.rgb,1.18)*1.03; }'
    : '';
  material.side=T.DoubleSide;
  material.roughness=canopy?(options?.blossom ? .84 : .64):1;
  material.metalness=0;
  // Alpha-to-coverage lets bright background samples leak through the many
  // overlapping cutout leaf cards, producing pale speckles and fringes. Keep
  // the original alpha test and ordinary multisample edge antialiasing instead.
  material.alphaToCoverage=false;
  // The exported alpha test (0.33) throws away every soft-edged leaf, which leaves
  // the canopy gauzy enough to read the branches straight through it. Keeping a
  // little more of each card fills the crown in without turning into halo soup.
  material.alphaTest=Math.min(material.alphaTest||0,0.2);
  material.userData.foliage=true;
  material.userData.canopyShading=canopy;
  material.onBeforeCompile=shader=>{
    if(canopy)Object.assign(shader.uniforms??={},{uCrownWind:crownWind,uFoliageLight:foliageLight});
    // World position, so neighbouring trees differ in hue instead of every crown
    // in the garden sharing one flat green.
    shader.vertexShader=varyings+(canopy?'uniform vec2 uCrownWind; attribute vec4 foliageForm;\n':'')+FOLIAGE_TINT+'\n'+shader.vertexShader.replace('#include <project_vertex>',`#include <project_vertex>
      vec4 foliageVertex=vec4(transformed,1.0);
      #ifdef USE_INSTANCING
      foliageVertex=instanceMatrix*foliageVertex;
      #endif
      vec3 treePoint=(modelMatrix*foliageVertex).xyz;
      vFoliageTone=foliageTone(treePoint);
      ${formVertex}`);
    shader.fragmentShader=varyings+(canopy?`
      uniform float uFoliageLight;
      float crownOpenness(){return clamp(vCrown.w,0.0,1.0);}
    `:'')+shader.fragmentShader;
    shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>',`#include <map_fragment>
      diffuseColor.rgb*=mix(vec3(0.90,0.99,1.02),vec3(1.10,1.03,0.86),clamp(vFoliageTone,0.0,1.0));
      ${blossomBoost}`);
    if(options?.blossom){
      shader.fragmentShader='float petalEdge;\n'+shader.fragmentShader.replace('#include <alphatest_fragment>',`
// A petal seen face-on still has a thin, partially covered texture edge.
      petalEdge=max(1.0-smoothstep(0.22,0.86,diffuseColor.a),min(fwidth(diffuseColor.a),1.0));
      #include <alphatest_fragment>`);
    }
    shader.fragmentShader=shader.fragmentShader.replace('#include <lights_physical_pars_fragment>',`
      #include <lights_physical_pars_fragment>
      void RE_Foliage(const in IncidentLight light, const in vec3 position,
        const in vec3 normal, const in vec3 viewDir, const in vec3 clearcoatNormal,
        const in PhysicalMaterial material, inout ReflectedLight reflected) {
        float facing=dot(normal,light.direction);
        #ifdef PHYSICAL
          RE_Direct_Physical(light,position,normal,viewDir,clearcoatNormal,material,reflected);
        #else
          // Rough dielectric leaves retain their GGX highlight. The full
          // physical model also samples the energy-compensation LUT per light.
          reflected.directSpecular+=max(facing,0.0)*light.color*BRDF_GGX(light.direction,viewDir,normal,material);
        #endif
        ${directResponse}
        #ifdef PHYSICAL
          response-=max(facing,0.0); // standard diffuse already accumulated above
        #endif
        reflected.directDiffuse+=light.color*BRDF_Lambert(material.diffuseColor)*response;
      }
      #undef RE_Direct
      #define RE_Direct RE_Foliage
    `).replace('#include <lights_physical_fragment>',`
      #include <lights_physical_fragment>
      material.specularColor*=${canopy?(options?.blossom?'0.26':'mix(0.17,0.78,crownOpenness())'):'0.3'};
      ${canopy?'material.roughness=clamp(material.roughness,'+(options?.blossom?'0.70':'0.43')+',1.0);':''}
    `);
    if(canopy)shader.fragmentShader=shader.fragmentShader.replace('#include <aomap_fragment>',`#include <aomap_fragment>
      reflectedLight.indirectDiffuse*=mix(vec3(0.50,0.62,0.80),vec3(1.0),crownOpenness());
      // Mixed cards contain both flowers and leaves. Estimate the pigment per
      // texel and tint the shadowed and sunlit lobes separately, once per pixel.
      if(uFoliageLight>0.0){
        vec3 pigment=diffuseColor.rgb;
        float green=smoothstep(.0,.065,pigment.g-max(pigment.r,pigment.b));
        float pink=(1.0-green)*smoothstep(.08,.38,pigment.r)*smoothstep(-.085,.02,pigment.b-pigment.g);
        float violet=smoothstep(.03,.25,pigment.b-pigment.g)*(1.0-green);
        float sky=smoothstep(.12,.9,crownOpenness());
        vec3 leafGlow=vec3(.68,.38,-.08)*green;
        vec3 flowerGlow=vec3(.51,-.10,.10)*pink+vec3(.65,.18,.12)*violet;
        reflectedLight.directDiffuse*=1.0+uFoliageLight*sky*(leafGlow+flowerGlow);
        reflectedLight.indirectDiffuse*=1.0+uFoliageLight*(vec3(1.29,.07,.12)*pink+vec3(1.7,.42,.11)*violet);
      }`);
  };
  material.customProgramCacheKey=()=> `nikki-foliage-cutout-v12:${transmission}:${wrapBias}:${rimStrength}:${blossomBoost?'b':'-'}:${canopy?'crown':'grass'}`;
  material.needsUpdate=true;
  return material;
}

export function preserveMaterialShader(original,clone){
  clone.onBeforeCompile=original.onBeforeCompile;
  clone.customProgramCacheKey=original.customProgramCacheKey;
  return clone;
}

// Ground-cover carpets are one flat card with an up-facing normal, so the whole
// patch is lit by the sky and reads as spilled paint. World-space noise breaks
// it into clumps without needing extra geometry.
export function applyCarpetNoise(material, {scale = 1.6, amount = .40} = {}) {
  const prior=material.onBeforeCompile,priorKey=material.customProgramCacheKey.bind(material);
  material.onBeforeCompile=(shader,renderer)=>{
    prior.call(material,shader,renderer);
    Object.assign(shader.uniforms,clumpUniforms(renderer,scale));
    shader.vertexShader='varying vec2 cnWorld;\n'+shader.vertexShader.replace('#include <project_vertex>', `#include <project_vertex>
      vec4 cnVertex=vec4(transformed,1.0);
      #ifdef USE_INSTANCING
        cnVertex=instanceMatrix*cnVertex;
      #endif
      cnWorld=(modelMatrix*cnVertex).xz;
    `);
    shader.fragmentShader='varying vec2 cnWorld;\n'+clumpFieldShader(scale)+`
uniform sampler2D cnTile;
uniform vec3 cnRegion;
`+shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
      vec2 cnUv=(cnWorld-cnRegion.xy)*cnRegion.z;
      float cnValue;
      if(cnRegion.z>0.0 && all(greaterThanEqual(cnUv,vec2(.001))) && all(lessThanEqual(cnUv,vec2(.999)))){
        cnValue=texture2D(cnTile,cnUv).r;
      }else{
        cnValue=cnField(cnWorld);
      }
      diffuseColor.rgb*=mix(1.0-${amount.toFixed(2)},1.0+${(amount*.40).toFixed(2)},cnValue);
    `);
  };
  material.customProgramCacheKey=()=>priorKey()+'|clump-field-v1:'+scale+':'+amount;
  material.needsUpdate=true;
  return material;
}
