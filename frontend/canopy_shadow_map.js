import * as T from 'three';

// A baked canopy-shadow mask for the lawn.
//
// Screen-space AO cannot see the cut-out foliage (with an override material each
// leaf quad becomes a solid slab), and proxy occluders behind the canopies smear
// grey blobs on the sky, because AO assumes the prepass geometry is the geometry
// the camera sees. Baking the footprints into a texture sidesteps both: the lawn
// gets a soft dark pool under every tree, and nothing has to render twice.
export const canopyShadowUniform = {value: null};
export const canopyBoundsUniform = {value: new T.Vector4(0, 0, 1, 4)};

function collectCutouts(root,meshes){
  root.traverse(object=>{
    if(!object.isMesh||!(object.userData.cullingSourceVisible??object.visible)||!object.geometry)return;
    if(object.userData.isHomeGrass||object.userData.nativeLodRender)return;
    const materials=Array.isArray(object.material)?object.material:[object.material];
    if(materials.some(m=>m?.alphaTest>0))meshes.add(object);
  });
}

export function bakeCanopyShadow(scene,options){
  const meshes=new Set();
  collectCutouts(scene,meshes);
  return bakeCutouts(meshes,options);
}

// Record logical cutouts before instancing hides their source meshes. A
// placement or undo can then update one mask for the whole edit, without
// replacing every other tree's shadow with that of the last item placed.
export class FurnitureCanopies {
  sources=new Set();
  count=0;
  constructor(environment){this.environment=environment;}
  rebuild(root){
    this.sources.clear();
    collectCutouts(root,this.sources);
    this.bake();
  }
  edit(added,removed){
    const before=this.sources.size;
    for(const owner of removed)owner.traverse(mesh=>this.sources.delete(mesh));
    const kept=this.sources.size;
    for(const owner of added){
      const size=this.sources.size;
      collectCutouts(owner,this.sources);
      if(size!==this.sources.size)owner.updateWorldMatrix(true,true);
    }
    if(before!==kept||kept!==this.sources.size)this.bake();
  }
  moved(owners){
    let changed=false;
    for(const owner of owners)owner.traverse(mesh=>{if(this.sources.has(mesh))changed=true;});
    if(changed)this.bake();
  }
  bake(){
    const previous=this.count;
    this.count=bakeCutouts(this.sources);
    if(previous&&!this.count)bakeCanopyShadow(this.environment);
  }
}

function bakeCutouts(meshes,{size = 1024, minHeight = 2.0, pad = 10, maxRadius = 13} = {}) {
  const box = new T.Box3();
  const meshBox = new T.Box3();
  const canopies = [];
  meshes.forEach(object => {
    meshBox.setFromObject(object);
    if (meshBox.isEmpty()) return;
    const height = meshBox.max.y - meshBox.min.y;
    if (height < minHeight) return;
    box.union(meshBox);
    const radius = Math.max(meshBox.max.x - meshBox.min.x, meshBox.max.z - meshBox.min.z) * 0.62;
    // A merged/instanced foliage mesh can span the whole island; its footprint is
    // not a canopy and a disc that size would shade half the lawn.
    if (radius > maxRadius) return;
    canopies.push({
      x: (meshBox.min.x + meshBox.max.x) * 0.5,
      z: (meshBox.min.z + meshBox.max.z) * 0.5,
      r: radius
    });
  });
  if (!canopies.length) return 0;
  const minX = box.min.x - pad;
  const minZ = box.min.z - pad;
  const span = Math.max(box.max.x - box.min.x + pad * 2, box.max.z - box.min.z + pad * 2);
  const canvas = globalThis.document.createElement('canvas');
  canvas.width = canvas.height = size;
  const context = canvas.getContext('2d');
  context.fillStyle = '#000';
  context.fillRect(0, 0, size, size);
  context.filter = 'blur(9px)';
  for (const c of canopies) {
    const cx = ((c.x - minX) / span) * size;
    const cz = ((c.z - minZ) / span) * size;
    const radius = Math.max(6, (c.r / span) * size);
    const gradient = context.createRadialGradient(cx, cz, 0, cx, cz, radius);
    gradient.addColorStop(0, 'rgba(255,255,255,0.92)');
    gradient.addColorStop(0.55, 'rgba(255,255,255,0.48)');
    gradient.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(cx, cz, radius, 0, Math.PI * 2);
    context.fill();
  }
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.NoColorSpace;
  texture.needsUpdate = true;
  canopyShadowUniform.value?.dispose?.();
  canopyShadowUniform.value = texture;
  canopyBoundsUniform.value.set(minX, minZ, span, canopies.length);
  return canopies.length;
}
