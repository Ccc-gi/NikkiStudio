import * as T from 'three';
import {prepareFoliageForm} from './foliage_form.js';

// Geometry ownership stays outside userData (Object3D.clone serializes it).
const families=new WeakMap(),point=new T.Vector3();
const viewportScales=new WeakMap();
export let nativeLodRevision=0;

// Limit the projected diameter in CSS pixels AND as a fraction of the short
// edge. Render-resolution scaling must not change detail in the same view.
export function setLodViewport(camera,width,height){
  if(width>0&&height>0)viewportScales.set(camera,height*Math.max(1,720/Math.min(width,height)));
}
export function lodViewportScale(camera){return viewportScales.get(camera)??720;}
export const nativeLodSettings={enabled:true,pixels:120};
export function configureNativeLod(values){nativeLodSettings.enabled=values.nativeLod??true;nativeLodSettings.pixels=values.lodPixels??120;}
export function isNativeLowerGeometry(geometry){
  const family=families.get(geometry);return Boolean(family&&family[0]!==geometry);
}
export function nativeLevels(geometry){
  const levels=families.get(geometry);if(!levels)return [geometry];
  const base=levels[0];
  // Materials can finish after the optional LOD export. Mirror the editor's
  // AO UV alias when it is added to the shared source geometry later.
  if(base.attributes.uv1===base.attributes.uv&&base.attributes.uv)for(const member of levels.slice(1))if(member.attributes.uv&&member.attributes.uv1!==member.attributes.uv)member.setAttribute('uv1',member.attributes.uv);
  if(base.hasAttribute('foliageForm'))for(let i=1;i<levels.length;i++)prepareFoliageForm(levels[i],base);
  return levels;
}
const meshes=root=>{const result=[];root.traverse(o=>{if(o.isMesh)result.push(o);});return result;};
const names=mesh=>(Array.isArray(mesh.material)?mesh.material:[mesh.material]).map(m=>m.name);
const triangles=geometry=>(geometry.index?.count??geometry.attributes.position.count)/3;

// Reject incompatible layouts rather than guessing which dye/material belongs
// on a different primitive. Native LOD geometry is transformed into base space.
export function registerNativeLevel(baseRoot,levelRoot){
  baseRoot.updateWorldMatrix(true,true);levelRoot.updateWorldMatrix(true,true);
  const base=meshes(baseRoot),lower=meshes(levelRoot),staged=[];
  const reject=()=>{for(const item of staged)item.geometry.dispose();return false;};
  if(!base.length||base.length!==lower.length)return false;
  if(lower.reduce((n,m)=>n+triangles(m.geometry),0)>=base.reduce((n,m)=>n+triangles(nativeLevels(m.geometry).at(-1)),0))return false;
  for(let i=0;i<base.length;i++){
    const source=base[i],next=lower[i];
    if(source.isSkinnedMesh||next.isSkinnedMesh||source.morphTargetInfluences||next.morphTargetInfluences
      ||JSON.stringify(names(source))!==JSON.stringify(names(next)))return reject();
    for(const [name,attribute] of Object.entries(source.geometry.attributes)){
      if(name==='foliageForm')continue; // derived in base space after the LOD transform
      if(name==='uv1'&&attribute===source.geometry.attributes.uv&&next.geometry.attributes.uv)continue;
      if(!next.geometry.attributes[name]||next.geometry.attributes[name].itemSize!==attribute.itemSize)return reject();
    }
    const levels=nativeLevels(source.geometry);
    if(next.geometry.groups.some(g=>g.materialIndex>=names(source).length))return reject();
    const geometry=next.geometry.clone().applyMatrix4(new T.Matrix4().copy(source.matrixWorld).invert().multiply(next.matrixWorld));
    geometry.computeBoundingBox();geometry.computeBoundingSphere();
    // A bad conversion must never change an object's footprint substantially.
    if(!source.geometry.boundingBox)source.geometry.computeBoundingBox();
    const box=source.geometry.boundingBox.clone(),size=box.getSize(new T.Vector3()).length();
    if(!box.expandByScalar(Math.max(.03,size*.05)).containsBox(geometry.boundingBox)){geometry.dispose();return reject();}
    if(source.geometry.attributes.uv1&&!geometry.attributes.uv1&&geometry.attributes.uv)geometry.setAttribute('uv1',geometry.attributes.uv);
    if(source.geometry.hasAttribute('foliageForm'))prepareFoliageForm(geometry,source.geometry);
    staged.push({source,geometry,levels});
  }
  for(const {geometry,levels} of staged){const next=[...levels,geometry];for(const member of next)families.set(member,next);}
  nativeLodRevision++;
  return true;
}

export function chooseNativeLevel(sphere,camera,count,previous=0){
  if(!nativeLodSettings.enabled||count<2)return 0;
  point.copy(sphere.center).applyMatrix4(camera.matrixWorldInverse);
  const depth=-point.z;
  if(depth-sphere.radius<=camera.near)return 0;
  const scale=lodViewportScale(camera)*camera.projectionMatrix.elements[5];
  // The near side and off-axis extent give a conservative diameter at the
  // screen edge (including a first-person camera grazing a large object).
  const pixels=camera.isOrthographicCamera?sphere.radius*scale:
    sphere.radius*scale*Math.hypot(1,Math.max(Math.abs(point.x),Math.abs(point.y))/depth)/(depth-sphere.radius);
  let level=Math.min(previous,count-1);
  while(level>0&&pixels>=1.1*nativeLodSettings.pixels/2**(level-1))level--;
  while(level<count-1&&pixels<.9*nativeLodSettings.pixels/2**level)level++;
  return level;
}

export class NativeLodAssets {
  constructor({load,onChange=()=>{},fetchDescriptor=path=>fetch(path,{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('LOD '+r.status);return r.json();})}){
    this.load=load;this.onChange=onChange;this.fetchDescriptor=fetchDescriptor;this.pending=[];this.known=new Set();this.roots=new Map();this.loaded=new Map();this.active=false;this.running=0;
    this.metrics={requested:0,ready:0,levels:0,bindings:0,rejected:0,failed:0};
  }
  queue(path,root,{force=false}={}){
    if(!path.startsWith('/asset/')||path.includes('/native-lods-'))return;
    if(!this.roots.has(path))this.roots.set(path,new Set());
    const roots=this.roots.get(path);
    if(!roots.has(root)){roots.add(root);for(const level of this.loaded.get(path)??[])if(registerNativeLevel(root,level)){this.metrics.bindings++;this.onChange();}}
    if(this.known.has(path)||!force&&meshes(root).reduce((n,m)=>n+triangles(m.geometry),0)<800)return;
    this.known.add(path);
    this.pending.push({path,root});this.pump();
  }
  setActive(value){this.active=Boolean(value);this.pump();}
  pump(){
    while(this.active&&this.running<2&&this.pending.length){
      const {path,root}=this.pending.shift();this.running++;this.metrics.requested++;
      this.fetchDescriptor(path.replace('/asset/','/api/model-lods/')).then(async descriptor=>{
        this.loaded.set(path,[]);
        for(const level of descriptor.levels??[]){
          const model=await this.load(level.path);
          this.loaded.get(path).push(model.scene);let accepted=0;
          for(const source of this.roots.get(path))if(registerNativeLevel(source,model.scene))accepted++;
          if(accepted){this.metrics.levels++;this.metrics.bindings+=accepted;this.onChange();}else this.metrics.rejected++;
        }
        this.metrics.ready++;
      }).catch(()=>{this.metrics.failed++;}).finally(()=>{this.running--;this.pump();});
    }
  }
}
