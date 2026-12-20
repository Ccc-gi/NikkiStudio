// Offline document edits using the same identity, coordinate and validation code as Nikki Studio.
import {readFileSync,writeFileSync} from 'node:fs';
import {SaveDocument} from '../frontend/save_document.js';
import {blockScaleAxes} from '../frontend/block_scale.js';
import {estimate,reportText,describeItem} from '../frontend/furniture_economy.js';
import {validateSave,validationItem,validateItems} from '../frontend/save_validation.js';

const usage = `node scripts/scene-cli.mjs
  search 物品名或编号
  check 输入.json
  stats 输入.json [--buy] [--base 已有存档.json] [--json] [--out 新文件]
    默认合成优先，--buy 成品购买优先。--base 按同款数量抵扣，负载始终统计整个输入存档。
  add 输入.json 输出.json 物品ID X Y Z Yaw Sx Sy Sz [Pitch Roll]
  edit 输入.json 输出.json 实例ID X Y Z Yaw Sx Sy Sz [Pitch Roll]
  replay 输入.json 输出.json 步骤.json [执行步数]
坐标为厘米，角度为度。输出必须为新文件。默认读取本地 8769 服务，可用 NIKKI_PORT 指定端口或 NIKKI_TABLES 指定表目录。
步骤数组中的每项含 op (add/edit)、id、position [X,Y,Z]、rotation [Pitch,Yaw,Roll] 和 scale [X,Y,Z]。基础积木的缩放按编辑器局部宽、深、高输入。`;
const read = file => JSON.parse(readFileSync(file,'utf8').replace(/^\uFEFF/,''));
async function table(name) {
  if (process.env.NIKKI_TABLES) return read(process.env.NIKKI_TABLES+'/'+name+'.json');
  const port=Number(process.env.NIKKI_PORT??8769);
  if(!Number.isInteger(port)||port<1||port>65535) throw Error('NIKKI_PORT 端口无效');
  const response=await fetch('http://127.0.0.1:'+port+'/'+name+'.json');
  if(!response.ok) throw Error(name+' HTTP '+response.status);
  return response.json();
}
function assertValid(report) {
  const issues=Object.entries(report).filter(([,v])=>Array.isArray(v)&&v.length);
  if(issues.length) throw Error(JSON.stringify(Object.fromEntries(issues)));
}
function vector(a) {
  if(!Array.isArray(a)||a.length!==3||!a.every(Number.isFinite)) throw Error('需要三个有限数值');
  return {x:a[0],y:a[1],z:a[2]};
}
function apply(doc,step,rules,catalog) {
  const {op,id}=step;
  if(!Number.isSafeInteger(id)||id<=0) throw Error('ID 无效');
  const position=vector(step.position),rotation=vector(step.rotation),scale=vector(step.scale);
  let index;
  if(op==='add'){
    if(!catalog[id]) throw Error('物品不在目录内');
    index=doc.add(id,position,rotation);
  }else if(op==='edit'){
    index=doc.rows.findIndex(row=>Number(row.InstanceID??row.instanceID)===id);
    if(index<0) throw Error('找不到实例 '+id);
  }else throw Error('未知操作 '+op);
  const row=doc.rows[index];
  const itemId=row.furnitureInfo?.cfg_item_id??row.ItemID;
  doc.transform(index,{position,rotation,scale:blockScaleAxes(itemId,scale)});
  const item=validationItem(doc.rows[index],index);
  if(step.item!=null && step.item!==item.id) throw Error('物品类型不匹配');
  if(step.instance!=null && step.instance!==Number(item.instance)) throw Error('实例编号不匹配');
  assertValid(validateItems([item],rules));
}
async function main([op,input,output,...args]) {
  if(!op||op==='--help') return console.log(usage);
  if(op==='stats'){
    if(!input) throw Error(usage);
    const options=[output,...args].filter(v=>v!==undefined);
    let buy=false,json=false,base,file;
    while(options.length){
      const key=options.shift();
      if(key==='--buy') buy=true;
      else if(key==='--json') json=true;
      else if(key==='--base' && options.length) base=read(options.shift());
      else if(key==='--out' && options.length) file=options.shift();
      else throw Error(usage);
    }
    const catalog=await table('furniture_catalog');
    if(!Object.values(catalog).some(v=>v.economy))
      throw Error('目录缺少负载和配方数据，请重启新版编辑器服务或更新 NIKKI_TABLES。');
    const result=estimate(read(input),catalog,{buy,base});
    const text=json?JSON.stringify(result,null,2):reportText(result);
    if(file) writeFileSync(file,text+'\n',{flag:'wx'});
    else console.log(text);
    return;
  }
  const rules=await table('save_validation_rules');
  if(op==='search'){
    for(const [id,v] of Object.entries(await table('furniture_catalog')))
      if((id+v.name).includes(input??'')) console.log(id,v.name,JSON.stringify(rules.constraints[id]??null),describeItem(v.economy));
    return;
  }
  const doc=new SaveDocument(read(input));
  const check=()=>assertValid(validateSave(doc.data,rules));
  check();
  if(op==='check') return console.log('校验通过',doc.rows.length);
  let steps;
  if(op==='replay'&&[1,2].includes(args.length)){
    steps=read(args[0]);
    const count=Number(args[1]??steps.length);
    if(!Array.isArray(steps)||!Number.isInteger(count)||count<0||count>steps.length) throw Error('步骤或步数无效');
    steps=steps.slice(0,count);
  }else if(['edit','add'].includes(op)&&[8,10].includes(args.length)){
    const [id,x,y,z,yaw,sx,sy,sz,pitch=0,roll=0]=args.map(Number);
    steps=[{op,id,position:[x,y,z],rotation:[pitch,yaw,roll],scale:[sx,sy,sz]}];
  }else throw Error(usage);
  const catalog=await table('furniture_catalog');
  steps.forEach((step,i)=>{
    try{apply(doc,step,rules,catalog);}
    catch(error){throw Error('第 '+(i+1)+' 步 '+JSON.stringify(step)+' '+error.message);}
  });
  check();
  writeFileSync(output,doc.serialize(),{flag:'wx'});
  console.log('完成',steps.length,'步，共',doc.rows.length,'件，校验通过。',output);
}
main(process.argv.slice(2)).catch(error=>{console.error(error.message);process.exitCode=1;});
