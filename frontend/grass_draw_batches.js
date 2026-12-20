import * as T from 'three';
import {markInstanceRange} from './instance_passes.js';
import {copyGrassRun} from './grass_visibility.js';
import {nativeLevels,chooseNativeLevel,nativeLodSettings} from './native_lod.js';
import {vegetationSettings} from './vegetation_settings.js';

// Tiles retain immutable resident data and their existing density/culling rules.
// Only their selected draw prefixes are joined, once per field/material. Hidden
// tile buffers stay on the CPU; GPU capacity follows the visible draw budget.
class GrassDrawBatch {
  constructor({group,sources,materials,bounds,onRender,ownTiles=true}){
    this.group=group;this.sources=sources;this.materials=materials;this.bounds=bounds;
    this.onRender=onRender;this.tiles=[];this.meshes=[];this.layout=[];this.capacity=0;
    this.ownTiles=ownTiles;
    this.requested=true;this.enabled=false;this.force=true;
    this.lodLevel=0;
  }
  compatible(){return !this.materials.some(m=>m?.transparent)&&!this.sources.some(s=>s.geometry.morphAttributes.position?.length||Object.values(s.geometry.attributes).some(a=>a.isInstancedBufferAttribute));}
  add(tile){this.tiles.push(tile);const previous=this.enabled;this.setEnabled(this.requested);if(this.ownTiles&&!this.enabled&&!previous)for(const mesh of tile.batches)this.group.add(mesh);}
  setEnabled(value){
    this.requested=Boolean(value);const next=this.requested&&this.tiles.length>1&&this.compatible();if(next===this.enabled)return;
    this.enabled=next;this.force=true;
    if(next)for(let i=0;i<this.meshes.length;i++){const source=this.tiles[0]?.batches[i];if(source){this.meshes[i].castShadow=source.castShadow;this.meshes[i].receiveShadow=source.receiveShadow;this.meshes[i].material=source.material;}}
    if(this.ownTiles)for(const tile of this.tiles)for(let i=0;i<tile.batches.length;i++){
      const mesh=tile.batches[i];
      if(next){mesh.removeFromParent();mesh.dispose();}else{if(this.meshes[i]){mesh.castShadow=this.meshes[i].castShadow;mesh.receiveShadow=this.meshes[i].receiveShadow;mesh.material=this.meshes[i].material;}this.group.add(mesh);}
    }
    for(const mesh of this.meshes){if(next)this.group.add(mesh);else mesh.removeFromParent();}
    this.group.updateWorldMatrix(true,true);
  }
  setMaterials(materials){this.materials=materials;for(let i=0;i<this.meshes.length;i++)this.meshes[i].userData.renderMaterial=this.meshes[i].material=materials[i];this.setEnabled(this.requested);}
  ensureCapacity(count){
    if(count<=this.capacity)return;
    this.capacity=Math.max(16,2**Math.ceil(Math.log2(count)));
    const shadowFlags=this.meshes.map(mesh=>({cast:mesh.castShadow,receive:mesh.receiveShadow,material:mesh.material}));
    for(const mesh of this.meshes){mesh.removeFromParent();mesh.dispose();}
    this.meshes=this.sources.map((source,i)=>{
      const mesh=new T.InstancedMesh(source.geometry,shadowFlags[i]?.material??this.materials[i],this.capacity);
      mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
      mesh.instanceColor=new T.InstancedBufferAttribute(new Float32Array(this.capacity*3),3).setUsage(T.DynamicDrawUsage);
      mesh.castShadow=shadowFlags[i]?.cast??this.tiles[0]?.batches[i].castShadow??false;
      mesh.receiveShadow=shadowFlags[i]?.receive??this.tiles[0]?.batches[i].receiveShadow??true;
      mesh.raycast=()=>{};mesh.matrixAutoUpdate=false;
      mesh.boundingBox=this.bounds.clone();mesh.boundingSphere=this.bounds.getBoundingSphere(new T.Sphere());
      mesh.userData.renderMaterial=this.materials[i];mesh.userData.isHomeGrass=true;mesh.userData.grassDrawBatch=true;
      mesh.userData.surfaceDecorations=Boolean(this.group.userData.surfaceDecorations);mesh.onBeforeRender=this.onRender;
      this.group.add(mesh);return mesh;
    });
    this.force=true;
  }
  update(entries,camera=null,fixedLevel=null){
    if(!entries.length){
      this.lodLevel=fixedLevel??0;
      for(const mesh of this.meshes){mesh.count=0;mesh.visible=false;}
      return;
    }
    let level=0;
    const count=Math.min(...this.sources.map(source=>nativeLevels(source.geometry).length));
    if(fixedLevel!==null)level=fixedLevel;
    else if(camera&&count>1&&nativeLodSettings.enabled){
      level=count-1;const centre=new T.Vector3(),forward=camera.getWorldDirection(new T.Vector3()),sphere=new T.Sphere(),scale=this.group.matrixWorld.getMaxScaleOnAxis();
      for(const {tile,distance} of entries){
        if(distance<vegetationSettings.near){level=0;break;}
        centre.copy(tile.center).applyMatrix4(this.group.matrixWorld).applyMatrix4(camera.matrixWorldInverse);
        const radius=(tile.maxTuftRadius??1)*scale;
        const depth=Math.max(0,-centre.z-tile.radius*scale);
        sphere.center.copy(camera.position).addScaledVector(forward,depth+radius);sphere.radius=radius;
        level=Math.min(level,chooseNativeLevel(sphere,camera,count,this.lodLevel));
      }
    }
    if(this.tiles.some(tile=>tile.batches.some(mesh=>mesh.castShadow)))level=0;
    this.lodLevel=level;
    if(!this.enabled){for(const {tile} of entries)tile.batches.forEach((mesh,i)=>{mesh.geometry=nativeLevels(this.sources[i].geometry)[level];});return;}
    let total=0;
    for(const {tile} of entries){
      const first=tile.batches[0];
      if(first.visible)total+=first.count;
    }
    this.ensureCapacity(total);
    let offset=0,index=0;
    for(const {tile} of entries){
      const first=tile.batches[0],count=first.count;
      if(!first.visible||!count)continue;
      const slot=this.layout[index]??={versions:[]};
      const moved=this.force||slot.tile!==tile||slot.offset!==offset;
      for(let part=0;part<this.meshes.length;part++){
        const mesh=this.meshes[part],source=tile.batches[part];
        const matrix=source.instanceMatrix,colour=source.instanceColor;
        const changed=moved||matrix.version!==slot.versions[2*part]||colour.version!==slot.versions[2*part+1];
        // Keep the old prefix when an unchanged tile grows, and retain writes
        // across frames where this cell was culled or drawn in a larger batch.
        const start=changed?0:slot.count;
        if(start<count){
          copyGrassRun(mesh,matrix.array,colour.array,start,offset+start,count-start);
          markInstanceRange(mesh.instanceMatrix,offset+start,offset+count);
          markInstanceRange(mesh.instanceColor,offset+start,offset+count);
        }
        slot.versions[2*part]=matrix.version;slot.versions[2*part+1]=colour.version;
      }
      slot.tile=tile;slot.offset=offset;slot.count=count;
      index++;offset+=count;
    }
    this.layout.length=index;this.force=false;
    for(let part=0;part<this.meshes.length;part++){
      const mesh=this.meshes[part];
      mesh.geometry=nativeLevels(this.sources[part].geometry)[level];
      mesh.count=total;mesh.visible=total>0;mesh.matrixWorld.copy(this.group.matrixWorld);
    }
  }
  get drawCount(){return this.enabled?this.meshes.filter(mesh=>mesh.visible).length:this.ownTiles?this.tiles.reduce((sum,tile)=>sum+tile.batches.filter(mesh=>mesh.visible&&mesh.count>0).length,0):0;}
  dispose(){for(const mesh of this.meshes){mesh.removeFromParent();mesh.dispose();}this.meshes=[];this.tiles=[];this.layout=[];}
}

