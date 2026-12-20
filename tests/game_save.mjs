import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {prepareGameSave} from '../frontend/game_save.js';
import {SaveDocument} from '../frontend/save_document.js';
import {installGameFiles,latestBuildRecord,saveGameFiles,writeGameSave} from '../frontend/workspace_game_files.js';

const name='BUILD_SAVEDATA_123.json';
const storage={getItem:()=>null,setItem:()=>{}};
const old={PlaceInfo:[
  {ItemID:101,InstanceID:1,Location:{X:1,Y:2,Z:3},Rotation:{Pitch:4,Yaw:5,Roll:6},
    Scale:{X:.8,Y:1,Z:1.2},ColorMap:{1:12,2:20},GroupID:5,TempInfo:{test:'中文'}},
  {ItemID:102,InstanceID:2,AttachID:1}
]};
const before=structuredClone(old);
const disk={NeedRestore:false,Snapshots:[{instanceID:1,furnitureInfo:{cfg_item_id:99}}]};
const convert=data=>prepareGameSave(storage,name,data,disk);
const next=convert(old);
assert.deepEqual(old,before);
assert.deepEqual(Object.keys(next).sort(),['NeedRestore','Snapshots']);
assert.equal(next.NeedRestore,true);
assert.deepEqual(next.Snapshots[0],{
  bIsAdd:false,instanceID:3,extra:{TempInfo:{test:'中文'}},
  furnitureInfo:{cfg_item_id:101,group_id:5,attach_id:0,colors:[12],
    trans:{position:{x:1,y:2,z:3},rotation:{x:4,y:5,z:6},scale:{x:.8,y:1,z:1.2}}}
});
const child=next.Snapshots[1].furnitureInfo;
assert.equal(child.attach_id,3);
assert.deepEqual(child.colors,[0]);
assert.deepEqual(child.trans.scale,{x:1,y:1,z:1});
assert.deepEqual(convert({Snapshots:{}}),{NeedRestore:true,Snapshots:[]});
assert.deepEqual(convert({PlaceInfo:{}}),{NeedRestore:true,Snapshots:[]});
assert.deepEqual(prepareGameSave(storage,name,next.Snapshots,next),next);
const native=structuredClone(next);
native.meta={keep:true};
native.Snapshots[0].furnitureInfo.trans.position.future=123;
native.Snapshots[0].furnitureInfo.future={nested:true};
native.Snapshots[0].custom=42;
assert.deepEqual(prepareGameSave(storage,name,native,next),native);
assert.throws(()=>convert({PlaceInfo:[{InstanceID:1}]}),/物品编号/);
assert.throws(()=>prepareGameSave(storage,name,old,{}),/Snapshots/);

function file(name,value,lastModified=0){
  return {name,kind:'file',value,requestPermission:async()=>'granted',
    async getFile(){const text=this.value;return {lastModified,text:async()=>text};},
    async createWritable(){
      let pending;
      return {write:async text=>{pending=text;},close:async()=>{this.value=pending;this.onClose?.();},abort:async()=>{}};
    }};
}
const backups=[];
const dir={async getDirectoryHandle(key){
  assert.equal(key,'NikkiStudioBackups');
  return {async getFileHandle(filename){
    const f=file(filename,'');backups.push(f);return f;
  }};
}};
const rec=file('99.record','[]',21);
const parent={async getDirectoryHandle(key){
  assert.equal(key,'BuildRecord');
  return {values:()=>[file('100.record','[]',3),rec,file('notes.record','not a save',50)]};
}};
assert.equal(await latestBuildRecord(null),null);
const record=await latestBuildRecord(parent);
assert.equal(record.handle,rec);
const original=JSON.stringify(disk);
const target=file(name,original);
const args={storage,dir,target,original,data:old};
await assert.rejects(writeGameSave(dir,target,JSON.stringify(old),original),/Snapshots/);
assert.equal(backups.length,0);
await saveGameFiles(args);
assert.deepEqual(JSON.parse(target.value),next);
assert.equal(rec.value,'[]');
assert.equal(backups[0].value,original);
target.value=original;
const result=await saveGameFiles({...args,record});
assert.equal(result.warning,null);
assert.equal(result.text,target.value);
assert.deepEqual(JSON.parse(rec.value),next.Snapshots);
assert.deepEqual(backups.slice(-2).map(b=>b.value),['[]',original]);
target.value=original;
await assert.rejects(saveGameFiles({...args,record}),/修改/);
assert.equal(target.value,original);
rec.value='[]';
target.onClose=()=>{rec.value='new';};
const partial=await saveGameFiles({...args,record});
assert.match(partial.warning,/未同步/);
assert.equal(rec.value,'new');
assert.deepEqual(JSON.parse(target.value),next);
assert.deepEqual(old,before);
console.log('PASS: game format conversion, optional record sync, backups and competing writes');

