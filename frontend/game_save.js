import {saveRows,dyeCodes} from './save_validation.js';
import {dyeColorsForRow} from './furniture_dye.js';
import {reserveSaveIdentities} from './save_identity.js';

function number(value,fallback){
  const n=Number(value??fallback);
  if(!Number.isFinite(n))throw Error('存档包含无效数值，无法写入游戏');
  return n;
}

function snapshot(row){
  const nested=row.furnitureInfo;
  const item=Number(nested?.cfg_item_id??row.ItemID);
  if(!Number.isSafeInteger(item)||item<=0)throw Error('游戏存档物品编号无效');
  const colors=dyeCodes(dyeColorsForRow(row));
  const info=nested??{};
  const trans=info.trans??{};
  const vector=(part,legacy,keys,defaultValue)=>({
    ...part,
    x:number(part?.x??legacy?.[keys[0]],defaultValue),
    y:number(part?.y??legacy?.[keys[1]],defaultValue),
    z:number(part?.z??legacy?.[keys[2]],defaultValue)
  });
  // Keep native extension fields in place. Legacy per-item metadata belongs in extra.
  const result=nested?row:{extra:{...row}};
  if(!nested){
    for(const key of ['ItemID','InstanceID','GroupID','AttachID','attach_id','Location','Rotation','Scale','ColorMap']){
      delete result.extra[key];
    }
  }
  const axes=['X','Y','Z'];
  return {
    ...result,bIsAdd:false,instanceID:number(row.instanceID??row.InstanceID),extra:result.extra??{},
    furnitureInfo:{
      ...info,cfg_item_id:item,group_id:number(info.group_id??row.GroupID,0),
      attach_id:number(info.attach_id??row.AttachID??row.attach_id,0),
      colors:colors.length?colors:[0],
      trans:{
        ...trans,
        position:vector(trans.position,row.Location,axes,0),
        rotation:vector(trans.rotation,row.Rotation,['Pitch','Yaw','Roll'],0),
        scale:vector(trans.scale,row.Scale,axes,1)
      }
    }
  };
}

// Only the game write path requires BuildData. Never change the editor document.
export function prepareGameSave(storage,name,data,current){
  saveRows(current); // Refuse to replace an unrecognized target file.
  const output=Array.isArray(data)?{}:{...data};
  delete output.PlaceInfo;
  output.NeedRestore=true;
  output.Snapshots=saveRows(data).map(snapshot);
  // Normalize AttachID before remapping so it follows its parent's new identity.
  return reserveSaveIdentities(storage,name,output,current).data;
}
