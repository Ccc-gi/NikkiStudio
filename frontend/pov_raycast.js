import * as T from 'three';

// Movement rays are short. Reject groups of nearby source triangles before
// asking Three for precise hits, preserving its material sides and face normals.
const LEAF = 32 * 3, FANOUT = 8;
const versionOf=attribute=>attribute?.data?.version??attribute?.version;
function triangleTree(geometry,position) {
  const count=geometry.index?.count??position.count, vertex=new T.Vector3();
  let level=[];
  for(let start=0;start<count;start+=LEAF){
    const end=Math.min(start+LEAF,count),box=new T.Box3();
    for(let i=start;i<end;i++){
      const index=geometry.index?geometry.index.getX(i):i;
      box.expandByPoint(vertex.fromBufferAttribute(position,index));
    }
    level.push({start,end,box});
  }
  while(level.length>1){
    const next=[];
    for(let i=0;i<level.length;i+=FANOUT){
      const children=level.slice(i,i+FANOUT),box=new T.Box3();
      for(const child of children)box.union(child.box);
      next.push({box,children});
    }
    level=next;
  }
  return level[0];
}

function samePose(mesh,shape){
  if(!mesh.isSkinnedMesh)return true;
  const bones=mesh.skeleton.bones;
  return shape.skeleton===mesh.skeleton && shape.bind.equals(mesh.bindMatrix) &&
    shape.inverseBind.equals(mesh.bindMatrixInverse) &&
    bones.every((bone,i)=>shape.bones[i]?.equals(bone.matrixWorld));
}

function makeShape(mesh){
  const source=mesh.geometry,geometry=new T.BufferGeometry();
  let position=source.attributes.position;
  if(mesh.isSkinnedMesh){
    const posed=new Float32Array(position.count*3),vertex=new T.Vector3();
    for(let i=0;i<position.count;i++)mesh.getVertexPosition(i,vertex).toArray(posed,i*3);
    position=new T.BufferAttribute(posed,3);
  }
  geometry.setAttribute('position',position);
  geometry.setIndex(source.index);
  geometry.groups=source.groups;
  const tree=triangleTree(geometry,position);
  const shape={tree,proxy:new T.Mesh(geometry,mesh.material),source,position:source.attributes.position,
    index:source.index,pVersion:versionOf(source.attributes.position),iVersion:versionOf(source.index)};
  if(mesh.isSkinnedMesh)Object.assign(shape,{skeleton:mesh.skeleton,bind:mesh.bindMatrix.clone(),
    inverseBind:mesh.bindMatrixInverse.clone(),bones:mesh.skeleton.bones.map(b=>b.matrixWorld.clone())});
  if(tree){
    geometry.boundingBox=tree.box;
    geometry.boundingSphere=tree.box.getBoundingSphere(new T.Sphere());
  }
  return shape;
}

export function createPovRaycast(){
  const shapes=new WeakMap(),inverse=new T.Matrix4(),localRay=new T.Ray(),hit=new T.Vector3(),end=new T.Vector3();
  return (mesh,ray,hits)=>{
    const source=mesh.geometry;
    if(!mesh.layers.test(ray.layers))return;
    if(mesh.isInstancedMesh||mesh.morphTargetInfluences?.length||mesh.raycast!==(mesh.isSkinnedMesh?T.SkinnedMesh.prototype.raycast:T.Mesh.prototype.raycast)){
      ray.intersectObject(mesh,false,hits);return;
    }
    inverse.copy(mesh.matrixWorld).invert();
    localRay.copy(ray.ray).applyMatrix4(inverse);
    const farSq=Number.isFinite(ray.far)?localRay.origin.distanceToSquared(ray.ray.at(ray.far,end).applyMatrix4(inverse)):Infinity;
    const reaches=box=>box.containsPoint(localRay.origin)||
      (localRay.intersectBox(box,hit)!==null&&hit.distanceToSquared(localRay.origin)<=farSq+1e-9);
    // Reuse the same per-mesh bounds as the native raycast. A large multipart
    // owner's box can include dozens of meshes nowhere near the current probe.
    if(mesh.isSkinnedMesh){
      if(mesh.boundingBox&&!reaches(mesh.boundingBox))return;
    }else{
      if(!source.boundingBox)source.computeBoundingBox();
      if(!reaches(source.boundingBox))return;
    }
    const key=mesh.isSkinnedMesh?mesh:source;
    let shape=shapes.get(key);
    if(!shape||shape.source!==source||shape.position!==source.attributes.position||shape.index!==source.index||
       shape.pVersion!==versionOf(source.attributes.position)||shape.iVersion!==versionOf(source.index)||!samePose(mesh,shape)){
      shape=makeShape(mesh);shapes.set(key,shape);
    }
    if(!shape.tree)return;
    const {proxy}=shape,range=source.drawRange;
    proxy.geometry.groups=source.groups;
    proxy.material=mesh.material;
    proxy.matrixWorld.copy(mesh.matrixWorld);
    const visit=node=>{
      if(!reaches(node.box))return;
      if(node.children){for(const child of node.children)visit(child);return;}
      const start=Math.max(node.start,range.start),stop=Math.min(node.end,range.start+range.count);
      if(stop<=start)return;
      proxy.geometry.setDrawRange(start,stop-start);
      proxy.raycast(ray,hits);
    };
    const first=hits.length;
    visit(shape.tree);
    for(let i=first;i<hits.length;i++)hits[i].object=mesh;
  };
}
