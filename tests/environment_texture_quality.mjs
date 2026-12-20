import assert from 'node:assert/strict';
import * as T from 'three';
import {createQualitySwitcher,materialStage,assertMaterialMaps} from '../frontend/environment_texture_quality.js';

const pending=new Map(),loads=new Map(),visible={value:'original'};
const switcher=createQualitySwitcher({quality:'original',value:'original',
  load(quality){loads.set(quality,(loads.get(quality)||0)+1);return new Promise((resolve,reject)=>pending.set(quality,{resolve,reject}));},
  apply(value){visible.value=value;}
});
const slow=switcher.setQuality('preview');await Promise.resolve();
await switcher.setQuality('original');
pending.get('preview').resolve('preview');
assert.equal(await slow,false,'a late preview must not replace a newer fine request');
assert.equal(visible.value,'original');
await switcher.setQuality('preview');
assert.equal(visible.value,'preview');assert.equal(loads.get('preview'),1,'completed bundles are reused');
const failure=switcher.setQuality('light');await Promise.resolve();pending.get('light').reject(Error('decode failed'));
await assert.rejects(failure,/decode failed/);
assert.equal(visible.value,'preview','failed loading preserves the visible material bundle');
const retry=switcher.setQuality('light');await Promise.resolve();pending.get('light').resolve('light');await retry;
assert.equal(loads.get('light'),2,'failed bundles are evicted so a retry can load again');

const original=new T.MeshStandardMaterial({name:'ExportedSlot'}),live=new T.MeshStandardMaterial({name:'ResolvedSlot',map:new T.Texture()});
const geometry=new T.BoxGeometry(),source=new T.InstancedMesh(geometry,live,2);
source.userData.sourceMaterials=[original];source.position.set(2,3,4);
const stage=materialStage([source]);
assert.equal(stage.meshes[0].geometry,geometry,'material changes reuse geometry');
assert.equal(stage.meshes[0].material,original,'exported slot names remain available for re-resolution');
stage.meshes[0].material=new T.MeshStandardMaterial();
assert.equal(source.material,live);assert.deepEqual(source.position.toArray(),[2,3,4]);assert.equal(source.count,2);
assert.throws(()=>assertMaterialMaps([source],[stage.meshes[0].material]),/环境贴图加载失败/,'missing replacement maps cannot be reported as ready');
console.log('PASS environment quality cache, stale requests, failure retry and geometry-preserving material staging');
