import * as T from 'three';
import {CONTACT_CELL,createGrassOccupancy} from './grass_occupancy.js';
import {copyGrassRun,drawGrassTile} from './grass_visibility.js';
import {markInstanceRange} from './instance_passes.js';
import {vegetationSettings} from './vegetation_settings.js';
import {GrassDrawBatches} from './grass_draw_batches.js';
import {nativeLevels,nativeLodSettings,lodViewportScale} from './native_lod.js';
import {createGrassBuildQueue} from './grass_build_queue.js';
import {
  grassModelBounds,grassModelHeight,createGrassProjection,updateGrassProjection,setGrassDepthRange,
  fullyDistantGrass,nearestGrassDetailDistance,grassDetailDistance
} from './grass_distance.js';

export const GRASS_TILE=24;
export function grassDensity(distance,detail=1){
  // GPU adaptation softens the detail falloff while preserving near detail.
  const far=T.MathUtils.smoothstep(distance,vegetationSettings.near,vegetationSettings.near+24);
  const densityScale=1+(detail-1)*far;
  const start=vegetationSettings.distance;
  return Math.max(.0078125,Math.min(1,(start/Math.max(start,distance))**2.5)*densityScale);
}

export function budgetGrass(tiles,budget){
  const total=tiles.reduce((sum,t)=>sum+t.wanted,0);
  if(total<=budget){for(const tile of tiles)tile.count=tile.wanted;return;}
  const near=tiles.filter(t=>t.wanted>0&&t.distance<vegetationSettings.near),nearTotal=near.reduce((sum,t)=>sum+t.wanted,0);
  const farTotal=total-nearTotal,farTiles=tiles.filter(t=>t.wanted>0&&t.distance>=vegetationSettings.near).length;
  const nearBudget=Math.min(nearTotal,Math.max(0,budget-farTiles));
  for(const tile of tiles){
    if(!tile.wanted){tile.count=0;continue;}
    const factor=tile.distance<vegetationSettings.near?nearBudget/(nearTotal||1):(budget-nearBudget)/(farTotal||1);
    tile.count=Math.max(1,Math.floor(tile.wanted*factor));
  }
}

