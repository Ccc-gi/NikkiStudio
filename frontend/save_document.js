// Own the complete save document. Rendering is a projection, never the export source.
const copy = value => structuredClone(value);
export class SaveDocument {
  constructor(raw, name='家园存档.json') {
    const empty=v=>v!==null&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===0;
    this.key=Array.isArray(raw)?null:['Snapshots','PlaceInfo'].find(k=>Array.isArray(raw?.[k])||empty(raw?.[k]));
    if(!Array.isArray(raw)&&!this.key)throw Error('存档需要 Snapshots 或 PlaceInfo 数组');
    this.emptyObjectCollection=!!this.key&&empty(raw[this.key]);
    this.data=copy(raw);this.name=name;this.undoStack=[];this.redoStack=[];this.revision=0;this.savedRevision=0;this.nextRevision=1;
    // Every id the loaded save already used is an id the game already knows.
    this.curves=[];
    this.idFloor=Math.max(0,...this.rows.map(r=>Number(r.instanceID??r.InstanceID)||0));
  }
  // Editor-session metadata lives outside data/serialize and shares game undo.
  recordChange(change){
    change.curvesBefore=copy(this.curves);
    const rows=this.curves.length?new Map(this.rows.map(row=>[String(row.instanceID??row.InstanceID),row])):null;
    for(const curve of this.curves){
      curve.members=curve.members.filter(member=>{
        const row=rows.get(String(member.id));
        if(row&&JSON.stringify(row)===member.signature)return true;
        if(!curve.excluded.includes(member.key))curve.excluded.push(member.key);
        return false;
      });
    }
    change.curvesAfter=copy(this.curves);this.undoStack.push(change);
  }
  commitCurve(record,generated){
    const existing=this.curves.find(c=>c.id===record.id),before=copy(this.data),curvesBefore=copy(this.curves);
    const linked=new Set((existing?.members??[]).map(m=>String(m.id)));
    const previous=new Map((existing?.members??[]).map(m=>[m.key,m.id]));
    const excluded=new Set(existing?.excluded??[]);
    const kept=this.rows.filter(row=>!linked.has(String(row.instanceID??row.InstanceID)));
    const members=[],added=[];
    for(const item of generated){
      if(excluded.has(item.key))continue;
      const row=copy(item.row),id=previous.get(item.key)??this.nextId();
      if(row.furnitureInfo){row.instanceID=id;row.bIsAdd=true;row.furnitureInfo.group_id=0;row.furnitureInfo.attach_id=0;}else row.InstanceID=id;
      members.push({id,key:item.key,signature:JSON.stringify(row)});added.push(row);
    }
    this.rows.splice(0,this.rows.length,...kept,...added);
    const next={...copy(record),excluded:[...excluded],members};
    if(existing)this.curves[this.curves.indexOf(existing)]=next;else this.curves.push(next);
    const revision=this.nextRevision++;
    this.undoStack.push({label:existing?'修改曲线阵列':'生成曲线阵列',before,after:copy(this.data),curvesBefore,curvesAfter:copy(this.curves),from:this.revision,to:revision});
    if(this.undoStack.length>30)this.undoStack.shift();
    this.changedIndices=null;this.revision=revision;this.redoStack=[];
    return added.map((_,i)=>kept.length+i);
  }
  removeCurve(id){
    const curve=this.curves.find(c=>c.id===id);if(!curve)return false;
    const before=copy(this.data),curvesBefore=copy(this.curves),ids=new Set(curve.members.map(m=>String(m.id)));
    const kept=this.rows.filter(row=>!ids.has(String(row.instanceID??row.InstanceID)));
    this.rows.splice(0,this.rows.length,...kept);this.curves=this.curves.filter(c=>c.id!==id);
    const revision=this.nextRevision++;
    this.undoStack.push({label:'删除曲线阵列',before,after:copy(this.data),curvesBefore,curvesAfter:copy(this.curves),from:this.revision,to:revision});
    if(this.undoStack.length>30)this.undoStack.shift();
    this.changedIndices=null;this.revision=revision;this.redoStack=[];return true;
  }
  get data(){return this.emptyObjectCollection&&this.rows.length===0?{...this._data,[this.key]:{}}:this._data;}
  set data(value){this._data=value;if(this.key&&value[this.key]!==null&&!Array.isArray(value[this.key])&&Object.keys(value[this.key]).length===0)value[this.key]=[];}
  get rows(){return this.key?this._data[this.key]:this._data;}
  get dirty(){return this.revision!==this.savedRevision;}
  dyeMany(changes){
    const patches=changes.map(({index,colors})=>{
      const before=copy(this.rows[index]),after=copy(before);
      if(after.furnitureInfo)after.furnitureInfo.colors=copy(colors);
      else if(after.extra?.ColorMap!==undefined&&after.ColorMap===undefined)after.extra.ColorMap=copy(colors);
      else after.ColorMap=copy(colors);
      return {index,before,after};
    }).filter(p=>JSON.stringify(p.before)!==JSON.stringify(p.after));
    if(!patches.length)return false;
    const revision=this.nextRevision++;
    for(const p of patches)this.rows[p.index]=copy(p.after);
    this.recordChange({label:'修改染色',patches,from:this.revision,to:revision});
    if(this.undoStack.length>30)this.undoStack.shift();
    this.changedIndices=patches.map(p=>p.index);this.revision=revision;this.redoStack=[];return true;
  }
  commit(label, mutate){const before=copy(this.data);mutate(this.rows);const after=copy(this.data);if(JSON.stringify(before)===JSON.stringify(after))return false;const revision=this.nextRevision++;this.recordChange({label,before,after,from:this.revision,to:revision});if(this.undoStack.length>30)this.undoStack.shift();this.revision=revision;this.redoStack=[];return true;}
  undo(){const c=this.undoStack.pop();if(!c)return;if(c.splices)this.applySplices(c.splices,true);else if(c.patches)for(const p of c.patches)this.rows[p.index]=copy(p.before);else if(c.index!==undefined)this.rows[c.index]=copy(c.before);else this.data=copy(c.before);this.changedIndices=c.patches?c.patches.map(p=>p.index):c.index!==undefined?[c.index]:null;this.curves=copy(c.curvesBefore??this.curves);this.revision=c.from;this.redoStack.push(c);return c.label;}
  redo(){const c=this.redoStack.pop();if(!c)return;if(c.splices)this.applySplices(c.splices,false);else if(c.patches)for(const p of c.patches)this.rows[p.index]=copy(p.after);else if(c.index!==undefined)this.rows[c.index]=copy(c.after);else this.data=copy(c.after);this.changedIndices=c.patches?c.patches.map(p=>p.index):c.index!==undefined?[c.index]:null;this.curves=copy(c.curvesAfter??this.curves);this.revision=c.to;this.undoStack.push(c);return c.label;}
  transform(index, value){const before=copy(this.rows[index]),row=copy(before);if(row.furnitureInfo){const t=row.furnitureInfo.trans??={};for(const k of ['position','rotation','scale'])t[k]={...t[k],...value[k]};}else{row.Location={...row.Location,X:value.position.x,Y:value.position.y,Z:value.position.z};row.Rotation={...row.Rotation,Pitch:value.rotation.x,Yaw:value.rotation.y,Roll:value.rotation.z};row.Scale={...row.Scale,X:value.scale.x,Y:value.scale.y,Z:value.scale.z};}if(JSON.stringify(before)===JSON.stringify(row))return false;const revision=this.nextRevision++;this.rows[index]=row;this.recordChange({label:'修改变换',index,before,after:copy(row),from:this.revision,to:revision});if(this.undoStack.length>30)this.undoStack.shift();this.changedIndices=[index];this.revision=revision;this.redoStack=[];return true;}
  transformMany(changes){
    // Prepare all patches before modifying the document; one gesture is one undo.
    const patches=changes.map(({index,value})=>{
      const before=copy(this.rows[index]),after=copy(before);
      if(after.furnitureInfo){const t=after.furnitureInfo.trans??={};for(const k of ['position','rotation','scale'])t[k]={...t[k],...value[k]};}
      else{after.Location={...after.Location,X:value.position.x,Y:value.position.y,Z:value.position.z};after.Rotation={...after.Rotation,Pitch:value.rotation.x,Yaw:value.rotation.y,Roll:value.rotation.z};after.Scale={...after.Scale,X:value.scale.x,Y:value.scale.y,Z:value.scale.z};}
      return{index,before,after};
    }).filter(p=>JSON.stringify(p.before)!==JSON.stringify(p.after));
    return this.commitTransformPatches(patches);
  }
  commitTransformPatches(patches){
    if(!patches.length)return false;
    const revision=this.nextRevision++;
    for(const p of patches)this.rows[p.index]=copy(p.after);
    this.recordChange({label:'修改变换',patches,from:this.revision,to:revision});
    if(this.undoStack.length>30)this.undoStack.shift();this.changedIndices=patches.map(p=>p.index);this.revision=revision;this.redoStack=[];return true;
  }
  // The game keys an item by instance id and keeps its own type for any id it has
  // seen, so a new row must never take an id the loaded save already used -- not
  // even one freed by a delete. The floor is that save's high-water mark.
  nextId(){return this.idFloor=Math.max(this.idFloor,...this.rows.map(r=>Number(r.instanceID??r.InstanceID)||0))+1;}
  // The game keys an item by its instance id and not by the item field: for an id
  // it has already seen it keeps the type it remembers and ignores what the row
  // says. A row landing on an id the save being overwritten uses for a different
  // item therefore comes back as that item, so it is given a fresh id above every
  // id either side has used, and anything attached to it moves along with it.
  // Rows that already agree with that save are left alone. Not an undo step: the
  // game assigned these identities, the user did not.
  alignInstanceIds(existing){
    const rows=Array.isArray(existing)?existing:existing?.Snapshots??existing?.PlaceInfo??[];
    const known=new Map();
    for(const row of rows){const id=Number(row.instanceID??row.InstanceID);if(Number.isFinite(id))known.set(id,row.furnitureInfo?.cfg_item_id??row.ItemID);}
    let top=this.idFloor;
    for(const row of this.rows)top=Math.max(top,Number(row.instanceID??row.InstanceID)||0);
    for(const id of known.keys())top=Math.max(top,id);
    const moved=new Map();
    for(const row of this.rows){
      const id=Number(row.instanceID??row.InstanceID),other=known.get(id);
      if(other!==undefined&&other!==(row.furnitureInfo?.cfg_item_id??row.ItemID))moved.set(id,++top);
    }
    if(!moved.size)return 0;
    for(const row of this.rows){
      const id=Number(row.instanceID??row.InstanceID);
      if(moved.has(id)){if(row.furnitureInfo)row.instanceID=moved.get(id);else row.InstanceID=moved.get(id);}
      if(row.furnitureInfo&&moved.has(row.furnitureInfo.attach_id))row.furnitureInfo.attach_id=moved.get(row.furnitureInfo.attach_id);
      if(moved.has(row.attach_id))row.attach_id=moved.get(row.attach_id);
    }
    const currentRows=new Map(this.rows.map(row=>[String(row.instanceID??row.InstanceID),row]));
    for(const curve of this.curves)for(const member of curve.members){
      member.id=moved.get(Number(member.id))??member.id;
      const row=currentRows.get(String(member.id));if(row)member.signature=JSON.stringify(row);
    }
    this.idFloor=top;return moved.size;
  }
  // Several rows arrive as one gesture, so they share a single undo step. Each
  // gets a fresh instance id; grouping is dropped the same way duplicate does.
  addItems(entries){
    if(!entries.length)return [];
    let id=this.nextId();const start=this.rows.length;
    const added=entries.map(entry=>{
      const row=copy(entry);
      if(row.furnitureInfo){row.instanceID=id++;row.furnitureInfo.group_id=0;}
      else row.InstanceID=id++;
      return row;
    });
    this.idFloor=Math.max(this.idFloor,id-1);
    this.commitSplices('放置预设',[{index:start,removed:[],added}]);
    return added.map((_,i)=>start+i);
  }
  duplicate(index){return this.duplicateMany([index])[0];}
  // The game writes bIsAdd on the rows it just registered, so a row the editor
  // creates carries it too and the export looks like one the game wrote itself.
  // It is not what decides whether a type is kept: a row is reconciled by
  // instance id alone, which is why nextId must not reuse one.
  add(item,position,rotation={x:0,y:0,z:0}){
    const id=this.nextId(),index=this.rows.length;
    const row=this.key==='PlaceInfo'
      ?{ItemID:Number(item),InstanceID:id,Location:{X:position.x,Y:position.y,Z:position.z},
        Rotation:{Pitch:rotation.x,Yaw:rotation.y,Roll:rotation.z},Scale:{X:1,Y:1,Z:1}}
      :{bIsAdd:true,instanceID:id,furnitureInfo:{group_id:0,attach_id:0,cfg_item_id:Number(item),colors:[0],
        trans:{position:copy(position),rotation:copy(rotation),scale:{x:1,y:1,z:1}}},extra:{TempInfo:{}}};
    this.commitSplices('添加物品',[{index,removed:[],added:[row]}]);
    return index;
  }
  applySplices(splices,undo=false){
    const ordered=[...splices].sort((a,b)=>undo?a.index-b.index:b.index-a.index);
    for(const p of ordered)this.rows.splice(p.index,(undo?p.added:p.removed).length,...copy(undo?p.removed:p.added));
  }
  commitSplices(label,splices){
    if(!splices.length)return false;
    this.applySplices(splices);const revision=this.nextRevision++;
    this.recordChange({label,splices,from:this.revision,to:revision});
    if(this.undoStack.length>30)this.undoStack.shift();this.revision=revision;this.redoStack=[];this.changedIndices=null;return true;
  }
  remove(index){return this.removeMany([index]);}
  removeMany(indices){return this.commitSplices('删除物品',[...new Set(indices)].sort((a,b)=>a-b).map(index=>({index,removed:[copy(this.rows[index])],added:[]})));}
  duplicateMany(indices,positions=null,rotations=null){
    let id=this.nextId();const start=this.rows.length;
    const added=indices.map((index,i)=>{const row=copy(this.rows[index]);if(row.furnitureInfo){row.instanceID=id++;row.bIsAdd=true;if(positions)row.furnitureInfo.trans.position={...row.furnitureInfo.trans.position,...positions[i]};else row.furnitureInfo.trans.position.x+=100;row.furnitureInfo.attach_id=0;row.furnitureInfo.group_id=0;}else{row.InstanceID=id++;if(positions)row.Location={...row.Location,X:positions[i].x,Y:positions[i].y,Z:positions[i].z};else row.Location.X+=100;}if(rotations){const r=rotations[i];if(row.furnitureInfo)row.furnitureInfo.trans.rotation=copy(r);else row.Rotation={...row.Rotation,Pitch:r.x,Yaw:r.y,Roll:r.z};}return row;});
    this.idFloor=Math.max(this.idFloor,id-1);
    this.commitSplices('复制物品',added.length?[{index:start,removed:[],added}]:[]);return added.map((_,i)=>start+i);
  }
  serialize(){return JSON.stringify(this.data,null,2);}
}
