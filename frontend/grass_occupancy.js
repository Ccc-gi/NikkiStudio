import * as T from 'three';

// Contact geometry, not a furniture bounding rectangle. A thin slice catches
// legs/trunks/solid bases, while tops of tables and floating props leave grass.
export const CONTACT_CELL=.25, CONTACT_HEIGHT=.18;
const key=(x,z)=>x+','+z;
const cell=v=>Math.floor(v/CONTACT_CELL);
const vertexPlans=new WeakMap();

// Normal/UV seams duplicate positions in imported meshes. The contact test
// only needs position: transform and sample each distinct vertex once, sharing
// this topology across all furniture clones without approximating geometry.
function* contactVertices(geometry){
  const position=geometry.attributes.position,version=position.version??position.data?.version??0;
  const previous=vertexPlans.get(geometry);
  if(previous?.position===position&&previous.version===version)return previous;
  const ids=new Uint32Array(position.count),sources=[],seen=new Map();
  for(let i=0;i<position.count;i++){
    const key=position.getX(i)+','+position.getY(i)+','+position.getZ(i);
    let id=seen.get(key);if(id===undefined){id=sources.length;seen.set(key,id);sources.push(i);}ids[i]=id;
    if(i%256===255)yield;
  }
  const plan={position,version,ids,sources};vertexPlans.set(geometry,plan);return plan;
}

function clip(points,height,above){
  const out=[];
  for(let i=0;i<points.length;i++){
    const a=points[i],b=points[(i+1)%points.length];
    const inside=p=>above?p.h>=height:p.h<=height;
    if(inside(a))out.push(a);
    if(inside(a)!==inside(b)){
      const t=(height-a.h)/(b.h-a.h);
      out.push({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t,h:height});
    }
  }
  return out;
}

function insidePolygon(x,z,points){
  let inside=false;
  for(let i=0,j=points.length-1;i<points.length;j=i++){
    const a=points[i],b=points[j];
    if((a.z>z)!==(b.z>z)&&x<(b.x-a.x)*(z-a.z)/(b.z-a.z)+a.x)inside=!inside;
    const dx=b.x-a.x,dz=b.z-a.z,t=T.MathUtils.clamp(((x-a.x)*dx+(z-a.z)*dz)/(dx*dx+dz*dz||1),0,1);
    if(Math.hypot(x-a.x-t*dx,z-a.z-t*dz)<.1)return true;
  }
  return inside;
}

function addSpan(rows,z,start,end){
  if(start>end)return;
  let row=rows.get(z);if(!row)rows.set(z,row=[]);
  row.push([start,end]);
}

// Clipping a triangle leaves a convex polygon. Its intersection with each
// contact row (including the original 10 cm edge clearance) is one interval.
// Bound it conservatively, then use the original predicate at both ends.
function* polygonSpans(rows,polygon){
  const z0=cell(Math.min(...polygon.map(p=>p.z))-.1),z1=cell(Math.max(...polygon.map(p=>p.z))+.1);
  for(let z=z0;z<=z1;z++){
    const y=(z+.5)*CONTACT_CELL;let lo=Infinity,hi=-Infinity;
    for(let i=0;i<polygon.length;i++){
      const a=polygon[i],b=polygon[(i+1)%polygon.length],dz=b.z-a.z,dx=b.x-a.x;
      let t0=0,t1=1;
      if(dz===0){if(Math.abs(y-a.z)>.1)continue;}
      else{const u=(y-.1-a.z)/dz,v=(y+.1-a.z)/dz;t0=Math.max(0,Math.min(u,v));t1=Math.min(1,Math.max(u,v));if(t0>t1)continue;}
      const x0=a.x+dx*t0,x1=a.x+dx*t1;
      lo=Math.min(lo,x0-.1,x1-.1);hi=Math.max(hi,x0+.1,x1+.1);
    }
    if(Number.isFinite(lo)){
      let x0=cell(lo),x1=cell(hi);
      while(x0<=x1&&!insidePolygon((x0+.5)*CONTACT_CELL,y,polygon))x0++;
      while(x1>=x0&&!insidePolygon((x1+.5)*CONTACT_CELL,y,polygon))x1--;
      addSpan(rows,z,x0,x1);
    }
    if((z-z0)%64===63)yield;
  }
}

function mergeSpans(spans){
  spans.sort((a,b)=>a[0]-b[0]||a[1]-b[1]);const merged=[];
  for(const span of spans){const last=merged.at(-1);if(last&&span[0]<=last[1]+1)last[1]=Math.max(last[1],span[1]);else merged.push(span.slice());}
  return merged;
}

