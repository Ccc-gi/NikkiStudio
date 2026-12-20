import * as T from 'three';
import {markInstanceRange} from './instance_passes.js';

const sphere=new T.Sphere();

// Most changes to a tile move only a few isolated tufts. Avoid allocating
// two typed-array views for each one, but bulk-copy longer consecutive runs.
export function copyGrassRun(batch,matrices,colours,source,dest,count){
  const target=batch.instanceMatrix.array,tint=batch.instanceColor.array;
  if(count>=8){
    target.set(matrices.subarray(source*16,(source+count)*16),dest*16);
    tint.set(colours.subarray(source*3,(source+count)*3),dest*3);
    return;
  }
  for(let k=0;k<count*16;k++)target[dest*16+k]=matrices[source*16+k];
  for(let k=0;k<count*3;k++)tint[dest*3+k]=colours[source*3+k];
}

// Resident buffers keep their order. Only rewrite packed slots whose
// source changed. Dropping a suffix only changes the draw count.
export function drawGrassTile(tile,count,frustum,worldMatrix,viewVersion,enabled=true,selected=null){
  if(!selected&&tile.lastView===viewVersion&&tile.lastCount===count&&tile.lastCulling===enabled)return tile.drawn;
  tile.lastView=viewVersion;tile.lastCount=count;tile.lastCulling=enabled;
  const indices=tile.drawIndices,spheres=tile.spheres;
  const scale=enabled?worldMatrix.getMaxScaleOnAxis():1;
  let drawn=0,first=count,end=0;
  for(let i=0;i<count;i++){
    const index=selected?selected[i]:i;
    if(enabled){
      sphere.center.fromArray(spheres,index*4).applyMatrix4(worldMatrix);
      sphere.radius=spheres[index*4+3]*scale;
      if(!frustum.intersectsSphere(sphere))continue;
    }
    if(indices[drawn]!==index){
      indices[drawn]=index;
      if(drawn<first)first=drawn;
      end=drawn+1;
      for(let j=0;j<tile.batches.length;j++){
        copyGrassRun(tile.batches[j],tile.residentMatrices[j],tile.residentColours,index,drawn,1);
      }
    }
    drawn++;
  }
  indices.length=drawn;
  for(const batch of tile.batches){
    if(end){
      markInstanceRange(batch.instanceMatrix,first,end);
      markInstanceRange(batch.instanceColor,first,end);
    }
    batch.count=drawn;batch.visible=drawn>0;
  }
  tile.drawn=drawn;return drawn;
}
