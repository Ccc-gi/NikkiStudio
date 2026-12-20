import {configureVegetation} from '../frontend/vegetation_settings.js';
import {clumpUniforms,updateClumpFields} from '../frontend/vegetation_clump_field.js';
import assert from 'node:assert/strict';
import * as T from 'three';
import {prepareFoliageForm} from '../frontend/foliage_form.js';
import {registerNativeLevel,nativeLevels} from '../frontend/native_lod.js';
import {applyFoliageShading,applyCarpetNoise} from '../frontend/foliage_material.js';

const material=new T.MeshStandardMaterial({alphaTest:0.33,alphaToCoverage:true});
applyFoliageShading(material);
assert.equal(material.alphaToCoverage,false,'masked foliage must not leak background through alpha coverage');
// The exported cards ship with 0.33, which shaves every soft edge off the leaf
// and lets the crown read as gauze; the shading pass clamps the cutout to 0.2.
assert.equal(material.alphaTest,0.2,'foliage cutout is clamped so leaf edges survive');
assert.equal(material.side,T.DoubleSide,'both sides of leaf cards remain visible');
const shader={
  vertexShader:T.ShaderLib.standard.vertexShader,
  fragmentShader:T.ShaderLib.standard.fragmentShader
};
material.onBeforeCompile(shader);
assert.ok(shader.uniforms.uCrownWind);
configureVegetation({foliageLight:.8});
assert.equal(shader.uniforms.uFoliageLight.value,.8);
configureVegetation({});
assert.equal(shader.uniforms.uFoliageLight.value,0);
assert.match(shader.vertexShader,/treePoint\.xz/);
assert.match(shader.fragmentShader,/RE_Foliage/,'foliage shading remains active');
assert.match(shader.fragmentShader,/rim/,'grazing-angle rim term stays in the light loop');

const soft=new T.MeshStandardMaterial({alphaTest:0.1});
applyFoliageShading(soft);
assert.equal(soft.alphaTest,0.1,'a lower cutout is not raised');
const grass=new T.MeshStandardMaterial({alphaTest:.2});
applyFoliageShading(grass,{heightOcclusion:false,transmission:.38,wrapBias:.55,rimStrength:.30});
const grassShader={vertexShader:T.ShaderLib.standard.vertexShader,fragmentShader:T.ShaderLib.standard.fragmentShader};
grass.onBeforeCompile(grassShader);
assert.notEqual(grass.customProgramCacheKey(),material.customProgramCacheKey(),'grass and tree light responses cannot share the same cached program');
assert.match(grassShader.fragmentShader,/2.6\)\*0.30;/,'grass keeps the original rim response after the rejected experiment');
assert.doesNotMatch(grassShader.fragmentShader,/float foliageHeight=/,'grass does not get tree-height occlusion');
// On a subpixel leaf, MSAA can cover a sample without covering the pixel
// centre. Extrapolating both weights there used to produce screen-wide bloom.
const blossom=new T.MeshStandardMaterial();
applyFoliageShading(blossom,{blossom:true});
const blossomShader={vertexShader:T.ShaderLib.standard.vertexShader,fragmentShader:T.ShaderLib.standard.fragmentShader};
blossom.onBeforeCompile(blossomShader);
for(const program of [shader,blossomShader,grassShader]){
  for(const stage of [program.vertexShader,program.fragmentShader]){
    assert.match(stage,/centroid varying float vFoliageTone;/);
    if(program!==grassShader)assert.match(stage,/centroid varying vec4 vCrown;/);
    else assert.doesNotMatch(stage,/vCrown/);
  }
  assert.match(program.fragmentShader,/clamp\(vFoliageTone,0\.0,1\.0\)/);
  if(program!==grassShader){
    assert.match(program.fragmentShader,/clamp\(vCrown\.w,0\.0,1\.0\)/);
    assert.equal(program.fragmentShader.match(/vCrown\.w/g).length,1,'all light terms use the bounded sky weight');
  }
}
console.log('foliage cutout material ok');

// Stack four layers of cards. The same vertex on the bottom and top should
// receive different skylight whatever elevation the plant is placed at.
const positions=[];
for(let y=0;y<4;y++)for(let x=0;x<4;x++)for(let z=0;z<4;z++){
  positions.push(x,y,z,x+1,y,z,x+1,y,z+1,x,y,z,x+1,y,z+1,x,y,z+1);
}
function cards(data){
  const g=new T.BufferGeometry();
  g.setAttribute('position',new T.Float32BufferAttribute(data,3));
  return new T.Mesh(g,material);
}
for(const prepareFirst of [true,false]){
  const source=cards(positions),lower=cards(positions.slice(0,6*3));
  if(prepareFirst)prepareFoliageForm(source.geometry);
  assert.ok(registerNativeLevel(source,lower));
  prepareFoliageForm(source.geometry);
  const [high,low]=nativeLevels(source.geometry),form=high.attributes.foliageForm;
  assert.equal(form.normalized,true);
  const middle=(1*4+1)*6;
  assert.ok(form.getW(middle+3*16*6)>form.getW(middle)+.2,'upper leaves see more sky');
  assert.ok(form.getX(0)<.5&&form.getZ(0)<.5,'corner faces away from the crown centre');
  assert.equal(low.attributes.foliageForm.getW(0),form.getW(0),'LODs sample the same cover field');
  prepareFoliageForm(high);
  assert.equal(high.attributes.foliageForm,form,'shared instances keep one geometry attribute');
}


const camera=new T.PerspectiveCamera(),outerTarget={},canvas=new EventTarget();
let target=outerTarget,bakes=0;
const renderer={domElement:canvas,getRenderTarget:()=>target,getActiveCubeFace:()=>2,getActiveMipmapLevel:()=>1,
  setRenderTarget(next,face,mip){if(next===outerTarget){assert.equal(face,2);assert.equal(mip,1);}target=next;},
  render(){assert.notEqual(target,outerTarget);bakes++;}};
updateClumpFields(renderer,camera);assert.equal(bakes,0);
const uniforms=clumpUniforms(renderer,2.2);
assert.equal(uniforms,clumpUniforms(renderer,2.2));assert.equal(uniforms.cnRegion.value.z,0);
updateClumpFields(renderer,camera);assert.equal(bakes,1);assert.equal(target,outerTarget);
const texture=uniforms.cnTile.value;
for(const x of [3.5,3.9,3.5,0]){camera.position.x=x;updateClumpFields(renderer,camera);}
assert.equal(bakes,1);
camera.position.x=12;updateClumpFields(renderer,camera);assert.equal(bakes,2);assert.equal(uniforms.cnTile.value,texture);
canvas.dispatchEvent(new Event('webglcontextrestored'));assert.equal(uniforms.cnRegion.value.z,0);
updateClumpFields(renderer,camera);assert.equal(bakes,3);
const foliage=new T.MeshStandardMaterial();applyFoliageShading(foliage);applyCarpetNoise(foliage,{scale:2.2});
const compiled={vertexShader:T.ShaderLib.standard.vertexShader,fragmentShader:T.ShaderLib.standard.fragmentShader,uniforms:{}};
foliage.onBeforeCompile(compiled,renderer);
assert.equal(compiled.uniforms.cnRegion,uniforms.cnRegion);
assert.match(compiled.fragmentShader,/cnValue=cnField\(cnWorld\)/);
assert.match(compiled.fragmentShader,/#include <alphatest_fragment>/);
