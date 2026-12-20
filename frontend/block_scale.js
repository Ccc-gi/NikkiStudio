// The twelve basic blocks share a quarter-turn mesh root. Their saved scale is
// in mesh axes, while the editor handle scales the actor above that rotation.
// The exchange is its own inverse. Never rotate the position or the height.
export function isBuildingBlock(id){
  const n=Number(id);
  return Number.isInteger(n)&&n>=1170000554&&n<=1170000565;
}

export function blockScaleAxes(id,{x,y,z}){
  return isBuildingBlock(id)?{x:y,y:x,z}:{x,y,z};
}

export function saveScaleToScene(id,scale){
  const {x,y,z}=blockScaleAxes(id,scale);
  return [x,z,y];
}

export function sceneScaleToSave(id,scale){
  return blockScaleAxes(id,{x:scale.x,y:scale.z,z:scale.y});
}

// Only an explicit migration changes existing save data. Native game layouts
// and earlier Studio layouts have no reliable distinguishing flag.
export function legacyBlockPatches(rows){
  const patches=[];
  rows.forEach((row,index)=>{
    const info=row.furnitureInfo;
    if(!isBuildingBlock(info?.cfg_item_id??row.ItemID))return;
    const scale=info?info.trans?.scale:row.Scale;
    const [x,y]=info?['x','y']:['X','Y'];
    if(!scale||!Number.isFinite(scale[x])||!Number.isFinite(scale[y])||scale[x]===scale[y])return;
    const after=structuredClone(row);
    const next=info?after.furnitureInfo.trans.scale:after.Scale;
    [next[x],next[y]]=[scale[y],scale[x]];
    patches.push({index,before:structuredClone(row),after});
  });
  return patches;
}
