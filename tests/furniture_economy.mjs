import assert from 'node:assert/strict';
import {estimate,describeItem,reportText,itemLoad,loadSummary,removalLoad} from '../frontend/furniture_economy.js';

const product={method:'普通货币购买',currency:'万象星实',price:90,pack:1};
const special={method:'特殊币购买',currency:'乐园基石',price:400,pack:10};
const recipe={output:6,materials:[{id:10,name:'鱼',raw:7,unit:'kg'},{id:11,name:'花',raw:5,unit:'个'}]};
const catalog={
  1:{name:'地板',economy:{load:65,recipe,offers:[product]}},
  2:{name:'栏杆',economy:{load:100,offers:[special]}},
  3:{name:'树',economy:{load:0,transplant:true}},
  4:{name:'田',economy:{offers:[product,{...product,price:10}]}},
  5:{name:'限时',economy:{offers:[{...special,stop:1800000000}]}},
};
const rows=(n,id)=>Array.from({length:n},()=>({ItemID:id}));
const scene={Snapshots:[...rows(7,1),...rows(11,2),...rows(5,3)]};
const all=estimate(scene,catalog);
assert.equal(all.totalLoad,863);
assert.equal(all.totalLoad,all.items.reduce((n,r)=>n+r.subtotal,0));
assert.equal(all.items.find(r=>r.id==='1').repeatLoad,33);
assert.equal(all.items.find(r=>r.id==='1').subtotal,263);
assert.equal(loadSummary(scene,catalog).totalLoad,all.totalLoad);
assert.deepEqual([0,1,2,3].map(n=>itemLoad(65,n)),[0,65,98,131]);
assert.equal(itemLoad(65,592),19568);
assert.equal(itemLoad(0,5),0);
assert.equal(itemLoad(null,3),null);
assert.equal(removalLoad(rows(1,1),scene,catalog).totalLoad,33);
assert.equal(removalLoad(rows(7,1),scene,catalog).totalLoad,263);
assert.equal(removalLoad([...rows(2,1),...rows(1,2)],scene,catalog).totalLoad,116);
const mixed={Snapshots:[{furnitureInfo:{cfg_item_id:1,colors:[1]}},{furnitureInfo:{cfg_item_id:'1',colors:[2]}},{ItemID:1}]};
assert.equal(estimate(mixed,catalog).totalLoad,131);
assert.match(reportText(all),/首件 65 +后续每件 33 +小计 263/);
assert.equal(all.transplants,5);
assert.equal(all.unresolved,0);
assert.deepEqual(all.materials.map(m=>m.quantity),[10,1.4]);
assert.deepEqual(all.currencies,{乐园基石:800});
assert.equal(all.items.find(r=>r.id==='1').extra,5);
assert.match(describeItem(catalog[1].economy),/0.7kg/);
assert.match(reportText(all),/另备 5 棵/);
const base={PlaceInfo:[{furnitureInfo:{cfg_item_id:1}},...rows(12,2)]};
const diff=estimate(scene,catalog,{base});
assert.equal(diff.totalLoad,all.totalLoad);
assert.equal(diff.needed,11);
assert.deepEqual(diff.currencies,{});
assert.deepEqual(diff.materials.map(m=>m.quantity),[5,0.7]);
assert.deepEqual(estimate(scene,catalog,{buy:true}).currencies,{万象星实:630,乐园基石:800});
const incomplete=estimate([...scene.Snapshots,...rows(2,4),...rows(3,5),...rows(1,999)],catalog);
assert.equal(incomplete.totalLoad,null);
assert.equal(incomplete.knownLoad,all.totalLoad);
assert.equal(incomplete.unknownLoadCount,6);
assert.equal(incomplete.unresolved,6);
assert.deepEqual(incomplete.currencies,all.currencies);
assert.equal(estimate({PlaceInfo:{}},catalog).totalLoad,0);
console.log('Furniture economy tests passed');
