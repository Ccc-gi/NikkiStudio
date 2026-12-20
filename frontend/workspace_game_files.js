import {prepareGameSave} from './game_save.js';
import {saveRows} from './save_validation.js';
import {reserveSaveIdentities} from './save_identity.js';
export const saveName = /^(BUILD|WORLDBUILD)_SAVEDATA_(\d+)\.json$/;
async function locateBuildData(root) {
  if(root.name==='BuildData')return {dir:root,parent:null};
  for(const parts of [['X6Game','Saved','SavedData'],['Saved','SavedData'],['SavedData'],[]]){
    try{
      let parent=root;
      for(const part of parts)parent=await parent.getDirectoryHandle(part);
      return {dir:await parent.getDirectoryHandle('BuildData'),parent};
    }catch(e){if(!['NotFoundError','TypeMismatchError'].includes(e.name))throw e;}
  }
  throw Error('没有找到 BuildData，请选择游戏安装目录、X6Game 或 BuildData 文件夹。');
}
export async function findBuildDirectory(root){return (await locateBuildData(root)).dir;}
export async function latestBuildRecord(parent){
  if(!parent)return null;
  let records;
  try{records=await parent.getDirectoryHandle('BuildRecord');}
  catch(e){if(e.name==='NotFoundError')return null;throw e;}
  let latest=null;
  for await(const handle of records.values()){
    if(handle.kind!=='file'||!/^\d+\.record$/.test(handle.name))continue;
    const file=await handle.getFile();
    if(!latest||file.lastModified>latest.file.lastModified)latest={handle,file};
  }
  if(!latest)return null;
  return {handle:latest.handle,original:await latest.file.text()};
}
export async function listGameSaves(dir){
  const saves=[];for await(const handle of dir.values()){const match=handle.name.match(saveName);if(handle.kind!=='file'||!match||match[2].length===13)continue;const file=await handle.getFile();saves.push({handle,name:handle.name,modified:file.lastModified});}
  return saves.sort((a,b)=>b.modified-a.modified);
}
async function write(handle,text){const writable=await handle.createWritable();try{await writable.write(text);await writable.close();}catch(e){await writable.abort().catch(()=>{});throw e;}}
const refreshHint='请在顶部存档列表中选择“保留场景，更新写入目标”或重新载入游戏存档。';
async function backupOriginal(dir,target,expected){
  const before=await (await target.getFile()).text();
  if(before!==expected)throw Error('游戏已修改这个存档。'+refreshHint);
  const backupDir=await dir.getDirectoryHandle('NikkiStudioBackups',{create:true});
  const name=target.name.replace(/\.json$/, '')+'_'+Date.now()+'.json';
  await write(await backupDir.getFileHandle(name,{create:true}),before);
}
async function checkUnchanged(handle,expected){
  if(await (await handle.getFile()).text()!==expected)throw Error('备份期间游戏更新了存档。'+refreshHint);
}
export async function writeGameSave(dir,target,text,expected,record=null){
  const data=JSON.parse(text);
  if(data.NeedRestore!==true||!Array.isArray(data.Snapshots)||'PlaceInfo' in data)throw Error('写入游戏需要新版 Snapshots 存档');
  if(record){
    if(!target.name.startsWith('BUILD_')||!/^\d+\.record$/.test(record.handle.name)||!Array.isArray(JSON.parse(record.original)))throw Error('BuildRecord 格式异常，已取消写入');
    if(await record.handle.requestPermission({mode:'readwrite'})!=='granted')throw Error('未获得 BuildRecord 写入权限');
    await backupOriginal(dir,record.handle,record.original);
  }
  await backupOriginal(dir,target,expected);
  if(record)await checkUnchanged(record.handle,record.original);
  await checkUnchanged(target,expected);
  await write(target,text);
  return text;
}
export async function saveGameFiles({storage,dir,target,data,original,record=null}){
  const prepared=prepareGameSave(storage,target.name,data,JSON.parse(original));
  const text=await writeGameSave(dir,target,JSON.stringify(prepared,null,2),original,record);
  // Two file handles cannot commit atomically. Never claim the main write failed
  // or roll it back over newer game data if the optional second write fails.
  if(record){
    try{
      await checkUnchanged(record.handle,record.original);
      await write(record.handle,JSON.stringify(prepared.Snapshots));
    }catch(e){return {text,warning:'BuildRecord 未同步：'+e.message};}
  }
  return {text,warning:null};
}
function handleStore(action,value){return new Promise((resolve,reject)=>{const request=indexedDB.open('nikki-studio-files',1);request.onupgradeneeded=()=>request.result.createObjectStore('handles');request.onerror=()=>reject(request.error);request.onsuccess=()=>{const db=request.result,tx=db.transaction('handles',action==='get'?'readonly':'readwrite'),store=tx.objectStore('handles'),req=action==='get'?store.get('game'):store.put(value,'game');tx.oncomplete=()=>{resolve(req.result);db.close();};tx.onerror=()=>{reject(tx.error);db.close();};};});}
export function installGameFiles({getDocument,loadDocument,validate,notify,onSaved,isReady,canOpenExample=()=>true}){
  const choose=document.querySelector('#chooseGameDirectory'),save=document.querySelector('#saveGame'),saveAs=document.querySelector('#exportSave'),saveDoc=document.querySelector('#saveDocument'),importBtn=document.querySelector('#importSave');
  const example=document.querySelector('#openExample');
  const wrap=document.createElement('div');wrap.className='game-chip-wrap';
  wrap.innerHTML=`<button class="game-chip" id="gameChip" aria-haspopup="true" aria-expanded="false"><span class="game-chip-dot"></span><span class="game-chip-text" id="gameChipText">连接游戏目录</span><span class="game-chip-caret">▾</span></button>
    <div class="game-popover" id="gamePopover" hidden>
      <div class="game-popover-head">游戏存档<small id="gameDirectoryStatus"></small></div>
      <div class="game-save-list" id="gameSaveList" role="listbox" aria-label="游戏存档目标"></div>
      <p class="game-popover-update" id="gameFileUpdate" role="status"></p>
      <button id="refreshGameTarget" title="只读取所选存档的最新版本，点击“保存到游戏存档”时才会覆盖">保留场景，更新写入目标</button>
      <button id="loadGameSave">载入游戏存档</button>
    </div>`;
  document.querySelector('.toolbar').append(wrap);
  const chip=wrap.querySelector('#gameChip'),chipText=wrap.querySelector('#gameChipText'),popover=wrap.querySelector('#gamePopover'),list=wrap.querySelector('#gameSaveList'),label=wrap.querySelector('#gameDirectoryStatus'),load=wrap.querySelector('#loadGameSave'),update=wrap.querySelector('#gameFileUpdate');
  const refreshTarget=wrap.querySelector('#refreshGameTarget');
  let dir=null,root=null,parent=null,saves=[],selected='',baseline=null,busy=false,polling=false,fileHandle=null;
  const target=()=>saves.find(s=>s.name===selected)?.handle;
  // 当前存档文件的句柄。打开或另存为时更新，决定 Ctrl+S 写回哪里；载入游戏存档后清空。
  const JSON_TYPES=[{description:'存档 JSON',accept:{'application/json':['.json']}}];
  function download(text,name){const url=URL.createObjectURL(new Blob([text],{type:'application/json'})),a=document.createElement('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);}
  async function writeAs(text,suggestedName){
    if(!window.showSaveFilePicker){download(text,suggestedName);return{name:suggestedName,downloaded:true};}
    const handle=await window.showSaveFilePicker({suggestedName,types:JSON_TYPES});
    await write(handle,text);fileHandle=handle;
    return{name:handle.name,downloaded:false};
  }
  async function prepareExport(data,doc,revision){
    if(!target())return data;
    const exportTarget=target(),directory=dir,current=await(await exportTarget.getFile()).text();
    if(getDocument()!==doc||doc.revision!==revision||dir!==directory||selected!==exportTarget.name)throw Error('工作区或目标已经改变，请重新导出');
    if(current!==baseline)throw Error('游戏存档已更新。'+refreshHint);
    return reserveSaveIdentities(localStorage,exportTarget.name,data,JSON.parse(current)).data;
  }
  function openPopover(open){popover.hidden=!open;chip.setAttribute('aria-expanded',String(open));}
  // The baseline belongs to the selected file, independently of the open document.
  function setBaseline(text,message=''){
    baseline=text;
    update.textContent=message;
    chip.classList.remove('has-update');
  }
  function showUpdate(stale){
    chip.classList.toggle('has-update',stale);
    update.textContent=stale?'游戏存档已更新。确认保存前不会覆盖原文件。':'';
  }
  function render(){
    const connected=!!dir,ready=isReady(),doc=getDocument();
    const hasScene=ready&&(doc.rows.length>0||doc.dirty);
    chip.classList.toggle('is-connected',connected);
    chipText.textContent=connected?(selected||root.name+' / BuildData'):'连接游戏目录';
    chip.title=connected?root.name+' / BuildData · 点击查看游戏存档':'连接游戏目录';
    save.disabled=!connected||!target()||baseline===null||busy||!ready;
    list.inert=busy;
    refreshTarget.hidden=!ready;
    refreshTarget.disabled=busy||!target()||!ready;
    refreshTarget.classList.toggle('primary',hasScene);
    load.disabled=busy||!target();
    load.classList.toggle('primary',!hasScene);
    load.textContent=hasScene?'载入游戏存档（替换场景）':'载入游戏存档';
    choose.disabled=busy;
    example.disabled=busy||!ready;
    if(!connected)openPopover(false);
  }
  async function scan(){
    const directory=dir,files=await listGameSaves(directory);
    if(directory!==dir||busy)return;
    saves=files;
    if(selected&&!target()){
      selected='';
      setBaseline(null,'原目标存档已移除，请确认新的目标');
    }
    list.replaceChildren(...(saves.length?saves.map(s=>{const b=document.createElement('button');b.type='button';b.className='game-save';b.textContent=s.name;b.setAttribute('role','option');b.setAttribute('aria-selected',String(s.name===selected));b.onclick=()=>pick(s.name);return b;}):[Object.assign(document.createElement('p'),{textContent:'未检测到正式存档，请先在游戏中导出，再回到这里。'})]));
    label.textContent=root.name+' / BuildData'+(saves.length?' · '+saves.length+' 个存档':'');
    render();
  }
  async function pick(name){
    if(busy||(name===selected&&baseline!==null))return;
    selected=name;
    setBaseline(null);
    for(const option of list.children)option.setAttribute('aria-selected',String(option.textContent===name));
    busy=true;render();
    try{setBaseline(await(await target().getFile()).text());}
    catch(e){notify('读取存档失败：'+e.message);}
    finally{busy=false;render();}
  }
  async function establish(handle){
    const found=await locateBuildData(handle);
    root=handle;dir=found.dir;parent=found.parent;saves=[];selected='';
    list.replaceChildren();setBaseline(null);render();
    await scan();
  }
  choose.onclick=async()=>{if(!window.showDirectoryPicker){notify('连接游戏目录需要使用 Edge 或 Chrome 打开此页面；另存为仍可下载 JSON。');return;}try{const handle=await window.showDirectoryPicker({mode:'readwrite',id:'nikki-game-directory'});await establish(handle);await handleStore('put',handle).catch(()=>{});notify('游戏目录已连接，请载入目标存档，或保存当前工作区到所选目标。');}catch(e){if(e.name!=='AbortError')notify('连接失败：'+e.message);}finally{render();}};
  chip.onclick=()=>{if(!dir)return choose.click();if(popover.hidden)render();openPopover(popover.hidden);};
  document.addEventListener('pointerdown',event=>{if(!popover.hidden&&!wrap.contains(event.target))openPopover(false);});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&!popover.hidden){openPopover(false);chip.focus();}});
  async function openExample(){
    const doc=getDocument(),revision=doc?.revision;
    if(busy)return false;
    if((doc&&!isReady())||!canOpenExample()){
      notify('请先完成场景加载或当前放置操作。');
      return false;
    }
    if(doc?.dirty&&!confirm('打开《花落无声·弧檐版》会替换当前场景，未保存的修改将丢失。继续打开？'))return false;
    busy=true;render();
    const wasDisabled=importBtn.disabled;
    importBtn.disabled=true;
    try{
      const response=await fetch('/examples/hanami-arc.json',{cache:'no-store'});
      if(!response.ok)throw Error('找不到随附的基础存档');
      const raw=await response.json();
      if(!Array.isArray(raw?.PlaceInfo)||!raw.PlaceInfo.length)throw Error('基础存档格式无效');
      if(getDocument()!==doc||doc?.revision!==revision||(doc&&!isReady())||!canOpenExample()){
        throw Error('工作区已改变，请重新打开');
      }
      // A sample starts as an independent document, even if a file or a
      // game write target was previously selected. Keep directory permission.
      fileHandle=null;
      selected='';
      setBaseline(null);
      for(const item of list.children)item.setAttribute('aria-selected','false');
      openPopover(false);
      await loadDocument(raw,'花落无声·弧檐版.json',{example:true});
      notify('已打开基础存档《花落无声·弧檐版》。修改后请另存为副本。');
      return true;
    }catch(e){
      notify('基础存档载入失败：'+e.message);
      return false;
    }finally{
      importBtn.disabled=wasDisabled;
      busy=false;render();
    }
  }
  example.onclick=openExample;
  async function readSelected(keepScene){
    if(busy||!target()||(keepScene&&!isReady()))return;
    if(!keepScene&&getDocument()?.dirty&&!confirm('当前工作区有未保存修改，载入游戏存档会替换这些修改。继续载入？'))return;
    const handle=target(),directory=dir,doc=getDocument();
    busy=true;render();
    try{
      const text=await(await handle.getFile()).text(),raw=JSON.parse(text);
      if(directory!==dir||selected!==handle.name)throw Error('目标存档已改变，请重新选择');
      if(getDocument()!==doc)throw Error('工作区已改变，请重新操作');
      if(keepScene){
        const count=saveRows(raw).length;
        setBaseline(text);
        notify(`已读取最新存档（${count} 件物品）。当前场景已保留，尚未写入游戏。`);
      }else{
        await loadDocument(raw,handle.name);
        fileHandle=null;
        setBaseline(text);
        notify('已载入游戏存档：'+handle.name);
      }
      openPopover(false);
    }catch(e){notify((keepScene?'更新写入目标失败：':'载入失败：')+e.message);}
    finally{busy=false;render();}
  }
  refreshTarget.onclick=()=>readSelected(true);
  load.onclick=()=>readSelected(false);
  save.onclick=async()=>{
    if(busy||!target()||baseline===null||!isReady())return;
    const doc=getDocument(),revision=doc.revision,handle=target(),directory=dir;
    const changed=()=>getDocument()!==doc||doc.revision!==revision||directory!==dir||selected!==handle.name;
    try{
      if(await handle.requestPermission({mode:'readwrite'})!=='granted')throw Error('未获得存档写入权限');
      const original=await(await handle.getFile()).text();
      if(changed())throw Error('工作区或目标已经改变，请重新保存');
      if(original!==baseline){
        showUpdate(true);
        openPopover(true);
        throw Error('游戏存档已更新。'+refreshHint);
      }
      let candidate=null;
      if(handle.name.startsWith('BUILD_')){
        try{candidate=await latestBuildRecord(parent);}
        catch(e){notify('无法读取 BuildRecord，仅保存主存档：'+e.message);}
      }
      if(changed())throw Error('工作区或目标已经改变，请重新保存');
      await validate(async(data,corrected,syncRecord)=>{
        if(busy||changed())throw Error('工作区或目标已经改变，请重新保存');
        busy=true;render();
        try{
          const record=syncRecord?candidate:null;
          const {text,warning}=await saveGameFiles({storage:localStorage,dir:directory,target:handle,data,original,record});
          setBaseline(text,warning??'');
          onSaved(doc,revision,corrected,handle.name);
          notify('已保存到游戏存档：'+handle.name+'；原文件已备份到 NikkiStudioBackups。'+
            (warning??(record?'已同步 '+record.handle.name:''))
          );
        }finally{busy=false;render();}
      },'保存到游戏存档：'+handle.name,candidate?.handle.name);
    }catch(e){notify('保存失败：'+e.message);}
  };
  saveAs.onclick=async()=>{if(!isReady())return;const doc=getDocument(),revision=doc.revision;try{validate(async(data,corrected)=>{if(getDocument()!==doc||doc.revision!==revision)throw Error('工作区已经改变，请重新保存');const text=JSON.stringify(await prepareExport(data,doc,revision),null,2);const written=await writeAs(text,doc.name.replace(/\.json$/i,'')+(corrected?'_validated':'_edited')+'.json');onSaved(doc,revision,corrected,written.name);notify(written.downloaded?'已提交存档下载，请在浏览器下载列表确认文件。':'已另存为：'+written.name);},'另存为存档');}catch(e){if(e.name!=='AbortError')notify('另存为失败：'+e.message);}};
  saveDoc.onclick=async()=>{if(!isReady())return;if(!fileHandle)return saveAs.click();const doc=getDocument(),revision=doc.revision,name=fileHandle.name;try{validate(async(data,corrected)=>{if(getDocument()!==doc||doc.revision!==revision)throw Error('工作区已经改变，请重新保存');await write(fileHandle,JSON.stringify(await prepareExport(data,doc,revision),null,2));onSaved(doc,revision,corrected,name);notify('已保存：'+name);},'保存存档');}catch(e){if(e.name!=='AbortError')notify('保存失败：'+e.message);}};
  importBtn.onclick=async()=>{if(!window.showOpenFilePicker)return document.querySelector('#save').click();try{const[handle]=await window.showOpenFilePicker({types:JSON_TYPES,multiple:false});const file=await handle.getFile();const raw=JSON.parse(await file.text());fileHandle=handle;await loadDocument(raw,file.name);notify('已打开存档：'+file.name);}catch(e){if(e.name!=='AbortError')notify('打开失败：'+e.message);}};
  async function poll(){
    if(!dir||busy||polling||document.hidden)return;
    polling=true;
    try{
      await scan();
      const handle=target(),before=baseline;
      if(busy||!handle||before===null)return;
      const text=await(await handle.getFile()).text();
      if(busy||target()!==handle||baseline!==before)return;
      if(text!==before||chip.classList.contains('has-update'))showUpdate(text!==before);
    }catch(e){if(!busy)update.textContent='目录读取失败，请重新选择游戏目录';}
    finally{polling=false;}
  }
  setInterval(poll,2500);
  handleStore('get').then(async handle=>{if(handle&&await handle.queryPermission({mode:'readwrite'})==='granted')await establish(handle);else if(handle)chipText.textContent='游戏目录授权待恢复';}).catch(()=>{});
  render();return {refresh:render,openExample};
}
