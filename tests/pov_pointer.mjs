import assert from 'node:assert/strict';
import {createPovPointer} from '../frontend/pov_pointer.js';

const document=new EventTarget();document.pointerLockElement=null;
let requests=0,unlocks=0,escapes=0,reject=null;
const canvas={requestPointerLock(){requests++;return new Promise((_resolve,r)=>{reject=r;});}};
document.exitPointerLock=()=>{unlocks++;};
const capture=createPovPointer({canvas,document,onEscape:()=>{escapes++;}});
const change=element=>{document.pointerLockElement=element;document.dispatchEvent(new Event('pointerlockchange'));};
capture.start();assert.equal(requests,1);capture.resume();assert.equal(requests,1,'pending requests are coalesced');
capture.ui(true);change(canvas);assert.equal(unlocks,1,'late acquisition while Alt is held must unlock');change(null);assert.equal(escapes,0);
capture.ui(false);assert.equal(requests,2);change(canvas);assert.equal(capture.locked,true);
capture.ui(true);capture.ui(false);change(null);assert.equal(requests,3,'fast Alt release retries after the expected unlock');assert.equal(escapes,0);
change(canvas);change(null);assert.equal(escapes,1,'browser Escape is distinguishable from Alt release');
capture.pause();assert.equal(capture.wanted,false);capture.resume();assert.equal(requests,4);
reject(Error('permission refused'));await Promise.resolve();assert.equal(capture.locked,false);capture.resume();assert.equal(requests,5,'denied locking can be retried by a click');
capture.stop();change(canvas);assert.equal(unlocks,3,'late completion after leaving POV is released');change(null);assert.equal(escapes,1);capture.dispose();
console.log('PASS pointer capture, Alt release/relock races, browser Escape, focus pause, rejection retry and late request cleanup');