// Each tile stores fixed positions and colours. Camera motion can schedule
// unseen tiles and change draw buffers while retaining the completed tiles.
export function createGrassField({group,index,sources,materials,makeTuft,scatter,coverage=null,distanceFade=null,contactMask=true,sampleHeight,spacing=.82,boundsPadding=3,onRender=()=>{}}){
  const tileSize=Math.ceil(GRASS_TILE/spacing)*spacing;
  const tiles=new Map(),dirty=new Set(),batchList=[];
  const floorBounds=index.bounds?.clone()??new T.Box3();
  if(!index.bounds)for(const tri of index.triangles)for(const p of [tri.a,tri.b,tri.c])floorBounds.expandByPoint(p);
  const fieldBounds=floorBounds.clone().expandByScalar(boundsPadding),worldBounds=new T.Box3();
  const originX=Math.floor(floorBounds.min.x/CONTACT_CELL)-2,originZ=Math.floor(floorBounds.min.z/CONTACT_CELL)-2;
  const width=contactMask?Math.ceil(floorBounds.max.x/CONTACT_CELL)-originX+3:1,height=contactMask?Math.ceil(floorBounds.max.z/CONTACT_CELL)-originZ+3:1;
  // RGBA enables Three's partial-row texture uploads; only red carries occupancy.
  const mask=new T.DataTexture(new Uint8Array(width*height*4),width,height,T.RGBAFormat);
  mask.minFilter=mask.magFilter=T.NearestFilter;mask.generateMipmaps=false;mask.needsUpdate=true;
  const contactUniforms={texture:{value:mask},bounds:{value:new T.Vector4(originX*CONTACT_CELL,originZ*CONTACT_CELL,width*CONTACT_CELL,height*CONTACT_CELL)}};
  const changedRows=new Map();
  const occupancy=createGrassOccupancy(sampleHeight,cells=>{
    if(!contactMask)return;
    for(const cell of cells){
      const [x,z]=cell.split(',').map(Number);
      const left=Math.floor(x*CONTACT_CELL/tileSize),right=Math.floor(((x+1)*CONTACT_CELL-1e-8)/tileSize);
      const top=Math.floor(z*CONTACT_CELL/tileSize),bottom=Math.floor(((z+1)*CONTACT_CELL-1e-8)/tileSize);
      for(let tx=left;tx<=right;tx++)for(let tz=top;tz<=bottom;tz++){
        const key=tx+','+tz;
        if(tiles.has(key))dirty.add(key);
      }
      const px=x-originX,pz=z-originZ;
      if(px>=0&&px<width&&pz>=0&&pz<height){
        const offset=(pz*width+px)*4;mask.image.data[offset]=occupancy.blocked((x+.5)*CONTACT_CELL,(z+.5)*CONTACT_CELL)?255:0;
        const row=changedRows.get(pz);
        if(row){row[0]=Math.min(row[0],px);row[1]=Math.max(row[1],px);}else changedRows.set(pz,[px,px]);
      }
    }
  },{bounds:floorBounds});
  const matrix=new T.Matrix4(),local=new T.Matrix4(),color=new T.Color();
  const sourceBounds=grassModelBounds(sources),sourceSize=sourceBounds.getSize(new T.Vector3());
  const sourceHeight=grassModelHeight(sourceBounds),sourceDiameter=Math.max(sourceSize.x,sourceSize.y,sourceSize.z);
  const sourceSphere=sourceBounds.getBoundingSphere(new T.Sphere()),tuftSphere=new T.Sphere();
  const grassProjection=createGrassProjection();
  const drawBatches=new GrassDrawBatches({group,sources,materials,bounds:fieldBounds.clone().expandByScalar(sourceSphere.radius+3),onRender});
  const coverGroup=coverage?new T.Group():null;
  if(coverGroup){coverGroup.name='HomeGrassCoverage';group.add(coverGroup);}
  const coverBatches=coverage?new GrassDrawBatches({group:coverGroup,sources:coverage.sources,materials:coverage.materials,bounds:fieldBounds.clone().expandByScalar(sourceSphere.radius+3),onRender}):null;
  let coverMaterials=coverage?.materials;
  let currentMaterials=materials,total=0,revision=0,disposed=false,maxUpdateMs=0;
  function write(tile){
    let count=0;const spheres=[];
    tile.residentSphere=new T.Sphere();tile.maxTuftRadius=0;
    if(distanceFade){
      tile.transformOffsets??=new Uint32Array(tile.data.length/19);
      tile.screenDetail??=new Uint8Array(tile.data.length/19);
      tile.coverIndices=null;
    }
    for(let i=0;i<tile.data.length;i+=19){
      if(occupancy.blocked(tile.data[i+12],tile.data[i+14]))continue;
      matrix.fromArray(tile.data,i);color.fromArray(tile.data,i+16);
      if(distanceFade)tile.transformOffsets[count]=i;
      tuftSphere.copy(sourceSphere).applyMatrix4(matrix);tuftSphere.radius+=.05;
      tile.maxTuftRadius=Math.max(tile.maxTuftRadius,tuftSphere.radius);
      spheres.push(tuftSphere.center.x,tuftSphere.center.y,tuftSphere.center.z,tuftSphere.radius);tile.residentSphere.union(tuftSphere);
      tile.batches.forEach((batch,j)=>{
        local.multiplyMatrices(matrix,sources[j].matrixWorld);
        batch.setMatrixAt(count,local);batch.setColorAt(count,color);
      });count++;
      if(tile.cover)for(const [j,batch] of tile.cover.batches.entries()){
        local.multiplyMatrices(matrix,coverage.sources[j].matrixWorld);batch.setMatrixAt(count-1,local);batch.setColorAt(count-1,color);
      }
    }
    tile.available=count;
    tile.spheres=new Float32Array(spheres);tile.residentMatrices=tile.batches.map(batch=>batch.instanceMatrix.array.slice(0,count*16));
    tile.residentColours=tile.batches[0].instanceColor.array.slice(0,count*3);tile.drawIndices=Array.from({length:count},(_,i)=>i);tile.lastView=-1;
    for(const batch of tile.batches){
      batch.instanceMatrix.clearUpdateRanges();batch.instanceColor.clearUpdateRanges();
      if(count){batch.instanceMatrix.addUpdateRange(0,count*16);batch.instanceColor.addUpdateRange(0,count*3);}
      batch.count=count;batch.instanceMatrix.needsUpdate=true;batch.instanceColor.needsUpdate=true;
      batch.boundingSphere=tile.residentSphere.clone();
    }
    if(tile.cover)for(const batch of tile.cover.batches){
      // Keep the reverse order so switching the early (low-rank) clumps
      // usually preserves the leading part of the proxy's packed buffer.
      for(let lo=0,hi=count-1;lo<hi;lo++,hi--){
        for(let j=0;j<16;j++){const a=lo*16+j,b=hi*16+j,value=batch.instanceMatrix.array[a];batch.instanceMatrix.array[a]=batch.instanceMatrix.array[b];batch.instanceMatrix.array[b]=value;}
        for(let j=0;j<3;j++){const a=lo*3+j,b=hi*3+j,value=batch.instanceColor.array[a];batch.instanceColor.array[a]=batch.instanceColor.array[b];batch.instanceColor.array[b]=value;}
      }
      batch.instanceMatrix.clearUpdateRanges();batch.instanceColor.clearUpdateRanges();if(count){batch.instanceMatrix.addUpdateRange(0,count*16);batch.instanceColor.addUpdateRange(0,count*3);}batch.count=count;batch.visible=count>0;batch.instanceMatrix.needsUpdate=true;batch.instanceColor.needsUpdate=true;batch.boundingSphere=tile.residentSphere.clone();
    }
    if(tile.cover&&distanceFade){
      tile.coverResident=tile.cover.batches.map(batch=>batch.instanceMatrix.array.slice(0,count*16));
      tile.coverColours=tile.cover.batches[0].instanceColor.array.slice(0,count*3);
    }
    revision++;
  }
  function createTileBatch(source,material,capacity){
    const batch=new T.InstancedMesh(source.geometry,material,capacity);
    // Occupancy may cover the whole tile on its first write. In that case
    // setColorAt never runs and Three would leave instanceColor null.
    batch.instanceColor=new T.InstancedBufferAttribute(new Float32Array(capacity*3),3);
    batch.raycast=()=>{};batch.castShadow=false;batch.receiveShadow=true;
    batch.userData.renderMaterial=material;batch.userData.isHomeGrass=true;
    batch.onBeforeRender=onRender;batch.matrixAutoUpdate=false;
    return batch;
  }
  function publish(key,tufts){
    if(!tufts.length)return;
    tufts.sort((a,b)=>a.rank-b.rank);
    const data=new Float32Array(tufts.length*19);
    tufts.forEach((t,i)=>data.set(t.values,i*19));
    const batches=sources.map((source,i)=>{
      const batch=createTileBatch(source,currentMaterials[i],tufts.length);
      batch.userData.surfaceDecorations=Boolean(group.userData.surfaceDecorations);
      batchList.push({batch,sourceIndex:i});return batch;
    });
    const tile={key,data,batches,available:0,center:new T.Vector3()},bounds=new T.Box3(),point=new T.Vector3();let maxScale=0,maxTuftHeight=0;
    if(distanceFade)tile.ranks=Float32Array.from(tufts,tuft=>tuft.rank);
    for(let i=0;i<data.length;i+=19){
      bounds.expandByPoint(point.set(data[i+12],data[i+13],data[i+14]));
      matrix.fromArray(data,i);maxScale=Math.max(maxScale,matrix.getMaxScaleOnAxis());
      maxTuftHeight=Math.max(maxTuftHeight,Math.hypot(data[i+4],data[i+5],data[i+6])*sourceHeight);
    }
    tile.rootBounds=bounds;tile.maxTuftHeight=maxTuftHeight;tile.maxDiameter=sourceDiameter*maxScale;
    bounds.getCenter(tile.center);tile.radius=bounds.getSize(point).length()/2;
    for(const batch of batches)batch.boundingSphere=new T.Sphere(tile.center.clone(),tile.radius+3);
    const [cellX,cellZ]=key.split(',').map(Number);
    tile.drawCell=Math.floor(cellX/2)+','+Math.floor(cellZ/2);
    tile.drawBounds=bounds.clone().expandByScalar((sourceSphere.center.length()+sourceSphere.radius)*maxScale+.1);
    if(coverage){
      const batches=coverage.sources.map((source,i)=>createTileBatch(source,coverMaterials[i],tufts.length));
      tile.cover={batches,center:tile.center,radius:tile.radius,maxTuftRadius:tile.maxTuftRadius,drawCell:Math.floor(cellX/4)+','+Math.floor(cellZ/4),drawBounds:tile.drawBounds};
    }
    tiles.set(key,tile);write(tile);drawBatches.add(tile);if(tile.cover)coverBatches.add(tile.cover);total+=tufts.length;dirty.delete(key);
    group.updateMatrixWorld(true);
  }
  function* buildScatter(){
    // Native bakes specify their exact clump positions.
    const buckets=new Map();let scanned=0;
    for(const tuft of scatter()){
      if(tuft){
        const e=tuft.matrix.elements,key=Math.floor(e[12]/tileSize)+','+Math.floor(e[14]/tileSize);
        if(!buckets.has(key))buckets.set(key,[]);
        buckets.get(key).push({values:[...e,...tuft.tint.toArray()],rank:tuft.rank});
      }
      if(++scanned%32===0)yield;
    }
    for(const [key,tufts] of buckets){publish(key,tufts);yield;}
  }
  const building=scatter?buildScatter():null;
  const queue=scatter?null:createGrassBuildQueue({
    triangles:index.triangles,spacing,tileSize,padding:boundsPadding,
    makeTuft,publish,maxTuftHeight:distanceFade?.maxTuftHeight
  });
  let ready=false;
  const frustum=new T.Frustum(),projection=new T.Matrix4(),worldCenter=new T.Vector3(),worldSphere=new T.Sphere();
  let lastView=[],viewVersion=0,cullingEnabled=true,viewCachingEnabled=true,reuseView=false,cachedVisible=false;
  let lastDetail,lastBudget,lastNear,lastDistance,lastLodState,lastDrawRevision=-1;
  function buildState(){return queue?.status??{};}

  function selectScreenDetail(tile,distance,detail){
    const count=tile.available,selected=tile.screenSelected??(tile.screenSelected=[]);
    const maxDensity=grassDensity(distance,detail);
    selected.length=0;
    // The tile's maximum projected size bounds which ranks need evaluation.
    for(let i=0;i<count;i++){
      const offset=tile.transformOffsets[i],id=offset/19,rank=tile.ranks[id];
      // Preserve each clump's world-space rank. Hysteresis only changes which
      // representation is drawn, and can never change the covered positions.
      const threshold=tile.screenDetail[id]?rank*.95:Math.min(1,rank*1.05);
      if(maxDensity<rank*.95)break;
      if(maxDensity<threshold){tile.screenDetail[id]=0;continue;}
      const equivalent=grassDetailDistance(grassProjection,sourceSize,tile.data,offset);
      const density=grassDensity(equivalent,detail);
      const chosen=density>=1||density>=threshold;
      tile.screenDetail[id]=chosen?1:0;
      if(chosen)selected.push(i);
    }
    return selected;
  }

  function drawScreenCover(tile,original,count){
    const available=tile.available,coverCount=available-count,previous=tile.coverIndices;
    const unchanged=previous&&previous.length===count&&previous.every((index,i)=>index===original[i]);
    if(!unchanged&&coverCount){
      // The first differing selected index when walking backward marks the
      // first position that can alter the packed complement.
      let previousIndex=(previous?.length??0)-1,nextIndex=count-1;
      while(previousIndex>=0&&nextIndex>=0&&previous[previousIndex]===original[nextIndex]){previousIndex--;nextIndex--;}
      const firstChanged=Math.max(previous?.[previousIndex]??-1,original[nextIndex]??-1);
      // The reverse resident list keeps its unchanged leading range. Pack
      // contiguous runs below the earliest changed clump instead of copying the
      // complete proxy buffer whenever the camera crosses a threshold.
      const sourceStart=available-1-firstChanged;
      const start=sourceStart-(count-1-nextIndex);
      for(const [part,batch] of tile.cover.batches.entries()){
        const matrices=tile.coverResident[part],colours=tile.coverColours;
        let source=sourceStart,destination=start;
        for(let i=nextIndex;i>=-1;i--){
          const end=i<0?available:available-1-original[i];
          if(end>source){
            const length=end-source;
            copyGrassRun(batch,matrices,colours,source,destination,length);
            destination+=length;
          }
          source=end+1;
        }
        if(coverCount>start){
          markInstanceRange(batch.instanceMatrix,start,coverCount);
          markInstanceRange(batch.instanceColor,start,coverCount);
        }
      }
    }
    if(!unchanged){
      const saved=tile.coverIndices??=[];
      saved.length=count;
      for(let i=0;i<count;i++)saved[i]=original[i];
    }
    for(const batch of tile.cover.batches){batch.count=coverCount;batch.visible=coverCount>0;}
    return coverCount;
  }
  function update(camera,active,detail=1,workBudgetMs=3){
    if(disposed)return;
    group.visible=active;
    if(!active){reuseView=false;return;}
    const started=performance.now();
    camera.updateMatrixWorld();projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);frustum.setFromProjectionMatrix(projection);
    group.updateWorldMatrix(true,false);
    const screen=distanceFade?.viewport.value;
    const view=[...projection.elements,...group.matrixWorld.elements,screen?.x,screen?.y,distanceFade?.enabled.value];
    if(screen)updateGrassProjection(grassProjection,camera,group.matrixWorld,screen);
    const viewChanged=view.length!==lastView.length||view.some((v,i)=>v!==lastView[i]);
    if(viewChanged){lastView=view;viewVersion++;}
    const drawBudget=vegetationSettings.budget??(detail<=.2?2500:detail<1?5500:8000);
    const lodState=[nativeLodSettings.enabled,nativeLodSettings.pixels,lodViewportScale(camera),...sources.map(s=>nativeLevels(s.geometry).length)].join(',');
    const sameView=viewCachingEnabled&&reuseView&&!viewChanged&&detail===lastDetail&&drawBudget===lastBudget&&lastNear===vegetationSettings.near&&lastDistance===vegetationSettings.distance&&lodState===lastLodState;
    // Wind is advanced by onBeforeRender. A stationary view with no pending
    // contact/creation work can reuse its exact draw selections and buffers.
    if(sameView&&ready&&(!queue||queue.settled)&&!dirty.size&&!occupancy.pending){
      group.visible=cachedVisible;group.userData.updateMs=performance.now()-started;group.userData.reusedView=true;group.userData.contactCache=occupancy.cacheStats;return;
    }
    reuseView=false;group.userData.reusedView=false;
    worldBounds.copy(fieldBounds).applyMatrix4(group.matrixWorld);
    const fieldVisible=frustum.intersectsBox(worldBounds);
    // Prepare nearby fields behind the camera too, so a quick turn can reuse
    // resident clumps. Distant offscreen fields wait without spending the frame.
    if(!queue&&!fieldVisible&&worldBounds.distanceToPoint(camera.position)>24){
      group.visible=false;
      Object.assign(group.userData,{state:ready?'culled':'deferred',drawnCount:0,visibleTiles:0,updateMs:performance.now()-started});
      return;
    }
    const deadline=started+Math.max(0,workBudgetMs);
    if(workBudgetMs>0)occupancy.update(Math.min(1,workBudgetMs));
    if(changedRows.size){
      for(const [z,[lo,hi]] of changedRows)mask.addUpdateRange((z*width+lo)*4,(hi-lo+1)*4);
      changedRows.clear();mask.needsUpdate=true;
    }
    if(queue){
      queue.update(camera,frustum,group.matrixWorld,distanceFade?.enabled.value?grassProjection:null,viewVersion,deadline);
      ready=queue.ready;
    }else if(!ready&&performance.now()<deadline){do{ready=building.next().done;}while(!ready&&performance.now()<deadline);}
    for(const key of dirty){
      if(performance.now()>=deadline)break;
      const tile=tiles.get(key);dirty.delete(key);if(tile)write(tile);
      if(performance.now()>deadline)break;
    }
    // Pending contact work need not reselect/upload grass every frame. The
    // contact texture updates independently; only a rewritten tile changes the
    // resident instance data on which the cached draw lists depend.
    if(sameView&&lastDrawRevision===revision){
      group.visible=cachedVisible;reuseView=true;
      Object.assign(group.userData,{...buildState(),state:ready?'ready':'building',reusedView:true,pendingObjects:occupancy.pending,pendingTiles:dirty.size,occupancyCells:occupancy.size,contactCache:occupancy.cacheStats,updateMs:performance.now()-started});return;
    }
    if(!fieldVisible){
      group.visible=false;
      Object.assign(group.userData,{...buildState(),state:queue?(ready?'ready':'building'):(ready?'culled':'prefetching'),
        instanceCount:total,drawnCount:0,visibleTiles:0,bufferRevision:revision,pendingTiles:dirty.size,pendingObjects:occupancy.pending,
        updateMs:performance.now()-started});
      return;
    }
    let drawn=0,available=0,visibleTiles=0,distanceCulledCount=0;
    const visible=[];
    const worldScale=Math.max(group.matrixWorld.getMaxScaleOnAxis(),.0001);
    for(const tile of tiles.values()){
      worldCenter.copy(tile.center).applyMatrix4(group.matrixWorld);
      const worldDistance=Math.max(0,camera.position.distanceTo(worldCenter)-tile.radius*worldScale);
      available+=tile.available;
      worldSphere.center.copy(worldCenter);worldSphere.radius=(tile.radius+3)*worldScale;
      const shown=tile.available>0&&frustum.intersectsSphere(worldSphere);
      for(const batch of tile.batches){batch.visible=shown;if(!shown)batch.count=0;}
      if(tile.cover)for(const batch of tile.cover.batches){batch.visible=shown;if(!shown)batch.count=0;}
      if(shown){
        if(screen)setGrassDepthRange(grassProjection,tile.rootBounds);
        const distance=screen?nearestGrassDetailDistance(grassProjection,tile.maxDiameter):worldDistance;
        const far=distanceFade?.enabled.value&&fullyDistantGrass(grassProjection,tile.maxTuftHeight);
        const selected=screen&&!far?selectScreenDetail(tile,distance,detail):null;
        const count=far?0:selected?.length??Math.ceil(tile.available*grassDensity(distance,detail));
        visible.push({tile,distance,worldDistance,wanted:count,count,far,selected});
        if(far)distanceCulledCount+=tile.available;
      }
    }
    if(queue)visible.sort((a,b)=>a.tile.key<b.tile.key?-1:a.tile.key>b.tile.key?1:0);
    const covered=[];let detailed=0;
    budgetGrass(visible,drawBudget);
    if(coverage){
      for(const entry of visible){
        const count=entry.selected?drawScreenCover(entry.tile,entry.selected,entry.count):entry.far?0:entry.tile.available-entry.count;
        if(!entry.selected)for(const batch of entry.tile.cover.batches){batch.count=count;batch.visible=count>0;}
        if(count)covered.push({tile:entry.tile.cover,distance:entry.worldDistance,count});
      }
    }
    for(const entry of visible){
      entry.drawn=drawGrassTile(entry.tile,entry.count,frustum,group.matrixWorld,viewVersion,cullingEnabled,entry.selected);
      detailed+=entry.drawn;
      const proxyCount=coverage&&!entry.far?entry.tile.available-entry.count:0;
      drawn+=entry.drawn+proxyCount;
      if(entry.drawn||proxyCount||entry.far)visibleTiles++;
    }
    drawBatches.update(visible.map(entry=>({...entry,distance:entry.worldDistance})),camera);
    coverBatches?.update(covered);
    const close=visible.filter(t=>t.distance<vegetationSettings.near),nearWanted=close.reduce((n,t)=>n+t.wanted,0),nearDrawn=close.reduce((n,t)=>n+t.drawn,0);
    const updateMs=performance.now()-started;maxUpdateMs=Math.max(maxUpdateMs,updateMs);
    Object.assign(group.userData,{...buildState(),state:ready?'ready':'building',instanceCount:total,availableCount:available,drawnCount:drawn,
      tileCount:tiles.size,visibleTiles,bufferRevision:revision,occupancyCells:occupancy.size,pendingObjects:occupancy.pending,contactCache:occupancy.cacheStats,
      pendingTiles:dirty.size,updateMs,maxUpdateMs,drawBudget,nearWanted,nearDrawn,detailedCount:detailed,coverageCount:drawn-detailed,coverageEnabled:Boolean(coverage),distanceCulledCount,distanceFadeEnabled:Boolean(distanceFade?.enabled.value),drawBatches:drawBatches.drawCount+(coverBatches?.drawCount??0)});
    lastDrawRevision=revision;lastLodState=lodState;lastDetail=detail;lastBudget=drawBudget;lastNear=vegetationSettings.near;lastDistance=vegetationSettings.distance;cachedVisible=group.visible;reuseView=true;
  }
  return {update,occupancy,batchList,contactUniforms,
    setCullingEnabled(value){cullingEnabled=Boolean(value);reuseView=false;},
    setDrawMerging(value){drawBatches.setEnabled(value);reuseView=false;},
    setFarMerging(value){drawBatches.setFarMerging(value);reuseView=false;},
    setViewCaching(value){viewCachingEnabled=Boolean(value);reuseView=false;},
    residentBuffers(){return [...tiles.values()].map(tile=>tile.residentMatrices);},
    setMaterials(next){reuseView=false;currentMaterials=next;for(const {batch,sourceIndex} of batchList)batch.userData.renderMaterial=batch.material=next[sourceIndex];drawBatches.setMaterials(next);},
    setCoverageMaterials(next){reuseView=false;coverMaterials=next;for(const tile of tiles.values())tile.cover?.batches.forEach((batch,i)=>batch.userData.renderMaterial=batch.material=next[i]);coverBatches?.setMaterials(next);},
    dispose(){disposed=true;building?.return();queue?.dispose();drawBatches.dispose();coverBatches?.dispose();for(const tile of tiles.values())for(const batch of tile.cover?.batches??[])batch.dispose();for(const {batch} of batchList)batch.dispose();mask.dispose();group.clear();tiles.clear();dirty.clear();}
  };
}
