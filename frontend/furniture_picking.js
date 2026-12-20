import * as T from 'three';

// Pick the logical furniture once, even when its render meshes live in instance
// batches. Cheap world bounds reject owners before any triangle intersections.
// Source meshes keep the exact geometry, material sides and placement normals.
export class FurniturePicking {
  constructor(){this.topology=0;this.version=0;this.group=null;this.entries=new Map();this.point=new T.Vector3();this.metrics={owners:0,candidates:0,tested:0};}
  clear(){this.topology++;this.version++;this.group=null;this.entries.clear();this.drawOwners=null;}
  // A fully instanced owner only has hidden source meshes. Skip those static
  // subtrees in all passes without detaching them or changing picking order.
  withDrawOwners(draw){
    const group=this.group;
    if(!group?.worldMatricesFrozen)return draw();
    const all=group.children;
    if(this.drawTopology!==this.topology){
      this.drawOwners=all.filter(owner=>!this.entries.get(owner)?.fullyBatched);
      this.drawTopology=this.topology;
    }
    if(all===this.drawOwners||all.length===this.drawOwners.length)return draw();
    group.children=this.drawOwners;
    try{return draw();}finally{group.children=all;}
  }
  rebuild(group,ownerIndex=new Map()){
    this.clear();this.group=group;group.updateWorldMatrix(true,true);
    this.rebuildOwners(group.children,ownerIndex);
  }
  // Recreate only entries whose meshes or batching membership changed.
  rebuildOwners(owners,ownerIndex=new Map()){
    if(!this.group)return;
    this.topology++;
    const updated=[];
    for(const owner of owners){
      if(owner.parent!==this.group){this.entries.delete(owner);continue;}
      const batched=new Set((ownerIndex.get(owner)??[]).filter(({item})=>item.visible).map(({item})=>item.mesh));
      const meshes=[];
      let fullyBatched=batched.size>0;
      owner.traverse(mesh=>{
        if((mesh.isMesh&&!batched.has(mesh))||mesh.isLine||mesh.isPoints||mesh.isLight||mesh.isSprite||
           mesh.isLOD||mesh.userData.surfaceDecorations||mesh.userData.surfaceGrass)fullyBatched=false;
        // Grass tiles explicitly disable raycasting and arrive asynchronously.
        if(mesh.isMesh&&!mesh.userData.isHomeGrass&&(mesh.visible||batched.has(mesh)))meshes.push(mesh);
      });
      this.entries.set(owner,{owner,meshes,batched,fullyBatched,bounds:new T.Box3(),lodSphere:new T.Sphere()});updated.push(owner);
    }
    this.updateOwners(updated);
  }
  updateOwners(owners){
    this.version++;
    const box=new T.Box3();
    for(const owner of owners){
      const entry=this.entries.get(owner);if(!entry)continue;
      owner.updateWorldMatrix(true,true);entry.bounds.makeEmpty();
      for(const mesh of entry.meshes){
        if(mesh.isInstancedMesh||mesh.isSkinnedMesh){
          if(!mesh.boundingBox)mesh.computeBoundingBox();
          box.copy(mesh.boundingBox);
        }else{
          if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
          box.copy(mesh.geometry.boundingBox);
        }
        entry.bounds.union(box.applyMatrix4(mesh.matrixWorld));
      }
      entry.bounds.getBoundingSphere(entry.lodSphere);
    }
  }
  overlapping(bounds,out){
    out.length=0;
    for(const entry of this.entries.values()){
      if(entry.bounds.intersectsBox(bounds))out.push(entry);
    }
    return out;
  }
  intersect(raycaster,accept=()=>true,entries=this.entries.values(),acceptMesh=null,raycastMesh=null){
    const candidates=[],origin=raycaster.ray.origin;
    this.metrics={owners:this.entries.size,candidates:0,tested:0};
    if(!this.group?.visible)return null;
    for(const entry of entries){
      if(entry.owner.parent!==this.group||!entry.owner.visible||entry.bounds.isEmpty())continue;
      const inside=entry.bounds.containsPoint(origin);
      if(!inside&&!raycaster.ray.intersectBox(entry.bounds,this.point))continue;
      const distance=inside?0:origin.distanceTo(this.point);
      if(distance<=raycaster.far)candidates.push({entry,distance});
    }
    candidates.sort((a,b)=>a.distance-b.distance);this.metrics.candidates=candidates.length;
    let nearest=null;
    for(const {entry,distance} of candidates){
      if(nearest&&distance>nearest.distance)break;
      this.metrics.tested++;
      const hits=[];
      for(const mesh of entry.meshes){
        if((!mesh.visible&&!entry.batched.has(mesh))||(acceptMesh&&!acceptMesh(mesh)))continue;
        let shown=true;
        for(let p=mesh.parent;p&&p!==this.group;p=p.parent)if(!p.visible){shown=false;break;}
        if(!shown)continue;
        if(raycastMesh)raycastMesh(mesh,raycaster,hits);
        else raycaster.intersectObject(mesh,false,hits);
      }
      hits.sort((a,b)=>a.distance-b.distance);
      for(const hit of hits){
        if(nearest&&hit.distance>=nearest.distance)break;
        if(accept(hit,entry.owner)){nearest=hit;nearest.owner=entry.owner;break;}
      }
    }
    return nearest;
  }
}
