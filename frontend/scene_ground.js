import * as T from 'three';
import {createMeadowTexture} from './meadow_texture.js';
import {gameMaterial} from './furniture_materials.js';
import {unionBoundary,SAVE_TO_SCENE} from './build_boundary_geometry.js';
import {textureQualityForLevel} from './texture_quality.js';
// The generated meadow is only the fallback. When the local game is verified the
// ground is rebuilt from the real home terrain material (grass surface array).
const FALLBACK_TILE_METRES=5;
// The generated preview keeps the buildable plateau flat for placement.
// Its island sides are an approximation, not extracted game terrain.
const ISLAND_SEGMENTS=112,ISLAND_TOP_RINGS=16,ISLAND_RIM_RINGS=7,ISLAND_LIP_RINGS=4,PLOT_DEPTH_RATIO=0.06;
function islandOutline(angle){
  return 1+0.052*Math.sin(3*angle+1.1)+0.034*Math.sin(7*angle+0.4)+0.018*Math.sin(11*angle+2.0);
}
function buildIsland(sizeX,sizeZ){
  const depth=Math.min(2600,Math.max(650,Math.min(sizeX,sizeZ)*0.24));
  const skirt=depth*1.35;
  const positions=[],uvs=[],top=[],rim=[];
  const ring=(index)=>{ // 0 = centre, then plateau rings, then rim rings
    const angle=((index%ISLAND_SEGMENTS)/ISLAND_SEGMENTS)*Math.PI*2;
    return {angle,outline:islandOutline(angle)};
  };
  const push=(x,y,z,u,v)=>{positions.push(x,y,z);uvs.push(u,v);return positions.length/3-1;};
  const centre=push(0,0,0,0.5,0.5);
  const plateau=[];
  for(let r=1;r<=ISLAND_TOP_RINGS;r++){
    const row=[];
    const t=r/ISLAND_TOP_RINGS;
    for(let s=0;s<ISLAND_SEGMENTS;s++){
      const {angle,outline}=ring(s);
      const radius=0.5*t*outline;
      const x=Math.cos(angle)*radius,y=Math.sin(angle)*radius;
      row.push(push(x,y,0,x+0.5,y+0.5));
    }
    plateau.push(row);
  }
  for(let s=0;s<ISLAND_SEGMENTS;s++){
    const next=(s+1)%ISLAND_SEGMENTS;
    top.push(centre,plateau[0][s],plateau[0][next]);
  }
  for(let r=1;r<ISLAND_TOP_RINGS;r++){
    for(let s=0;s<ISLAND_SEGMENTS;s++){
      const next=(s+1)%ISLAND_SEGMENTS;
      const a=plateau[r-1][s],b=plateau[r-1][next],c=plateau[r][s],d=plateau[r][next];
      top.push(a,c,d, a,d,b);
    }
  }
  const shore=plateau[ISLAND_TOP_RINGS-1];
  // The grass rolls a little over the edge in the game, so the first rows of the
  // drop stay in the plateau material before the bare rock starts.
  const lipRows=[];
  for(let step=1;step<=ISLAND_LIP_RINGS;step++){
    const t=step/ISLAND_LIP_RINGS;
    const row=[];
    for(let s=0;s<ISLAND_SEGMENTS;s++){
      const {angle,outline}=ring(s);
      const radius=0.5*outline*(1+0.006*t);
      const x=Math.cos(angle)*radius,y=Math.sin(angle)*radius;
      const z=-depth*0.16*t*t;
      row.push(push(x,y,z,x+0.5,y+0.5));
    }
    lipRows.push(row);
  }
  for(let s=0;s<ISLAND_SEGMENTS;s++){
    const next=(s+1)%ISLAND_SEGMENTS;
    const a=shore[s],b=shore[next],c=lipRows[0][s],d=lipRows[0][next];
    top.push(a,b,c, b,d,c);
  }
  for(let r=0;r<ISLAND_LIP_RINGS-1;r++){
    for(let s=0;s<ISLAND_SEGMENTS;s++){
      const next=(s+1)%ISLAND_SEGMENTS;
      const a=lipRows[r][s],b=lipRows[r][next],c=lipRows[r+1][s],d=lipRows[r+1][next];
      top.push(a,c,d, a,d,b);
    }
  }
  const lip=lipRows[ISLAND_LIP_RINGS-1];
  const rimRows=[];
  for(let step=1;step<=ISLAND_RIM_RINGS;step++){
    const t=step/ISLAND_RIM_RINGS;
    const row=[];
    for(let s=0;s<ISLAND_SEGMENTS;s++){
      const {angle,outline}=ring(s);
      const taper=1-0.11*t-0.06*t*t;
      const radius=0.5*outline*1.012*(1+0.03*Math.sin(5*angle+3*t));
      const x=Math.cos(angle)*radius,y=Math.sin(angle)*radius;
      const z=-depth*0.16-skirt*(t*0.55+0.45*t*t);
      row.push(push(x*taper,y*taper,z,(s/ISLAND_SEGMENTS)*9,-t*1.6));
    }
    rimRows.push(row);
  }
  for(let s=0;s<ISLAND_SEGMENTS;s++){
    const next=(s+1)%ISLAND_SEGMENTS;
    const a=lip[s],b=lip[next],c=rimRows[0][s],d=rimRows[0][next];
    rim.push(a,b,c, b,d,c);
  }
  for(let r=1;r<ISLAND_RIM_RINGS;r++){
    for(let s=0;s<ISLAND_SEGMENTS;s++){
      const next=(s+1)%ISLAND_SEGMENTS;
      const a=rimRows[r-1][s],b=rimRows[r-1][next],c=rimRows[r][s],d=rimRows[r][next];
      rim.push(a,c,b, b,c,d);
    }
  }
  const last=rimRows[ISLAND_RIM_RINGS-1];
  const bottom=depth*0.16+skirt;
  const tip=push(0,0,-bottom*1.06,0.5,1.9);
  for(let s=0;s<ISLAND_SEGMENTS;s++){
    const next=(s+1)%ISLAND_SEGMENTS;
    rim.push(last[s],last[next],tip);
  }
  // Winding is easy to get wrong where a flat ring meets a vertical drop, so the
  // island is oriented against a seed inside it instead of relying on index order.
  return finishIsland({positions,uvs,top,rim,bottom});
}
// Every island (generated circle or the plot outline) shares the same assembly:
// flat cap in the grass group, everything below the lip in the rock group.
function finishIsland({positions,uvs,top,rim,bottom}){
  const seed=[0,0,-bottom*0.5];
  const orient=list=>{
    const point=i=>[positions[i*3],positions[i*3+1],positions[i*3+2]];
    for(let i=0;i<list.length;i+=3){
      const a=point(list[i]),b=point(list[i+1]),c=point(list[i+2]);
      const u=[b[0]-a[0],b[1]-a[1],b[2]-a[2]],v=[c[0]-a[0],c[1]-a[1],c[2]-a[2]];
      const n=[u[1]*v[2]-u[2]*v[1],u[2]*v[0]-u[0]*v[2],u[0]*v[1]-u[1]*v[0]];
      const centre=[(a[0]+b[0]+c[0])/3-seed[0],(a[1]+b[1]+c[1])/3-seed[1],(a[2]+b[2]+c[2])/3-seed[2]];
      if(n[0]*centre[0]+n[1]*centre[1]+n[2]*centre[2]<0){
        const swap=list[i+1];list[i+1]=list[i+2];list[i+2]=swap;
      }
    }
  };
  orient(top);orient(rim);
  const geometry=new T.BufferGeometry();
  geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new T.Float32BufferAttribute(uvs,2));
  geometry.setIndex([...top,...rim]);
  geometry.addGroup(0,top.length,0);
  geometry.addGroup(top.length,rim.length,1);
  geometry.computeVertexNormals();
  // Local Z is world up once the mesh is rotated flat, and it is never scaled.
  geometry.userData={depthMetres:Math.abs(bottom*1.06)};
  return geometry;
}
// The island in the game is the buildable plot: the polygon set the editor already
// uses for build legality is the real outline, so the ground follows it instead of
// an invented silhouette. Points arrive in save centimetres.
export function chainLoops(segments){
  const key=p=>`${p[0].toFixed(2)},${p[1].toFixed(2)}`;
  const nodes=new Map();
  const link=(a,b)=>{const k=key(a);if(!nodes.has(k))nodes.set(k,{p:a,links:[]});nodes.get(k).links.push(b);};
  for(const [a,b] of segments){link(a,b);link(b,a);}
  const edgeKey=(a,b)=>[key(a),key(b)].sort().join('|');
  const taken=new Set(),loops=[];
  for(const [start,node] of nodes){
    const loop=[];
    let current=node,guard=0;
    while(current&&guard++<=nodes.size+4){
      loop.push(current.p);
      let next=null;
      for(const candidate of current.links){
        const id=edgeKey(current.p,candidate);
        if(taken.has(id))continue;
        taken.add(id);next=nodes.get(key(candidate));break;
      }
      if(!next||key(next.p)===start)break;
      current=next;
    }
    if(loop.length>=3&&Math.abs(polygonArea(loop))>1)loops.push(loop);
  }
  return loops;
}
function polygonArea(points){
  let total=0;
  for(let i=0,j=points.length-1;i<points.length;j=i++)total+=points[j][0]*points[i][1]-points[i][0]*points[j][1];
  return total/2;
}
export function buildIslandFromLoops(loops){
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(const loop of loops)for(const [x,z] of loop){
    if(x<minX)minX=x;if(x>maxX)maxX=x;if(z<minZ)minZ=z;if(z>maxZ)maxZ=z;
  }
  const width=Math.max(1,maxX-minX),height=Math.max(1,maxZ-minZ);
  const centreX=(minX+maxX)/2,centreZ=(minZ+maxZ)/2;
  // Rotating the local XY mesh by -90° around X maps local Y to world -Z.
  // Negate Z here so the plateau aligns with the save-space boundary.
  const normalise=([x,z])=>[(x-centreX)/width,-(z-centreZ)/height];
  // Keep the buildable plateau unchanged. A shallow rolled shoulder gives it
  // a natural transition before the rock, instead of a tall vertical grass wall.
  const depth=Math.min(28,Math.max(12,Math.min(width,height)*PLOT_DEPTH_RATIO));
  const skirt=depth*1.1,lipDepth=Math.min(2.4,depth*0.12),bottom=lipDepth+skirt;
  const positions=[],uvs=[],top=[],rim=[];
  const push=(x,y,z,u,v)=>{positions.push(x,y,z);uvs.push(u,v);return positions.length/3-1;};
  for(const raw of loops){
    const loop=raw.map(normalise);
    if(polygonArea(loop)<0)loop.reverse();
    const centroid=loop.reduce((acc,[x,z])=>[acc[0]+x/loop.length,acc[1]+z/loop.length],[0,0]);
    const towards=(p,t)=>[p[0]+(centroid[0]-p[0])*t,p[1]+(centroid[1]-p[1])*t];
    // Outward normals are computed in metres, since the normalised X and Y
    // dimensions can have different scale. Bound the shoulder at sharp corners.
    const normals=loop.map((p,i)=>{
      const a=loop[(i+loop.length-1)%loop.length],b=loop[(i+1)%loop.length];
      const dx=(b[0]-a[0])*width,dy=(b[1]-a[1])*height,len=Math.hypot(dx,dy)||1;
      return [dy/len/width,-dx/len/height];
    });
    const base=loop.map(([x,z])=>push(x,z,0,x+0.5,z+0.5));
    const contour=loop.map(([x,z])=>new T.Vector2(x,z));
    for(const triangle of T.ShapeUtils.triangulateShape(contour,[])){
      top.push(base[triangle[0]],base[triangle[1]],base[triangle[2]]);
    }
    // A short grass lip rolls over the edge before the bare rock starts.
    let previous=base;
    for(let step=1;step<=ISLAND_LIP_RINGS;step++){
      const t=step/ISLAND_LIP_RINGS;
      const row=loop.map((point,index)=>{
        const distance=2.5*Math.sin(t*Math.PI/2);
        const x=point[0]+normals[index][0]*distance,z=point[1]+normals[index][1]*distance;
        return push(x,z,-lipDepth*t*t,x+0.5,z+0.5);
      });
      for(let i=0;i<loop.length;i++){
        const next=(i+1)%loop.length;
        top.push(previous[i],previous[next],row[i], previous[next],row[next],row[i]);
      }
      previous=row;
    }
    let outer=previous;
    for(let step=1;step<=ISLAND_RIM_RINGS;step++){
      const t=step/ISLAND_RIM_RINGS;
      const taper=0.11*t+0.06*t*t;
      const row=loop.map((point,index)=>{
        const [x,z]=towards(point,taper);
        return push(x,z,-lipDepth-skirt*(t*0.55+0.45*t*t),(index/loop.length)*9,-t*1.6);
      });
      for(let i=0;i<loop.length;i++){
        const next=(i+1)%loop.length;
        rim.push(outer[i],outer[next],row[i], outer[next],row[next],row[i]);
      }
      outer=row;
    }
    const tip=push(centroid[0],centroid[1],-bottom*1.06,0.5,1.9);
    for(let i=0;i<loop.length;i++){
      const next=(i+1)%loop.length;
      rim.push(outer[i],outer[next],tip);
    }
  }
  return finishIsland({positions,uvs,top,rim,bottom});
}
async function fetchGround(){
  let response;
  try{
    response=await fetch('/api/ground',{cache:'no-store'});
  }catch(e){
    // The page can start while the game resources are still being verified.
    throw Object.assign(Error('地面材质请求失败：'+e.message),{retryable:true});
  }
  if(!response.ok){
    const detail=await response.json().catch(()=>({}));
    throw Object.assign(Error(detail.error??('地面材质解析失败 '+response.status)),{retryable:response.status===409||response.status>=500});
  }
  return response.json();
}
// The ground is one quad: prefer the exported PNGs so a GPU or transcoder that
// mishandles the compressed array blocks cannot leave it without a base colour.
const pngPath=url=>typeof url==='string'&&url.endsWith('.ktx2')
  ?url.replace('/asset/','/api/texture-png/').replace(/\.ktx2$/,'.png'):url;
