import assert from 'node:assert/strict';
import {mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';

const cwd=mkdtempSync(join(tmpdir(),'nikki-scene-'));
const cli=fileURLToPath(new URL('../scripts/scene-cli.mjs',import.meta.url));
const write=(name,data)=>writeFileSync(join(cwd,name),JSON.stringify(data));
const read=name=>JSON.parse(readFileSync(join(cwd,name),'utf8'));
function run(expected,...args){
  const result=spawnSync(process.execPath,[cli,...args],{
    cwd,encoding:'utf8',env:{...process.env,NIKKI_TABLES:cwd}
  });
  assert.equal(result.status,expected,result.stderr);
  return result.stdout;
}
try{
  write('furniture_catalog.json',{42:{name:'试验石'}});
  write('save_validation_rules.json',{
    constraints:{42:{scaleRange:[.7,1.3],rotationAllowed:{x:false,y:false,z:true}}},
    polygons:{demo:[[0,0],[100,0],[100,100],[0,100]]},dyeSchemes:{}
  });
  assert.match(run(0,'search','试验'),/试验石/);
  const add={op:'add',id:42,position:[50,20,0],rotation:[0,30,0],scale:[1,1,1]};
  const edit={...add,op:'edit',id:1,position:[60,30,20]};
  for(const key of ['PlaceInfo','Snapshots']){
    write('起点.json',{[key]:[],other:7});
    write('steps.json',[add,edit]);
    run(0,'replay','起点.json',key+'.json','steps.json');
    run(0,'replay','起点.json',key+'1.json','steps.json','1');
    run(0,'edit',key+'1.json',key+'2.json','1','60','30','20','30','1','1','1');
    assert.deepEqual(read(key+'.json'),read(key+'2.json'));
    assert.equal(read(key+'.json').other,7);
    run(0,'check',key+'.json');
    run(1,'replay','起点.json',key+'.json','steps.json','0');
    assert.equal(read(key+'.json')[key].length,1);
  }
  for(const change of [{position:[-1,10,0]},{scale:[1,1,2]},{rotation:[10,0,0]},{id:2}]){
    write('steps.json',[add,{...edit,...change}]);
    run(1,'replay','起点.json','失败.json','steps.json');
    assert.equal(existsSync(join(cwd,'失败.json')),false);
  }
  const block=1170000554;
  write('furniture_catalog.json',{[block]:{name:'正方积木'}});
  const rules=read('save_validation_rules.json');
  rules.constraints[block]=rules.constraints[42];
  write('save_validation_rules.json',rules);
  for(const key of ['PlaceInfo','Snapshots']){
    write('empty.json',{[key]:[]});
    write('blocks.json',[{...add,id:block,scale:[1.2,.77,1.05]},{...edit,scale:[.79,1.21,.98]}]);
    run(0,'replay','empty.json',key+'block.json','blocks.json');
    const row=read(key+'block.json')[key][0];
    if(row.furnitureInfo)assert.deepEqual(row.furnitureInfo.trans.scale,{x:1.21,y:.79,z:.98});
    else assert.deepEqual(row.Scale,{X:1.21,Y:.79,Z:.98});
  }
  write('furniture_catalog.json',{42:{name:'试验石',economy:{load:20,offers:[
    {method:'特殊币购买',currency:'乐园基石',pack:5,price:60}
  ]}}});
  const stats=JSON.parse(run(0,'stats','PlaceInfo.json','--json'));
  assert.equal(stats.totalLoad,20);
  assert.deepEqual(stats.currencies,{乐园基石:60});
  run(0,'stats','PlaceInfo.json','--base','Snapshots.json','--json','--out','清单.json');
  assert.equal(read('清单.json').needed,0);
  run(1,'stats','PlaceInfo.json','--out','清单.json');
  assert.match(run(0,'stats','Snapshots.json'),/负载 20/);
  write('重复摆放.json',{PlaceInfo:[{ItemID:42},{ItemID:42},{ItemID:42}]});
  const repeated=JSON.parse(run(0,'stats','重复摆放.json','--json'));
  assert.equal(repeated.totalLoad,40);
  assert.equal(repeated.items[0].repeatLoad,10);
  assert.equal(repeated.items[0].subtotal,40);
  console.log('Scene CLI tests passed');
}finally{rmSync(cwd,{recursive:true,force:true});}