export function* contactFootprint(owner,sampleHeight,floorBounds=null){
  owner.updateWorldMatrix(true,true);
  const meshes=[];
  owner.traverse(mesh=>{
    if(!mesh.isMesh||mesh.isInstancedMesh||mesh.userData.surfaceDecorations)return;
    for(let p=mesh;p&&p!==owner;p=p.parent)if(p.userData.surfaceDecorations)return;
    meshes.push(mesh);
  });
  const rows=new Map(),v=new T.Vector3();let work=0;
  const bounds=new T.Box3();
  for(const mesh of meshes){
    if(floorBounds){
      if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
      bounds.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
      // Most roofs, elevated furniture and outlying rocks cannot touch the
      // lawn. Reject them before sampling the floor for every single vertex.
      if(bounds.max.x<floorBounds.min.x||bounds.min.x>floorBounds.max.x||
         bounds.max.z<floorBounds.min.z||bounds.min.z>floorBounds.max.z||
         bounds.max.y<floorBounds.min.y-.08||bounds.min.y>floorBounds.max.y+CONTACT_HEIGHT+.04)continue;
    }
    const position=mesh.geometry.getAttribute('position'),indices=mesh.geometry.index;
    if(!position)continue;
    const plan=yield* contactVertices(mesh.geometry),unique=new Array(plan.sources.length);
    for(let i=0;i<plan.sources.length;i++){
      v.fromBufferAttribute(position,plan.sources[i]).applyMatrix4(mesh.matrixWorld);
      const floor=sampleHeight(v.x,v.z);
      unique[i]={x:v.x,z:v.z,h:floor?v.y-floor.y:Infinity};
      if(++work%128===0)yield;
    }
    const vertices=Array.from(plan.ids,id=>unique[id]);
    const slices=new Map(),count=indices?indices.count:position.count;
    for(let i=0;i+2<count;i+=3){
      if(++work%128===0)yield;
      const tri=[0,1,2].map(k=>vertices[indices?indices.getX(i+k):i+k]);
      if(tri.some(p=>!Number.isFinite(p.h)))continue;
      const min=Math.min(...tri.map(p=>p.h)),max=Math.max(...tri.map(p=>p.h));
      if(min>CONTACT_HEIGHT+.04||max<-.08)continue;
      // Surface projections catch flat slabs and rugs; slicing also fills the
      // interior of closed bases whose underside is below the terrain.
      const polygon=clip(clip(tri,-.08,true),CONTACT_HEIGHT+.04,false);
      if(polygon.length>=3)yield* polygonSpans(rows,polygon);
      const cross=[];
      for(let k=0;k<3;k++){
        const a=tri[k],b=tri[(k+1)%3];
        if((a.h>CONTACT_HEIGHT)===(b.h>CONTACT_HEIGHT))continue;
        const t=(CONTACT_HEIGHT-a.h)/(b.h-a.h);
        cross.push({x:a.x+(b.x-a.x)*t,z:a.z+(b.z-a.z)*t});
      }
      if(cross.length===2){
        const [a,b]=cross;
        for(let z=cell(Math.min(a.z,b.z));z<=cell(Math.max(a.z,b.z));z++){
          const p=(z+.5)*CONTACT_CELL;
          if((a.z>p)===(b.z>p))continue;
          if(!slices.has(z))slices.set(z,[]);
          slices.get(z).push(a.x+(b.x-a.x)*(p-a.z)/(b.z-a.z));
          if(++work%128===0)yield;
        }
      }
      if(++work%128===0)yield;
    }
    for(const [z,cuts] of slices){
      cuts.sort((a,b)=>a-b);
      for(let i=0;i+1<cuts.length;i+=2){
        let x0=cell(cuts[i]),x1=cell(cuts[i+1]);
        if((x0+.5)*CONTACT_CELL<cuts[i])x0++;
        if((x1+.5)*CONTACT_CELL>cuts[i+1])x1--;
        addSpan(rows,z,x0,x1);
        if(++work%128===0)yield;
      }
    }
  }
  // Tufts have width and sway beyond their root. Leave a small clearance so
  // neighbouring blades do not poke through a floor edge or a solid base.
  const expanded=new Map(),padded=new Set();
  for(const [z,spans] of rows){
    for(const [lo,hi] of mergeSpans(spans))for(let dz=-1;dz<=1;dz++)addSpan(expanded,z+dz,lo-1,hi+1);
    if(++work%128===0)yield;
  }
  for(const [z,spans] of expanded)for(const [lo,hi] of mergeSpans(spans))for(let x=lo;x<=hi;x++){
    padded.add(key(x,z));if(++work%128===0)yield;
  }
  return padded;
}

