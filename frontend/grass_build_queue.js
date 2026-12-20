import * as T from 'three';
import {fullyDistantGrass,setGrassDepthRange} from './grass_distance.js';

export function createGrassBuildQueue({triangles,spacing,tileSize,padding,makeTuft,publish,maxTuftHeight}){
  const candidates=new Map();
  const localBounds=new T.Box3(),worldBounds=new T.Box3(),prefetchBounds=new T.Box3();
  let planner=indexTiles(),indexReady=false,prepared=0,lastView=-1;
  let visible=[],prefetch=[],visibleIndex=0,prefetchIndex=0;
  const cells=Math.round(tileSize/spacing);

  function* indexTiles(){
    for(const [i,{a,b,c}] of triangles.entries()){
      const loX=Math.floor(Math.min(a.x,b.x,c.x)/tileSize),hiX=Math.floor(Math.max(a.x,b.x,c.x)/tileSize);
      const loZ=Math.floor(Math.min(a.z,b.z,c.z)/tileSize),hiZ=Math.floor(Math.max(a.z,b.z,c.z)/tileSize);
      const minY=Math.min(a.y,b.y,c.y),maxY=Math.max(a.y,b.y,c.y);
      for(let x=loX;x<=hiX;x++)for(let z=loZ;z<=hiZ;z++){
        const key=x+','+z;
        let tile=candidates.get(key);
        if(!tile){
          tile={key,x,z,bounds:new T.Box3(new T.Vector3(x*tileSize,minY,z*tileSize),new T.Vector3((x+1)*tileSize,maxY,(z+1)*tileSize)),next:0};
          candidates.set(key,tile);
        }
        tile.bounds.min.y=Math.min(tile.bounds.min.y,minY);
        tile.bounds.max.y=Math.max(tile.bounds.max.y,maxY);
      }
      if(i%128===127)yield;
    }
  }

  function updateView(frustum,world,projection,viewVersion){
    if(!indexReady||viewVersion===lastView)return;
    lastView=viewVersion;visible=[];prefetch=[];visibleIndex=0;prefetchIndex=0;
    const prefetchPadding=tileSize*world.getMaxScaleOnAxis();
    for(const tile of candidates.values()){
      if(tile.complete)continue;
      localBounds.copy(tile.bounds).expandByScalar(padding);
      worldBounds.copy(localBounds).applyMatrix4(world);
      if(projection){
        setGrassDepthRange(projection,localBounds);
        if(fullyDistantGrass(projection,maxTuftHeight))continue;
      }
      const onscreen=frustum.intersectsBox(worldBounds);
      if(!onscreen&&!frustum.intersectsBox(prefetchBounds.copy(worldBounds).expandByScalar(prefetchPadding)))continue;
      if(!projection)setGrassDepthRange(viewProjection,tile.bounds);
      tile.depth=(projection??viewProjection).minDepth;
      (onscreen?visible:prefetch).push(tile);
    }
    const nearer=(a,b)=>a.depth-b.depth||a.x-b.x||a.z-b.z;
    visible.sort(nearer);prefetch.sort(nearer);
  }

  const viewProjection={view:new T.Matrix4(),minDepth:0};
  function update(camera,frustum,world,projection,viewVersion,deadline){
    while(!indexReady&&performance.now()<deadline)indexReady=planner.next().done;
    if(!projection&&lastView!==viewVersion)viewProjection.view.multiplyMatrices(camera.matrixWorldInverse,world);
    updateView(frustum,world,projection,viewVersion);
    while(performance.now()<deadline){
      const tile=visible[visibleIndex]??prefetch[prefetchIndex];
      if(!tile)break;
      tile.tufts??=[];
      const end=Math.min(cells*cells,tile.next+32);
      for(;tile.next<end;tile.next++){
        const ix=tile.x*cells+Math.floor(tile.next/cells),iz=tile.z*cells+tile.next%cells;
        const tuft=makeTuft(ix,iz);
        if(tuft)tile.tufts.push({values:[...tuft.matrix.elements,...tuft.tint.toArray()],rank:tuft.rank});
      }
      if(tile.next===cells*cells){
        publish(tile.key,tile.tufts);delete tile.tufts;
        tile.complete=true;prepared++;
        if(visible[visibleIndex]===tile)visibleIndex++;
        else prefetchIndex++;
      }
    }
  }

  return {update,
    get ready(){return indexReady&&visibleIndex===visible.length;},
    get settled(){return this.ready&&prefetchIndex===prefetch.length;},
    get status(){return {
      candidateTiles:candidates.size,preparedTiles:prepared,visibleBuildTiles:visible.length-visibleIndex,
      prefetchBuildTiles:prefetch.length-prefetchIndex,
      deferredBuildTiles:candidates.size-prepared-(visible.length-visibleIndex)-(prefetch.length-prefetchIndex)
    };},
    dispose(){planner.return();planner=null;candidates.clear();visible=[];prefetch=[];}
  };
}