const groundDescriptor=desc=>({...desc,
  color:pngPath(desc.color),normal:pngPath(desc.normal),orm:pngPath(desc.orm),
  terrainFar:pngPath(desc.terrainFar),topGrass:pngPath(desc.topGrass),
  dyePalette:pngPath(desc.dyePalette),dyeMask:pngPath(desc.dyeMask)});
async function texturedGround(descriptor,quality){
  const clone=(await gameMaterial(groundDescriptor(descriptor),quality)).clone();
  clone.aoMap=null; // the preview plane has a single UV set
  clone.userData.groundMaps=[];
  for(const key of ['map','normalMap','roughnessMap','metalnessMap']){
    const source=clone[key];
    if(!source)continue;
    const copy=source.clone();
    copy.needsUpdate=true;
    clone[key]=copy;
    clone.userData.groundMaps.push(copy);
  }
  clone.polygonOffset=true;clone.polygonOffsetFactor=2;clone.polygonOffsetUnits=4;
  return clone;
}
// The rim is a separate material: the game's grass covers the plateau, the
// island walls are the grass-topped rock the home terrain uses.
async function texturedRim(descriptor,quality){
  const clone=(await gameMaterial(groundDescriptor(descriptor),quality)).clone();
  clone.aoMap=null;
  clone.userData.groundMaps=[];
  for(const key of ['map','normalMap','roughnessMap','metalnessMap']){
    const source=clone[key];
    if(!source)continue;
    const copy=source.clone();
    copy.needsUpdate=true;
    clone[key]=copy;
    clone.userData.groundMaps.push(copy);
  }
  return clone;
}
export function createGrassGround(scene,renderer,{deferGameMaterials=false}={}){
const fallbackMap=createMeadowTexture();
const fallback=new T.MeshStandardMaterial({color:0xffffff,map:fallbackMap,roughness:1,
  polygonOffset:true,polygonOffsetFactor:2,polygonOffsetUnits:4});
const ground=new T.Mesh(buildIsland(2000,2000),fallback);ground.name='PreviewGrassGround';ground.userData.isNavigationGround=true;ground.rotation.x=-Math.PI/2;ground.position.y=0;scene.add(ground);
// One texture tile keeps the source terrain's world size; repeat follows the
// plateau because the ground grows with the furniture bounds.
let tileCm=FALLBACK_TILE_METRES*100,descriptor=null,cliff=null,materials={},rims={},wanted='preview',plotRing=null;
function applyTile(){
  const mat=materials[wanted];
  if(!mat)return;
  const tileMetres=tileCm/100;
  const rx=Math.max(1,ground.scale.x/tileMetres),ry=Math.max(1,ground.scale.y/tileMetres);
  for(const map of mat.userData.groundMaps)map.repeat.set(rx,ry);
  const rim=rims[wanted];
  if(rim)for(const map of rim.userData.groundMaps)map.repeat.set(Math.max(1,(ground.scale.x+ground.scale.y)/2/tileMetres)*2,2);
}
function resizeIsland(){
  const size=plotRing?'plot':Math.round(ground.scale.x)+'x'+Math.round(ground.scale.y);
  if(ground.userData.islandSize===size)return;
  ground.userData.islandSize=size;
  const previous=ground.geometry;
  ground.geometry=plotRing?buildIslandFromLoops(plotRing.loops):buildIsland(ground.scale.x,ground.scale.y);
  previous?.dispose();
  ground.userData.islandDepthMetres=ground.geometry.userData.depthMetres;
  ground.userData.islandOutline=plotRing?plotRing.loops.reduce((total,loop)=>total+loop.length,0):0;
}
function applyMaterial(){
  const top=materials[wanted],rim=rims[wanted];
  if(descriptor&&top?.map){
    ground.material=rim?[top,rim]:top;
    ground.userData.source='game-terrain';
    applyTile();
    return;
  }
  ground.userData.source='generated-preview';
  ground.material=fallback;
}
function fitToFurniture(group){group.updateMatrixWorld(true);const b=new T.Box3().setFromObject(group);
  if(plotRing){
    // Keep the terrain aligned with the plot even if furniture extends beyond it.
    ground.scale.set(plotRing.width,plotRing.height,1);
    ground.position.set(plotRing.centreX,0,plotRing.centreZ);
  }else if(b.isEmpty()){ground.scale.set(2000,2000,1);ground.position.set(0,0,0);}
  else{ground.scale.set(Math.max(2000,(b.max.x-b.min.x+40)*12),Math.max(2000,(b.max.z-b.min.z+40)*12),1);ground.position.set((b.max.x+b.min.x)/2,0,(b.max.z+b.min.z)/2);}
  resizeIsland();fallbackMap.repeat.set(ground.scale.x/8,ground.scale.y/8);applyTile();}
const pending={};
function ensureMaterial(quality){
  if(!descriptor)return undefined;
  if(materials[quality])return Promise.resolve(materials[quality]);
  // A level switch can arrive before the descriptor does; the build has to be
  // retried once it exists instead of silently staying on the preview ground.
  if(pending[quality])return pending[quality];
  const rimBuild=cliff?texturedRim(cliff,quality).catch(()=>({userData:{groundMaps:[]}})):Promise.resolve(null);
  pending[quality]=Promise.all([texturedGround(descriptor,quality),rimBuild]).then(([mat,rim])=>{
    materials[quality]=mat;
    if(rim)rims[quality]=rim;
    if(mat.map)delete ground.userData.error;
    else ground.userData.error='地面贴图未能加载';
    if(wanted===quality)applyMaterial();
    return mat;
  }).finally(()=>{delete pending[quality];});
  return pending[quality];
}
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
// Build legality already ships the plot polygons; the same outline is the island.
async function loadPlot(){
  try{
    const response=await fetch('/save_validation_rules.json',{cache:'no-store'});
    if(!response.ok)return null;
    const rules=await response.json();
    const loops=chainLoops(unionBoundary(rules.polygons??{})).map(loop=>loop.map(([x,z])=>[x*SAVE_TO_SCENE,z*SAVE_TO_SCENE]));
    if(!loops.length)return null;
    let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
    for(const loop of loops)for(const [x,z] of loop){
      if(x<minX)minX=x;if(x>maxX)maxX=x;if(z<minZ)minZ=z;if(z>maxZ)maxZ=z;
    }
    const width=Math.max(1,maxX-minX),height=Math.max(1,maxZ-minZ);
    return {loops,width,height,centreX:(minX+maxX)/2,centreZ:(minZ+maxZ)/2};
  }catch(error){ground.userData.plotError='load: '+String(error&&error.message||error);return null;}
}
ground.userData.groundState='loading';
ground.userData.groundStartedAt=performance.now();
loadPlot().then(plot=>{
  if(!plot)return;
  plotRing=plot;
  ground.scale.set(plot.width,plot.height,1);
  ground.position.set(plot.centreX,0,plot.centreZ);
  resizeIsland();
  fallbackMap.repeat.set(ground.scale.x/8,ground.scale.y/8);
  applyTile();
  ground.userData.plotWidthMetres=plot.width;
  ground.userData.plotHeightMetres=plot.height;
  ground.userData.plotCentre=[plot.centreX,plot.centreZ];
  ground.userData.plotLoops=plot.loops.length;
  // The plot arrives after the first frame, so the camera may still be framing an
  // empty scene from the origin; the workspace re-fits once the island is known.
  document.dispatchEvent(new Event('ground-plot-ready'));
}).catch(error=>{ground.userData.plotError=String(error&&error.stack||error);});
async function loadGameGroundMaterial(){
  // The page can be opened while the game resources are still being verified,
  // so a transient refusal keeps retrying instead of settling on the preview.
  for(let attempt=1;;attempt++){
    try{
      const data=await fetchGround();
      const metres=Number(data.tileMetres);
      if(Number.isFinite(metres)&&metres>0)tileCm=metres*100;
      descriptor=data.descriptor;
      cliff=data.cliff??null;
      ground.userData.tileMetres=metres;
      ground.userData.groundMaterial=descriptor?.name??null;
      ground.userData.groundSource=descriptor?.source??null;
      ground.userData.rimMaterial=cliff?.name??data.cliffSource??null;
      await ensureMaterial('preview');
      if(wanted!=='preview')await ensureMaterial(wanted).catch(e=>{ground.userData.qualityError=e.message;});
      applyMaterial();
      delete ground.userData.error;
      ground.userData.groundState=ground.userData.source==='game-terrain'?'ready':'pending-material';
      return {textured:Boolean(materials.preview),tileMetres:metres};
    }catch(e){
      ground.userData.error=e.message;
      ground.userData.groundState='error';
      if(!e.retryable||attempt>=80){
        descriptor=null;applyMaterial();
        return {textured:false,error:e.message};
      }
      ground.userData.retry=attempt;
      await wait(Math.min(15000,2000+attempt*500));
    }
  }
}
let started=false,resolveReady;
const ready=new Promise(resolve=>{resolveReady=resolve;});
function startGameMaterials(){
  if(started)return ready;
  started=true;
  loadGameGroundMaterial().then(resolveReady,error=>resolveReady({textured:false,error:String(error)}));
  return ready;
}
if(!deferGameMaterials)startGameMaterials();
fitToFurniture(new T.Group());return {ground,ready,startGameMaterials,fitToFurniture,
  async materialForQuality(quality){await ready;return await ensureMaterial(quality)??fallback;},
  async setTextureQuality(quality){
    wanted=quality;await ready;await ensureMaterial(quality);
    if(wanted===quality){applyMaterial();ground.userData.textureQuality=quality;}
  },
  get topMaterial(){return Array.isArray(ground.material)?ground.material[0]:ground.material;},
  update:level=>updateQuality(textureQualityForLevel(level)),
  updateTextureQuality:updateQuality};
  function updateQuality(quality){
    ground.userData.level=quality;
    if(quality!==wanted){wanted=quality;applyMaterial();}
    // Keep retrying whenever the level's material is still missing: the first
    // frames run before the ground descriptor arrives.
    if(descriptor&&!materials[quality])ensureMaterial(quality).catch(e=>{ground.userData.qualityError=e.message;});
  }
}