export function createGrassOccupancy(sampleHeight,onDirty=()=>{},{bounds=null,cacheCells=2000000,cacheEntries=4096}={}){
  const occupied=new Map(),owners=new Map(),pending=new Map();let job=null;
  const cache=new Map();let storedCells=0;
  const stats={hits:0,misses:0,transfers:0};
  const attributeIds=new WeakMap();let attributeId=0;
  function attributeKey(attribute){if(!attribute)return '-';if(!attributeIds.has(attribute))attributeIds.set(attribute,++attributeId);return attributeIds.get(attribute)+':'+(attribute.version??attribute.data?.version??0);}
  function signature(owner){
    owner.updateWorldMatrix(true,true);const parts=[];
    owner.traverse(mesh=>{
      if(!mesh.isMesh||mesh.isInstancedMesh)return;
      for(let p=mesh;p;p=p.parent){if(p.userData.surfaceDecorations)return;if(p===owner)break;}
      parts.push(mesh.geometry.uuid,attributeKey(mesh.geometry.attributes.position),attributeKey(mesh.geometry.index),mesh.matrixWorld.elements.join(','));
    });
    return parts.join('|');
  }
  function remember(key,value){
    if(value.size>cacheCells||cacheEntries<1)return;
    cache.set(key,value);storedCells+=value.size;
    while(cache.size>cacheEntries||storedCells>cacheCells){const oldest=cache.keys().next().value;storedCells-=cache.get(oldest).size;cache.delete(oldest);}
  }
  function* replace(owner,footprint,signature,removed){
    const entry=owners.get(owner)??{footprint:new Set(),signature:''};
    owners.set(owner,entry);
    const previous=entry.footprint,changed=new Set();let work=0;
    for(const k of previous)if(!footprint.has(k)){
      const count=occupied.get(k)-1;
      if(count)occupied.set(k,count);else{occupied.delete(k);changed.add(k);}
      previous.delete(k);
      if(++work%128===0){if(changed.size)onDirty(changed);changed.clear();yield;}
    }
    for(const k of footprint)if(!previous.has(k)){
      const count=occupied.get(k)??0;occupied.set(k,count+1);if(!count)changed.add(k);
      previous.add(k);
      if(++work%128===0){if(changed.size)onDirty(changed);changed.clear();yield;}
    }
    entry.signature=signature;if(removed)owners.delete(owner);
    if(changed.size)onDirty(changed);
  }
  function updateObjects(objects){
    for(const owner of objects){
      if(owner.userData.unmatched)continue;
      const currentSignature=signature(owner);
      if((pending.get(owner)?.signature??owners.get(owner)?.signature)===currentSignature)continue;
      pending.set(owner,{signature:currentSignature});
      if(job?.owner===owner)job=null;
    }
  }
  function removeObjects(objects){
    for(const owner of objects){
      if(pending.get(owner)?.removed)continue;
      if(job?.owner===owner)job=null;
      if(owners.has(owner))pending.set(owner,{signature:'removed',removed:true});
      else pending.delete(owner);
    }
  }
  return {
    updateObjects,removeObjects,
    syncObjects(root){
      const present=new Set(root.children);
      // Reopening a save replaces scene nodes, but usually keeps the same
      // model geometry and transforms. Transfer finished ownership directly;
      // removing and repainting a million unchanged cells would waste both
      // CPU time and texture uploads, and temporarily expose grass under floors.
      const retired=new Map();
      for(const [owner,entry] of owners)if(!present.has(owner)&&!pending.has(owner)){
        let matches=retired.get(entry.signature);if(!matches)retired.set(entry.signature,matches=[]);matches.push(owner);
      }
      if(retired.size)for(const owner of root.children){
        if(owner.userData.unmatched||owners.has(owner)||pending.has(owner))continue;
        const matches=retired.get(signature(owner)),previous=matches?.pop();
        if(previous){owners.set(owner,owners.get(previous));owners.delete(previous);stats.transfers++;}
      }
      const removed=new Set([...owners.keys(),...pending.keys()]);
      for(const owner of present)removed.delete(owner);
      removeObjects(removed);
      updateObjects(root.children);
    },
    update(budget=1.5){
      const deadline=performance.now()+budget;
      do{
        if(!job){
          const entry=pending.entries().next().value;if(!entry)break;
          const [owner,{signature,removed}]=entry;
          function* process(){
            let footprint;
            if(removed)footprint=new Set();
            else if(cache.has(signature)){
              footprint=cache.get(signature);cache.delete(signature);cache.set(signature,footprint);stats.hits++;
            }else{stats.misses++;footprint=yield* contactFootprint(owner,sampleHeight,bounds);remember(signature,footprint);}
            yield* replace(owner,footprint,signature,removed);
          }
          job={owner,signature,generator:process()};
        }
        const step=job.generator.next();
        if(step.done){pending.delete(job.owner);job=null;}
      }while(performance.now()<deadline);
    },
    blocked(x,z){return occupied.has(key(cell(x),cell(z)));},
    get pending(){return pending.size;},
    get cacheStats(){return {...stats,entries:cache.size,cells:storedCells};},
    get size(){return occupied.size;}
  };
}
