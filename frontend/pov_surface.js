import * as T from 'three';
import {createPovRaycast} from './pov_raycast.js';
import {POV_EYE_HEIGHT,POV_STEP_HEIGHT,POV_HEAD_HEIGHT} from './first_person.js';

const CELL=8,UP=.65;
const solidMaterial=m=>!m?.userData?.foliage;
function mayBeSolid(mesh){
  const materials=mesh.userData.renderMaterial??mesh.material;
  return Array.isArray(materials)?materials.some(solidMaterial):solidMaterial(materials);
}
function solidHit(hit){
  const materials=hit.object.userData.renderMaterial??hit.object.material;
  const material=Array.isArray(materials)?materials[hit.face?.materialIndex??0]:materials;
  return solidMaterial(material);
}
export function upwardHit(hit){
  if(!hit?.face||!solidHit(hit))return false;
  const matrix=hit.object.matrixWorld.clone();
  if(hit.object.isInstancedMesh){const instance=new T.Matrix4();hit.object.getMatrixAt(hit.instanceId,instance);matrix.multiply(instance);}
  return hit.face.normal.clone().applyNormalMatrix(new T.Matrix3().getNormalMatrix(matrix)).y>=UP;
}

// Index real terrain once on entry. Ignore grass cards, water, hidden fallback
// ground and render-time culling flags; camera visibility is not walkability.
export function createPovSurface(root,picking){
  const cells=new Map(),proxies=[],point=new T.Vector3(),a=new T.Vector3(),b=new T.Vector3(),c=new T.Vector3();
  const ray=new T.Raycaster(),down=new T.Vector3(0,-1,0);
  const boomRay=new T.Raycaster(),boomHit=new T.Vector3();
  const architecture=[],boomHits=[],localMatrix=new T.Matrix4();
  const nearbyArchitecture=[],staticArea=new T.Box3();
  let staticTileX,staticTileZ;
  let architectureReady=false;
  function indexArchitecture(){
    const material=new T.MeshBasicMaterial({side:T.DoubleSide});
    root.traverse(mesh=>{
      if(!mesh.isMesh||mesh.isSkinnedMesh)return;
      const names=[mesh.name,...[].concat(mesh.material).map(m=>m?.name)].join(' ');
      if(!/Bldg|Fence|Bench|Platform|Cliff|Stone|Bridge|Pillar|_Wall|_Rock/i.test(names))return;
      const geometry=mesh.geometry;
      if(!geometry.boundingBox)geometry.computeBoundingBox();
      for(let i=0;i<(mesh.isInstancedMesh?mesh.count:1);i++){
        const proxy=new T.Mesh(geometry,material);
        proxy.matrixAutoUpdate=false;proxy.matrixWorld.copy(mesh.matrixWorld);
        if(mesh.isInstancedMesh){mesh.getMatrixAt(i,localMatrix);proxy.matrixWorld.multiply(localMatrix);}
        architecture.push({proxy,box:geometry.boundingBox.clone().applyMatrix4(proxy.matrixWorld)});
      }
    });
    architectureReady=true;
  }
  function structuresNear(x,z){
    if(!architectureReady)indexArchitecture();
    const tx=Math.floor(x/2),tz=Math.floor(z/2);
    if(tx!==staticTileX||tz!==staticTileZ){
      staticArea.min.set(tx*2-.5,-Infinity,tz*2-.5);
      staticArea.max.set(tx*2+2.5,Infinity,tz*2+2.5);
      nearbyArchitecture.length=0;
      for(const entry of architecture)if(entry.box.intersectsBox(staticArea))nearbyArchitecture.push(entry);
      staticTileX=tx;staticTileZ=tz;
    }
    return nearbyArchitecture;
  }
  function nearestStructure(probe,entries,accept,maxDistance=probe.far){
    let nearest=null;
    for(const {proxy,box} of entries){
      if(!box.containsPoint(probe.ray.origin)&&(!probe.ray.intersectBox(box,boomHit)||probe.ray.origin.distanceTo(boomHit)>maxDistance))continue;
      boomHits.length=0;raycastMesh(proxy,probe,boomHits);
      for(const hit of boomHits){
        if(hit.distance<=maxDistance&&(!accept||accept(hit))){nearest=hit;maxDistance=hit.distance;}
      }
    }
    return nearest;
  }
  function movementHit(accept,items,structures){
    const item=picking.intersect(ray,accept,items,mayBeSolid,raycastMesh);
    return nearestStructure(ray,structures,accept,item?.distance??ray.far)??item;
  }
  const neighborhood=new T.Box3(),nearby=[],raycastMesh=createPovRaycast();
  let tileX,tileZ,version,padding=0;
  function movementCandidates(x,z,radius=.5){
    if(!picking.overlapping)return undefined;
    const tx=Math.floor(x/2),tz=Math.floor(z/2);
    if(tx!==tileX||tz!==tileZ||version!==picking.version||radius>padding){
      // Include the short forward and side probes even at the tile boundary.
      padding=radius;
      neighborhood.min.set(tx*2-padding,-Infinity,tz*2-padding);
      neighborhood.max.set(tx*2+2+padding,Infinity,tz*2+2+padding);
      picking.overlapping(neighborhood,nearby);
      tileX=tx;tileZ=tz;version=picking.version;
    }
    return nearby;
  }
  root.updateWorldMatrix(true,true);
  root.traverse(mesh=>{
    if(!mesh.isMesh||mesh.isInstancedMesh)return;
    const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
    if(!materials.some(m=>/^MI_NH_Ground_/.test(m?.name??'')))return;
    const proxy=new T.Mesh(mesh.geometry,new T.MeshBasicMaterial({side:T.DoubleSide}));
    proxy.matrixAutoUpdate=false;proxy.matrixWorld.copy(mesh.matrixWorld);proxies.push(proxy);
    const geometry=mesh.geometry,p=geometry.attributes.position,index=geometry.index;
    const count=index?index.count:p.count;
    const vertex=(v,i)=>v.fromBufferAttribute(p,index?index.getX(i):i).applyMatrix4(mesh.matrixWorld);
    for(let i=0;i<count;i+=3){
      vertex(a,i);vertex(b,i+1);vertex(c,i+2);
      const normal=new T.Vector3().subVectors(b,a).cross(new T.Vector3().subVectors(c,a)).normalize();
      if(Math.abs(normal.y)<UP)continue;
      const denom=(b.z-c.z)*(a.x-c.x)+(c.x-b.x)*(a.z-c.z);if(Math.abs(denom)<1e-8)continue;
      const t={a:a.clone(),b:b.clone(),c:c.clone(),denom};
      for(let x=Math.floor(Math.min(a.x,b.x,c.x)/CELL);x<=Math.floor(Math.max(a.x,b.x,c.x)/CELL);x++)
        for(let z=Math.floor(Math.min(a.z,b.z,c.z)/CELL);z<=Math.floor(Math.max(a.z,b.z,c.z)/CELL);z++){
          const key=x+','+z;if(!cells.has(key))cells.set(key,[]);cells.get(key).push(t);
        }
    }
  });
  return {
    cameraDistance(origin,direction,length){
      if(!architectureReady)indexArchitecture();
      boomRay.set(origin,direction);boomRay.far=length;
      const hit=picking.intersect(boomRay,solidHit,movementCandidates(origin.x,origin.z,length),mayBeSolid,raycastMesh);
      let nearest=hit?.distance??length;
      nearest=nearestStructure(boomRay,architecture,null,nearest)?.distance??nearest;
      const endX=origin.x+direction.x*length,endZ=origin.z+direction.z*length;
      for(let x=Math.floor(Math.min(origin.x,endX)/CELL);x<=Math.floor(Math.max(origin.x,endX)/CELL);x++)
        for(let z=Math.floor(Math.min(origin.z,endZ)/CELL);z<=Math.floor(Math.max(origin.z,endZ)/CELL);z++)
          for(const t of cells.get(x+','+z)??[]){
            if(boomRay.ray.intersectTriangle(t.a,t.b,t.c,false,boomHit))nearest=Math.min(nearest,origin.distanceTo(boomHit));
          }
      return nearest<length?Math.max(.04,nearest-.07):length;
    },
    pick(cursorRay){
      const ground=cursorRay.intersectObjects(proxies,false).find(h=>Math.abs(h.face?.normal.clone().applyNormalMatrix(new T.Matrix3().getNormalMatrix(h.object.matrixWorld)).y??0)>=UP);
      const furniture=picking.intersect(cursorRay,upwardHit,undefined,mayBeSolid);
      const nearest=!ground||furniture&&furniture.distance<ground.distance?furniture:ground;
      if(!architectureReady)indexArchitecture();
      return (nearestStructure(cursorRay,architecture,upwardHit,nearest?.distance)??nearest)?.point??null;
    },
    height(x,z,maxY=10000,minY=-10000){
      let best=null;
      for(const {a,b,c,denom} of cells.get(Math.floor(x/CELL)+','+Math.floor(z/CELL))??[]){
        const u=((b.z-c.z)*(x-c.x)+(c.x-b.x)*(z-c.z))/denom;
        const v=((c.z-a.z)*(x-c.x)+(a.x-c.x)*(z-c.z))/denom;
        if(u< -1e-6||v< -1e-6||u+v>1+1e-6)continue;
        const y=u*a.y+v*b.y+(1-u-v)*c.y;
        if(y<=maxY&&y>=minY&&(best===null||y>best))best=y;
      }
      ray.set(point.set(x,maxY,z),down);ray.near=0;ray.far=maxY-minY;
      const hit=movementHit(upwardHit,movementCandidates(x,z),structuresNear(x,z));
      if(hit&&(best===null||hit.point.y>best))best=hit.point.y;
      return best;
    },
    ceiling(x,z,fromY,toY){
      if(toY<=fromY)return null;
      ray.set(point.set(x,fromY,z),new T.Vector3(0,1,0));ray.near=0;ray.far=toY-fromY;
      return movementHit(solidHit,movementCandidates(x,z),structuresNear(x,z))?.point.y??null;
    },
    blocked(from,to,floor,grounded=true){
      const direction=to.clone().sub(from);direction.y=0;const distance=direction.length();if(!distance)return false;
      direction.divideScalar(distance);ray.near=0;ray.far=distance+.18;
      const base=Math.max(from.y-POV_EYE_HEIGHT,floor);
      const candidates=distance<=.15?movementCandidates(from.x,from.z):undefined;
      if(!architectureReady)indexArchitecture();
      const structures=distance<=.15?structuresNear(from.x,from.z):architecture;
      if(candidates?.length===0&&!structures.length)return false;
      for(const height of [grounded?POV_STEP_HEIGHT+.0001:.02,1.45]){
        ray.set(point.set(from.x,base+height,from.z),direction);
        if(movementHit(solidHit,candidates,structures))return true;
      }
      // Two eye-level probes catch an edge just outside the centre line.
      for(const offset of [-.12,.12]){
        ray.set(point.set(from.x-direction.z*offset,base+1.6,from.z+direction.x*offset),direction);
        if(movementHit(solidHit,candidates,structures))return true;
      }
      // Reject an overhang immediately above the proposed eye position.
      ray.set(point.set(to.x,floor+.001,to.z),new T.Vector3(0,1,0));ray.far=POV_HEAD_HEIGHT-.001;
      return Boolean(movementHit(solidHit,candidates,structures));
    },
    dispose(){architecture[0]?.proxy.material.dispose();architecture.length=0;for(const p of proxies)p.material.dispose();cells.clear();proxies.length=0;}
  };
}