// Drive the actual toolbar handlers against in-memory files and a dirty editor document.
async function exerciseTargetRefresh(){
  const elements=new Map();
  const find=selector=>{
    if(!elements.has(selector))elements.set(selector,element());
    return elements.get(selector);
  };
  function element(){
    const classes=new Set();
    return {children:[],querySelector:find,append(){},setAttribute(){},
      replaceChildren(...items){this.children=items;},
      classList:{toggle:(c,on)=>on?classes.add(c):classes.delete(c),remove:c=>classes.delete(c),contains:c=>classes.has(c)}};
  }
  const game=file(name,original),source=file('我的设计.json',JSON.stringify(old));
  const root={...dir,name:'BuildData',values:()=>[game]};
  const doc=new SaveDocument(old,source.name);
  doc.transform(0,{position:{x:700,y:2,z:3},rotation:{x:4,y:5,z:6},scale:{x:.8,y:1,z:1.2}});
  const snapshot=structuredClone(doc),messages=[],loaded=[],saved=[];
  const sample=JSON.parse(readFileSync(new URL('../examples/hanami-arc.json',import.meta.url),'utf8'));
  const exampleDoc=new SaveDocument(sample,'example.json');
  assert.equal(exampleDoc.rows.length,2907);
  assert.equal(new Set(exampleDoc.rows.map(r=>r.ItemID)).size,95);
  assert.deepEqual(exampleDoc.rows[0].Scale,{X:1.2,Y:.77,Z:1.05});
  assert.deepEqual(JSON.parse(exampleDoc.serialize()),sample);
  let poll,accept=true,fetchCount=0,exampleData=sample;
  const mocks={
    document:{querySelector:find,createElement:element,addEventListener(){}},
    window:{showDirectoryPicker:async()=>root,showOpenFilePicker:async()=>[source]},
    setInterval:fn=>{poll=fn;},localStorage:storage,confirm:()=>accept,
    fetch:async url=>{
      assert.equal(url,'/examples/hanami-arc.json');
      fetchCount++;
      return {ok:true,json:async()=>exampleData};
    }
  };
  const originals=Object.getOwnPropertyDescriptors(globalThis);
  for(const [key,value] of Object.entries(mocks))Object.defineProperty(globalThis,key,{value,configurable:true});
  try{
    installGameFiles({getDocument:()=>doc,isReady:()=>true,notify:m=>messages.push(m),
      validate:callback=>callback(doc.data,false,false),onSaved:(...a)=>saved.push(a),
      loadDocument:(...a)=>loaded.push(a)});
    await find('#importSave').onclick();
    assert.equal(loaded.length,1);
    await find('#chooseGameDirectory').onclick();
    const pick=()=>find('#gameSaveList').children[0].onclick();
    const refresh=()=>find('#refreshGameTarget').onclick(),save=()=>find('#saveGame').onclick();
    const stale=()=>find('#gameChip').classList.contains('has-update');
    await pick();
    const backupCount=backups.length;
    const latest=JSON.stringify({Snapshots:[{instanceID:500,furnitureInfo:{cfg_item_id:77}}]});
    game.value=latest;
    await poll();
    assert.ok(stale());
    await pick();
    await save();
    assert.ok(stale(),'re-selecting the same save must not silently accept external changes');
    assert.equal(saved.length,0);
    for(const invalid of ['{','{"wrong":true}']){
      game.value=invalid;
      await refresh();
      assert.match(messages.at(-1),/更新写入目标失败/);
      assert.ok(stale());
    }
    game.value=latest;
    await refresh();
    assert.equal(stale(),false);
    assert.equal(find('#gameFileUpdate').textContent,'');
    assert.equal(game.value,latest);
    assert.equal(loaded.length,1,'refresh must not load or render a document');
    assert.equal(saved.length,0);
    assert.deepEqual(structuredClone(doc),snapshot);
    assert.ok(doc.dirty);
    game.value=JSON.stringify({Snapshots:[]});
    await save();
    assert.ok(stale(),'another change after refresh must block writing');
    assert.equal(backups.length,backupCount);
    assert.equal(saved.length,0);
    game.value=latest;
    await refresh();
    await save();
    assert.equal(backups.length,backupCount+1);
    assert.equal(backups.at(-1).value,latest);
    const result=JSON.parse(game.value).Snapshots;
    assert.deepEqual(result.map(r=>r.instanceID),[501,502]);
    assert.equal(result[0].furnitureInfo.trans.position.x,700);
    assert.equal(result[1].furnitureInfo.attach_id,501);
    assert.deepEqual(structuredClone(doc),snapshot);
    assert.equal(saved.length,1);
    await poll();
    assert.equal(stale(),false);
    await find('#loadGameSave').onclick();
    assert.deepEqual(loaded.at(-1),[JSON.parse(game.value),name]);
    assert.equal(loaded.length,2);

    // Re-open a writable file with a game target selected before trying the sample.
    await find('#importSave').onclick();
    const openExample=()=>find('#openExample').onclick();
    assert.equal(find('#saveGame').disabled,false);
    accept=false;
    assert.equal(await openExample(),false);
    assert.equal(fetchCount,0);
    accept=true;
    exampleData={PlaceInfo:[]};
    assert.equal(await openExample(),false);
    assert.equal(loaded.length,3);
    assert.equal(find('#saveGame').disabled,false);
    assert.deepEqual(structuredClone(doc),snapshot);

    exampleData=sample;
    assert.equal(await openExample(),true);
    assert.deepEqual(loaded.at(-1),[sample,'花落无声·弧檐版.json',{example:true}]);
    assert.equal(find('#saveGame').disabled,true);
    let saveAsCount=0;
    find('#exportSave').click=()=>{saveAsCount++;};
    await find('#saveDocument').onclick();
    await save();
    assert.equal(saveAsCount,1);
    assert.equal(source.value,JSON.stringify(old));
    assert.equal(backups.length,backupCount+1);
    assert.equal(saved.length,1);
  }finally{
    for(const key of Object.keys(mocks)){
      if(originals[key])Object.defineProperty(globalThis,key,originals[key]);
      else delete globalThis[key];
    }
  }
}
await exerciseTargetRefresh();
console.log('PASS: bundled example, dirty cancellation, invalid data and detached save targets');
console.log('PASS: refresh target without rebuilding, preserve edits, reject stale writes and back up latest version');