// Limit consolidation to neighbouring 2x2 tiles. A single world-sized batch
// degrades near-view depth ordering and creates large moving upload ranges.
export class GrassDrawBatches {
  constructor(options){this.options=options;this.cells=new Map();this.byTile=new WeakMap();this.requested=true;this.farCells=new Map();this.farMerging=true;}
  get enabled(){return this.requested&&!this.options.materials.some(m=>m?.transparent);}
  get meshes(){return [...this.cells.values(),...this.farCells.values()].flatMap(cell=>cell.meshes);}
  add(tile){
    const key=tile.drawCell??'0';let cell=this.cells.get(key);
    if(!cell){cell=new GrassDrawBatch({...this.options,bounds:new T.Box3()});cell.entries=[];cell.key=key;cell.proxy={batches:cell.meshes};cell.setEnabled(this.requested);this.cells.set(key,cell);}
    cell.bounds.union(tile.drawBounds??this.options.bounds);
    for(const mesh of cell.meshes){mesh.boundingBox.copy(cell.bounds);cell.bounds.getBoundingSphere(mesh.boundingSphere);}
    this.byTile.set(tile,cell);cell.add(tile);
  }
  update(entries,camera=null){
    for(const cell of this.cells.values())cell.entries.length=0;
    for(const entry of entries)this.byTile.get(entry.tile).entries.push(entry);
    for(const cell of this.cells.values())cell.update(cell.entries,camera);
    for(const cell of this.farCells.values()){cell.entries.length=0;for(const mesh of cell.meshes)mesh.visible=false;}
    if(!this.requested||!this.farMerging||!camera)return;
    // Nearby cells retain their small batches and depth ordering. Distant
    // cells that already chose the SAME native LOD can share one draw without
    // changing a single selected tuft, its geometry, material or wind phase.
    for(const cell of this.cells.values()){
      if(!cell.enabled||!cell.entries.length||!cell.meshes.some(m=>m.visible&&m.count))continue;
      if(cell.entries.some(entry=>!(entry.distance>=72)))continue;
      const coords=String(cell.key).split(',').map(Number);if(coords.length!==2||!coords.every(Number.isFinite))continue;
      const key=Math.floor(coords[0]/4)+','+Math.floor(coords[1]/4)+':'+cell.lodLevel;
      let far=this.farCells.get(key);
      if(!far){far=new GrassDrawBatch({...this.options,bounds:new T.Box3(),ownTiles:false});far.members=new Set();far.entries=[];far.level=cell.lodLevel;this.farCells.set(key,far);}
      cell.proxy.batches=cell.meshes;
      if(!far.members.has(cell)){far.members.add(cell);far.add(cell.proxy);}
      far.bounds.union(cell.bounds);
      far.entries.push({tile:cell.proxy});
    }
    for(const far of this.farCells.values()){
      if(far.entries.length<2)continue;
      for(const mesh of far.meshes){mesh.boundingBox.copy(far.bounds);far.bounds.getBoundingSphere(mesh.boundingSphere);}
      far.update(far.entries,null,far.level);
      if(far.enabled)for(const entry of far.entries)for(const mesh of entry.tile.batches)mesh.visible=false;
    }
  }
  setEnabled(value){this.requested=Boolean(value);for(const cell of this.cells.values())cell.setEnabled(value);for(const cell of this.farCells.values())for(const mesh of cell.meshes)mesh.visible=false;}
  setFarMerging(value){this.farMerging=Boolean(value);}
  setMaterials(materials){this.options.materials=materials;for(const cell of [...this.cells.values(),...this.farCells.values()])cell.setMaterials(materials);}
  get drawCount(){let count=0;for(const cell of [...this.cells.values(),...this.farCells.values()])count+=cell.drawCount;return count;}
  dispose(){for(const cell of [...this.cells.values(),...this.farCells.values()])cell.dispose();this.cells.clear();this.farCells.clear();}
}
