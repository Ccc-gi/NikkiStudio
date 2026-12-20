import assert from 'node:assert/strict';

const calls=[];
let fail=false;
globalThis.fetch=async url=>{
  calls.push(String(url));
  if(!String(url).startsWith('/api/item/'))return new Response('{}');
  if(fail)return new Response(JSON.stringify({error:'retry me'}),{status:400});
  const id=String(url).split('/').at(-1).split('?')[0];
  return new Response(JSON.stringify({mapping:{[id]:{path:'/asset/v/model.glb'}},materials:{},dye:{configs:{},parts:{}}}));
};
const {prepareItem,clearPreparedItems}=await import('../frontend/item_prepare.js');
await Promise.all([prepareItem(1),prepareItem('1')]);
await prepareItem(1);
assert.equal(calls.filter(url=>url.startsWith('/api/item/')).length,1);
assert.equal(calls[0],'/api/item/1?prepare=1');
fail=true;
await assert.rejects(prepareItem(2),/retry me/);
fail=false;
await prepareItem(2);
clearPreparedItems();
await prepareItem(1);
assert.equal(calls.filter(url=>url.startsWith('/api/item/')).length,4);

const {updateDyeManifest,furnitureDyeConfig,furnitureDyeContext}=await import('../frontend/furniture_materials.js');
await updateDyeManifest({configs:{1:{old:true}},parts:{1:[{offset:3}]},materials:{}});
await updateDyeManifest({configs:{2:{new:true}},parts:{2:[{offset:7}]},materials:{}},{merge:true});
assert.deepEqual(await furnitureDyeConfig(1),{old:true});
assert.deepEqual(await furnitureDyeConfig(2),{new:true});
assert.equal((await furnitureDyeContext(1,[],0)).offset,3);
assert.equal((await furnitureDyeContext(2,[],0)).offset,7);
console.log('PASS item preparation coalescing, warm reuse, retry, invalidation and independent dye offsets');

const {prepareScene}=await import('../frontend/scene_prepare.js');
let polls=0,streaming=false;
const complete={materials:{},dye:{},mapping:{},allSeconds:1};
globalThis.fetch=async url=>{
  if(url==='/api/session')return Response.json({token:'test'});
  if(url==='/api/prepare-scene')return Response.json({id:7});
  if(url==='/api/status?fast=1')return Response.json({});
  assert.equal(url,'/api/scene-result');
  polls++;
  const running=streaming&&polls===1;
  return Response.json({id:7,running,geometry:{early:true},result:running?null:complete});
};
assert.deepEqual(await prepareScene([{id:1}],()=>{}),complete);
assert.equal(polls,1,'a completed task with geometry needs no second poll');
polls=0;streaming=true;
const firstResult=await prepareScene([{id:1}],()=>{});
assert.ok(firstResult.early);
assert.deepEqual(await firstResult.completion,complete);
assert.equal(polls,2,'a running job still streams its early geometry');
