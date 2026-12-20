import assert from 'node:assert/strict';
import * as T from 'three';
import {createViewportSize} from '../frontend/viewport_size.js';

const panel={clientWidth:700,clientHeight:600},camera=new T.PerspectiveCamera(45,1,.1,1000);
let width=300,height=150;const resizes=[];
const renderer={getSize:v=>v.set(width,height),setSize(w,h,style){width=w;height=h;resizes.push([w,h,style]);}};
const viewport=createViewportSize(renderer,camera,panel);
assert.equal(viewport.sync(),true);assert.deepEqual(resizes,[[700,600,false]]);
const projection=camera.projectionMatrix.clone();
for(let i=1;i<=18;i++){
  panel.clientWidth=700+20*i;panel.clientHeight=600+4*i;
  viewport.sync({holdBuffer:true});
  assert.equal(camera.aspect,panel.clientWidth/panel.clientHeight,'projection follows layout even while buffers stay fixed');
}
assert.equal(resizes.length,1,'UI animation never reallocates the canvas/composer each frame');
assert.ok(!projection.equals(camera.projectionMatrix));
assert.equal(viewport.sync(),true);assert.deepEqual(resizes.at(-1),[1060,672,false]);
assert.equal(viewport.sync(),false);assert.equal(resizes.length,2);
panel.clientWidth=700;panel.clientHeight=600;
assert.equal(resizes.length,2,'layout changes alone cannot clear an already rendered frame');
assert.equal(viewport.sync(),true,'an interrupted transition restores full resolution on the next draw');
panel.clientHeight=0;assert.equal(viewport.sync(),false);assert.ok(Number.isFinite(camera.aspect));
panel.clientHeight=600;
renderer.setSize(400,300,false);assert.equal(viewport.sync(),true,'external quality/renderer changes are reconciled');
console.log('PASS viewport resize is draw-synchronous, retains GPU buffers during UI motion, tracks aspect and handles interruption');
