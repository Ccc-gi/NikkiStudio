import * as T from 'three';

export function packedDensity(data,field,index){
  if(!Number.isInteger(field)||field<0||field>3||index<0||index>=(data.weights?.length??0))return 0;
  return (data.weights[index]>>(field*2))&3;
}

export function surfaceVerticalScale(component){
  return 1/Math.max(.0001,Math.abs(Number(component?.scale?.[2]??1)||1));
}

export function surfaceHeight(data,u,v){
  const cols=data.resolution?.X|0,rows=data.resolution?.Y|0;
  if(cols<1||rows<1||data.heights?.length!==cols*rows)return null;
  const x=Math.min(cols-1,Math.max(0,Math.floor(u*cols))),z=Math.min(rows-1,Math.max(0,Math.floor(v*rows)));
  const raw=data.heights[z*cols+x]|0;return raw?(raw-32768)/100:null;
}

function localBounds(part){
  part.updateWorldMatrix(true,true);
  const inverse=part.matrixWorld.clone().invert(),box=new T.Box3(),matrix=new T.Matrix4();
  part.traverse(mesh=>{
    if(!mesh.isMesh||!mesh.geometry||mesh.userData.surfaceDecorations)return;
    if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();
    matrix.multiplyMatrices(inverse,mesh.matrixWorld);
    box.union(mesh.geometry.boundingBox.clone().applyMatrix4(matrix));
  });
  return box;
}

export function surfaceGrassIndex(desc,local,part){
  const box=localBounds(part),cols=desc.resolution?.X|0,rows=desc.resolution?.Y|0;
  if(cols<1||rows<1||box.isEmpty()||desc.heights?.length!==cols*rows)return null;
  const sx=local.scale.x||1,sz=local.scale.z||1;
  const cellX=(box.max.x-box.min.x)*sx/cols,cellZ=(box.max.z-box.min.z)*sz/rows;
  if(!cellX||!cellZ)return null;
  const minX=box.min.x*sx,minZ=box.min.z*sz;
  const at=(x,z)=>{
    if(x<0||z<0||x>=cols||z>=rows)return null;
    const raw=desc.heights[z*cols+x]|0;return raw?(raw-32768)/100:null;
  };
  const heights=desc.heights.filter(v=>v!==0).map(v=>(v-32768)/100);
  if(!heights.length)return null;
  let low=Infinity,high=-Infinity;for(const h of heights){low=Math.min(low,h);high=Math.max(high,h);}
  const bounds=new T.Box3(new T.Vector3(Math.min(minX,minX+cols*cellX),low,Math.min(minZ,minZ+rows*cellZ)),
    new T.Vector3(Math.max(minX,minX+cols*cellX),high,Math.max(minZ,minZ+rows*cellZ)));
  function sampleHeight(x,z){
    const u=(x-minX)/cellX,v=(z-minZ)/cellZ;
    if(u<0||v<0||u>cols||v>rows)return null;
    const ix=Math.min(cols-1,Math.floor(u)),iz=Math.min(rows-1,Math.floor(v));
    if(at(ix,iz)===null)return null; // never bridge a baked hole
    const fx=Math.min(1,u-ix),fz=Math.min(1,v-iz),nx=Math.min(cols-1,ix+1),nz=Math.min(rows-1,iz+1);
    const samples=[[ix,iz,(1-fx)*(1-fz)],[nx,iz,fx*(1-fz)],[ix,nz,(1-fx)*fz],[nx,nz,fx*fz]];
    let value=0,weight=0;
    for(const [cx,cz,w] of samples){const h=at(cx,cz);if(h!==null&&w>0){value+=h*w;weight+=w;}}
    return weight?value/weight:at(ix,iz);
  }
  function normalAt(x,z,target=new T.Vector3()){
    const h=sampleHeight(x,z);if(h===null)return null;
    const l=sampleHeight(x-cellX,z)??h,r=sampleHeight(x+cellX,z)??h;
    const b=sampleHeight(x,z-cellZ)??h,f=sampleHeight(x,z+cellZ)??h;
    return target.set(-(r-l)/(2*cellX),1,-(f-b)/(2*cellZ)).normalize();
  }
  let triangles;
  return {bounds,sampleHeight,normalAt,at,cols,rows,minX,minZ,cellX,cellZ,
    // Compatibility/debug view only; the grass builder uses bounds and baked
    // points directly, avoiding two synthetic triangles per cell per instance.
    get triangles(){
      if(!triangles){triangles=[];for(let z=0;z<rows;z++)for(let x=0;x<cols;x++){
        const h=at(x,z);if(h===null)continue;
        const a=new T.Vector3(minX+x*cellX,h,minZ+z*cellZ),b=a.clone().add(new T.Vector3(cellX,0,0));
        const c=a.clone().add(new T.Vector3(0,0,cellZ)),d=b.clone().add(new T.Vector3(0,0,cellZ));
        triangles.push({a,b,c},{a:b,b:d,c});
      }}return triangles;
    }
  };
}

