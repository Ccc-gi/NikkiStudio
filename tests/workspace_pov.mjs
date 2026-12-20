import assert from 'node:assert/strict';
import * as T from 'three';
import {installPov} from '../frontend/workspace_pov.js';

class Classes extends Set{add(...names){for(const n of names)super.add(n);}remove(...names){for(const n of names)this.delete(n);}toggle(n,on){if(on)this.add(n);else this.delete(n);}contains(n){return this.has(n);}}
class Element extends EventTarget{
  constructor(){super();this.dataset={};this.classList=new Classes();this.children=[];this.inert=false;this.hidden=false;this.attributes={};this.style={setProperty:(k,v)=>this.style[k]=v,removeProperty:k=>delete this.style[k]};}
  setAttribute(k,v){this.attributes[k]=v;}getAttribute(k){return this.attributes[k]??null;}
  append(child){this.children.push(child);}insertBefore(child){this.append(child);}
  focus(){document.activeElement=this;}getBoundingClientRect(){return {left:0,top:0,width:200,height:200};}
  querySelectorAll(){return this.children.filter(x=>x.open);}close(){this.open=false;}
}
const prior={window:globalThis.window,document:globalThis.document,performance:globalThis.performance};
let now=0,requests=0,unlocks=0,entered=0,exited=0;
globalThis.performance={now:()=>now};globalThis.window=new EventTarget();globalThis.document=new EventTarget();
const button=new Element(),momoButton=new Element(),appbar=new Element(),status=new Element(),panel=new Element(),canvas=new Element(),dialog=new Element();
const editorPanels=[new Element(),new Element(),new Element(),new Element()];editorPanels[2].inert=true;
document.body=new Element();document.hidden=false;document.pointerLockElement=null;
document.createElement=()=>new Element();document.querySelector=s=>({'#pov':button,'#povMomo':momoButton,'.appbar':appbar,'.document-status':status}[s]);
document.querySelectorAll=s=>s.startsWith('#settingsDialog')?(dialog.open?[dialog]:[]):editorPanels;
document.exitPointerLock=()=>{unlocks++;};canvas.requestPointerLock=()=>{requests++;};canvas.setAttribute('aria-label','editor');
const root=new T.Group(),floor=new T.Mesh(new T.PlaneGeometry(100,100),new T.MeshBasicMaterial({name:'MI_NH_Ground_12',side:T.DoubleSide}));floor.rotation.x=-Math.PI/2;root.add(floor);
const camera=new T.PerspectiveCamera(60,1,.1,1000);camera.position.set(0,10,10);camera.lookAt(0,0,0);camera.updateMatrixWorld();
const before=camera.position.clone(),controls={enabled:true,enableDamping:true,target:new T.Vector3(),update(){}};
const scene=new T.Scene();
const loadAvatar=async()=>({scene:new T.Group(),animations:['idle','walk'].map(n=>new T.AnimationClip(n,1,[]))});
let wallDistance=null;
const picking={version:0,intersect(ray){
  return wallDistance!==null&&ray.ray.direction.y>0&&ray.far>=wallDistance?{distance:wallDistance}:null;
}};
const pov=installPov({camera,controls,canvas,panel,scene,loadAvatar,root:()=>root,picking,canEnter:()=>true,onEnter:()=>entered++,onExit:()=>exited++});
const key=(type,code,key=code)=>{const e=new Event(type,{cancelable:true});for(const [k,v] of Object.entries({code,key,target:canvas}))Object.defineProperty(e,k,{value:v});window.dispatchEvent(e);return e;};
const pointerChange=element=>{document.pointerLockElement=element;document.dispatchEvent(new Event('pointerlockchange'));};
const tick=ms=>{now+=ms;pov.update();};
const wheel=(deltaY,deltaMode=0)=>{
  const event=new Event('wheel',{cancelable:true});
  for(const [key,value] of Object.entries({target:canvas,deltaY,deltaMode}))Object.defineProperty(event,key,{value});
  window.dispatchEvent(event);
  return event.defaultPrevented;
};
try{
  button.dispatchEvent(new Event('click'));assert.equal(pov.phase,'pick');assert.ok(editorPanels.every(p=>p.inert));
  const pickGround=()=>{const click=new Event('pointerdown',{cancelable:true});for(const [k,v] of Object.entries({target:canvas,button:0,clientX:100,clientY:100}))Object.defineProperty(click,k,{value:v});window.dispatchEvent(click);};
  pickGround();assert.equal(pov.phase,'entering');assert.equal(requests,1);assert.ok(document.body.classList.contains('pov-active'));assert.equal(appbar.inert,true);
  pointerChange(canvas);tick(150);assert.equal(Number(document.body.style['--pov-ui-hidden']),.5,'UI slides out during the first 300 ms');
  tick(1350);assert.equal(pov.phase,'walk');assert.equal(panel.dataset.povMouse,'locked');assert.ok(document.body.classList.contains('pov-hidden'));
  key('keydown','KeyW','w');tick(50);assert.notDeepEqual(camera.position,before);
  key('keydown','AltLeft','Alt');assert.equal(appbar.inert,false);assert.equal(panel.dataset.povMouse,'ui');assert.equal(unlocks,1);
  pointerChange(null);const stopped=camera.position.clone();key('keydown','KeyW','w');tick(50);assert.deepEqual(camera.position,stopped,'typing while Alt is held must not move the player');
  dialog.open=true;key('keyup','AltLeft','Alt');assert.equal(appbar.inert,true);assert.equal(dialog.open,false);assert.equal(requests,2);pointerChange(canvas);
  key('keydown','Space',' ');tick(50);assert.equal(panel.dataset.povGrounded,'false');
  key('keydown','Escape','Escape');assert.equal(pov.phase,'exiting');assert.ok(document.body.classList.contains('pov-active'),'layout remains immersive during return animation');
  pointerChange(null);tick(1200);assert.ok(Math.abs(Number(document.body.style['--pov-ui-hidden'])-1)<1e-6,'UI waits until the camera return has 300 ms remaining');
  tick(150);assert.ok(Math.abs(Number(document.body.style['--pov-ui-hidden'])-.5)<1e-6,'UI slides in with the final camera approach');assert.ok(editorPanels.every(p=>p.inert));
  tick(151);assert.equal(pov.active,false);assert.deepEqual(camera.position,before);assert.equal(controls.enabled,true);assert.equal(appbar.inert,false);
  assert.equal(document.body.style['--pov-ui-hidden'],undefined);assert.equal(document.body.classList.contains('pov-layout'),false);
  assert.deepEqual(editorPanels.map(p=>p.inert),[false,false,true,false]);assert.equal(canvas.getAttribute('aria-label'),'editor');assert.equal(entered,1);assert.equal(exited,1);
  assert.equal(document.body.classList.contains('pov-active'),false);assert.equal(panel.dataset.pov,undefined);
  for(let cycle=0;cycle<3;cycle++){
    button.dispatchEvent(new Event('click'));assert.equal(pov.phase,'pick');
    pickGround();pointerChange(canvas);tick(1500);assert.equal(pov.phase,'walk');
    assert.ok(Math.abs(camera.position.y-1.6)<1e-6,'reentry retains the original ground surface');
    key('keydown','KeyW','w');tick(50);key('keyup','KeyW','w');
    key('keydown','Escape','Escape');pointerChange(null);tick(1500);
    assert.equal(pov.active,false);assert.deepEqual(camera.position,before);
    assert.equal(controls.enabled,true);assert.equal(appbar.inert,false);
    assert.deepEqual(editorPanels.map(p=>p.inert),[false,false,true,false]);
  }
  button.dispatchEvent(new Event('click'));pov.exit('document',{immediate:true});assert.equal(pov.active,false);assert.equal(exited,5);
  button.dispatchEvent(new Event('click'));pickGround();pointerChange(canvas);tick(150);
  key('keydown','Escape','Escape');pointerChange(null);tick(100);
  assert.equal(Number(document.body.style['--pov-ui-hidden']),.5,'early cancellation never snaps the half-hidden UI fully off');
  pov.exit('document',{immediate:true});assert.equal(pov.active,false);assert.equal(document.body.style['--pov-ui-hidden'],undefined);
  momoButton.dispatchEvent(new Event('click'));await Promise.resolve();
  pickGround();pointerChange(canvas);tick(1500);
  const actor=scene.children[0],start=actor.position.clone();
  assert.ok(actor.visible&&camera.position.distanceTo(start)>1);
  const boom=()=>camera.position.distanceTo(controls.target);
  assert.ok(Math.abs(boom()-3.15)<1e-6);
  assert.equal(wheel(-100),true);tick(16);
  assert.ok(boom()<3.15&&boom()>3.15*Math.exp(-.16),'dolly in is damped');
  for(let i=0;i<12;i++)wheel(-400);
  for(let i=0;i<60;i++)tick(17);
  assert.ok(Math.abs(boom()-.8)<.001);
  for(let i=0;i<16;i++)wheel(10,1);
  for(let i=0;i<100;i++)tick(17);
  assert.ok(Math.abs(boom()-8)<.001,'a stationary camera can zoom out beyond its previous collision probe');
  assert.deepEqual(actor.position,start);
  wallDistance=1.5;picking.version++;tick(16);
  assert.ok(boom()<wallDistance,'a new obstacle immediately shortens the camera boom');
  wallDistance=null;picking.version++;tick(16);
  assert.ok(boom()>1.5&&boom()<8,'the boom eases back out to the selected distance');
  key('keydown','AltLeft','Alt');wheel(-400);key('keyup','AltLeft','Alt');
  for(let i=0;i<80;i++)tick(17);
  assert.ok(Math.abs(boom()-8)<.001,'scrolling in menu mode preserves the selected distance');
  key('keydown','KeyW','w');tick(50);key('keyup','KeyW','w');
  assert.ok(Math.abs(actor.position.distanceTo(start)-.0775)<1e-6,'the walker moves at 1.55 m/s from the feet, independent of the chase camera');
  key('keydown','ShiftLeft','Shift');key('keydown','KeyW','w');tick(50);
  key('keyup','KeyW','w');key('keyup','ShiftLeft','Shift');
  assert.ok(Math.abs(actor.position.distanceTo(start)-.2325)<1e-6,'Momo sprints at 3.10 m/s');
  key('keydown','KeyV','v');tick(50);
  assert.equal(actor.visible,false);assert.ok(Math.abs(camera.position.y-start.y-1.6)<1e-6);
  const eyes=camera.position.clone();
  wheel(-100);tick(150);
  assert.ok(camera.zoom>1);assert.deepEqual(camera.position,eyes);
  key('keydown','KeyV','v');tick(1000);assert.ok(actor.visible);
  assert.equal(camera.zoom,1);assert.ok(Math.abs(boom()-8)<.001);
  key('keydown','KeyV','v');tick(1000);assert.ok(camera.zoom>1);
  pov.exit('document',{immediate:true});assert.equal(scene.children.length,0);assert.deepEqual(camera.position,before);
  assert.equal(camera.zoom,1);assert.equal(wheel(-100),false);
  console.log('PASS real POV event wiring: entry/return phases, exclusive mouse/UI ownership, Alt typing, jump, menu close and editor restoration');
}finally{globalThis.window=prior.window;globalThis.document=prior.document;globalThis.performance=prior.performance;}
