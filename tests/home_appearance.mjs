import assert from 'node:assert/strict';
import {createGraphicsSettings,normalizeGraphics} from '../frontend/graphics_settings.js';
import {createAppearanceSwitcher} from '../frontend/home_appearance.js';

const pending=new Map(),shown=[],status={dataset:{}};
let texture='preview';
const skin=id=>({id,setTextureQuality:async value=>{texture=value;}});
const switcher=createAppearanceSwitcher({
  load:id=>new Promise((resolve,reject)=>pending.set(id,{resolve,reject})),
  apply:(next,previous)=>shown.push([next.id,previous?.id]),quality:()=>texture,status
});
const first=switcher.select(1),second=switcher.select(2);
await Promise.resolve();
pending.get(2).resolve(skin(2));
assert.equal(await second,true);
pending.get(1).resolve(skin(1));
assert.equal(await first,false);
assert.deepEqual(shown,[[2,undefined]]);
await switcher.select(1);
assert.deepEqual(shown.at(-1),[1,2]);
const failed=switcher.select(3);
await Promise.resolve();
pending.get(3).reject(Error('missing model'));
await assert.rejects(failed,/missing model/);
assert.equal(status.dataset.state,'failed');
assert.equal(shown.at(-1)[0],1);
const retry=switcher.select(3);
await Promise.resolve();
pending.get(3).resolve(skin(3));
await retry;
await switcher.setTextureQuality('original');
assert.equal(texture,'original');
assert.equal(status.dataset.state,'ready');
console.log('PASS public appearance selection, cached return, failed retry and latest selection wins');

const saved=new Map();
const storage={getItem:key=>saved.get(key)??null,setItem:(key,value)=>saved.set(key,value)};
const settings=createGraphicsSettings(storage);
settings.set('publicAppearance',3);
settings.applyPreset('light');
assert.equal(settings.values.publicAppearance,3);
assert.equal(createGraphicsSettings(storage).values.publicAppearance,3);
assert.equal(normalizeGraphics({publicAppearance:999}).publicAppearance,1);