export function surfaceSeed(text){let h=2166136261;for(const c of text)h=Math.imul(h^c.charCodeAt(0),16777619)>>>0;return h;}
function mix(seed,value){let h=(seed^Math.imul(value,16777619))>>>0;h^=h>>>16;h=Math.imul(h,0x7feb352d);h^=h>>>15;h=Math.imul(h,0x846ca68b);return (h^(h>>>16))>>>0;}
const random=(seed,cell,n,salt)=>mix(mix(mix(seed,cell),n),salt)/4294967296;

export function* surfaceGrassTufts(desc,type,index,seed=1){
  const varieties=(type.varieties??[]).filter(v=>v.path&&Number(v.density)>0);
  const total=varieties.reduce((n,v)=>n+Number(v.density),0);if(!total)return;
  const matrix=new T.Matrix4(),position=new T.Vector3(),scale=new T.Vector3(),normal=new T.Vector3();
  const rotation=new T.Quaternion(),twist=new T.Quaternion(),up=new T.Vector3(0,1,0),tint=new T.Color(0xffffff);
  for(let z=0;z<index.rows;z++)for(let x=0;x<index.cols;x++){
    const cell=z*index.cols+x,density=packedDensity(desc,type.field,cell);
    if(!density||index.at(x,z)===null){yield null;continue;}
    for(let n=0;n<density;n++){
      const px=index.minX+(x+.08+random(seed,cell,n,1)*.84)*index.cellX;
      const pz=index.minZ+(z+.08+random(seed,cell,n,2)*.84)*index.cellZ;
      const height=index.sampleHeight(px,pz);if(height===null){yield null;continue;}
      let pick=random(seed,cell,n,3)*total,slot=0;
      while(slot<varieties.length-1&&pick>=Number(varieties[slot].density))pick-=Number(varieties[slot++].density);
      const variety=varieties[slot];
      rotation.identity();normal.set(0,1,0);
      if(variety.alignToSurface){index.normalAt(px,pz,normal);rotation.setFromUnitVectors(up,normal);}
      if(variety.randomRotation)rotation.multiply(twist.setFromAxisAngle(up,random(seed,cell,n,4)*Math.PI*2));
      const axis=(name,salt)=>{const r=variety.scale?.[name]??{},min=Number(r.Min??1),max=Number(r.Max??min);return min+random(seed,cell,n,salt)*(max-min);};
      let sx=axis('X',5),sy=axis('Y',6),sz=axis('Z',7);
      if(variety.scaling?.endsWith('Uniform'))sy=sz=sx;else if(variety.scaling?.endsWith('LockXY'))sy=sx;
      const ms=variety.meshScale??{};
      scale.set(sx*(ms.X??1),sz*(ms.Z??1),sy*(ms.Y??1));
      position.set(px,height,pz).addScaledVector(normal,.002);matrix.compose(position,rotation,scale);
      yield {matrix,tint,rank:random(seed,cell,n,8),varietyIndex:slot};
    }
  }
}
