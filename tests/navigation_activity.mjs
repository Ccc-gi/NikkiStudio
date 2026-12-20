import assert from 'node:assert/strict';
import * as T from 'three';
import {installSceneNavigation} from '../frontend/scene_navigation.js';
import {createFramePacer} from '../frontend/frame_pacer.js';
const canvas=new EventTarget();canvas.style={};canvas.setAttribute=()=>{};
globalThis.window=new EventTarget();globalThis.document=new EventTarget();document.activeElement=canvas;
const camera=new T.PerspectiveCamera(),controls={enabled:true,target:new T.Vector3(),update(){}};
const navigation=installSceneNavigation(camera,controls,canvas,()=>null),pacer=createFramePacer();
function key(type,code){const event=new Event(type,{cancelable:true});Object.defineProperty(event,'code',{value:code});window.dispatchEvent(event);}
assert.equal(navigation.active,false);key('keydown','KeyW');assert.ok(navigation.active);
assert.equal(pacer.frame(5000,{busy:navigation.active}).rate,144,'held navigation stays interactive after the normal touch timeout');
key('keyup','KeyW');assert.equal(navigation.active,false);assert.equal(pacer.frame(7000,{busy:navigation.active}).rate,60);
key('keydown','ShiftLeft');assert.equal(navigation.active,false,'speed modifier alone is not movement');key('keydown','KeyA');assert.ok(navigation.active);
controls.enabled=false;assert.equal(navigation.active,false);controls.enabled=true;canvas.dispatchEvent(new Event('blur'));assert.equal(navigation.active,false);
key('keydown','KeyQ');window.dispatchEvent(new Event('blur'));assert.equal(navigation.active,false);
console.log('PASS: held camera movement preserves high-frame pacing without key repeats; modifiers, disabled controls and blur do not keep it active');
