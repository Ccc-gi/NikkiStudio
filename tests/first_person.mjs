import assert from 'node:assert/strict';
import * as T from 'three';
import {createFirstPerson,POV_EYE_HEIGHT} from '../frontend/first_person.js';
import {createPovSurface} from '../frontend/pov_surface.js';
import {FurniturePicking} from '../frontend/furniture_picking.js';

const camera=new T.PerspectiveCamera(60,1,.1,5000);camera.position.set(8,12,20);
const controls={target:new T.Vector3(0,2,0),enabled:true,enableDamping:true,update(){}};
const before={position:camera.position.clone(),quaternion:camera.quaternion.clone(),target:controls.target.clone(),near:camera.near};
const terrain=new T.Group(),material=new T.MeshBasicMaterial({name:'MI_NH_Ground_12',side:T.DoubleSide});
const floor=new T.Mesh(new T.PlaneGeometry(12,12),material);floor.rotation.x=-Math.PI/2;floor.position.y=3;terrain.add(floor);
const furniture=new T.Group(),wall=new T.Group();wall.position.set(0,3,-2);
const mesh=new T.Mesh(new T.BoxGeometry(4,3,.2));mesh.position.y=1.5;wall.add(mesh);furniture.add(wall);
const picking=new FurniturePicking();picking.rebuild(furniture);
const surface=createPovSurface(terrain,picking);
assert.equal(surface.height(0,0),3);assert.equal(surface.height(20,0),null);
assert.ok(Math.abs(surface.height(0,-2,3.35,2.45)-3)<1e-8,'a high roof is not selected as a nearby step');
const nearWall=new T.Vector3(0,4.6,-1.7),towardWall=new T.Vector3(0,4.6,-1.85);
assert.ok(surface.blocked(nearWall,towardWall,3));
mesh.material.userData.foliage=true;
assert.equal(surface.blocked(nearWall,towardWall,3),false,'walk through cutout leaves');
delete mesh.material.userData.foliage;
const grazing=nearWall.clone(),nextGrazing=towardWall.clone();
grazing.x=nextGrazing.x=2.08;
assert.ok(surface.blocked(grazing,nextGrazing,3),'eye clearance catches the side of a solid');
const pov=createFirstPerson({camera,controls,surface,transitionSeconds:0});
pov.enter(new T.Vector3(0,3,0));assert.equal(camera.position.y,3+POV_EYE_HEIGHT);assert.equal(controls.enabled,false);
pov.key('KeyW',true);pov.update(.05);assert.ok(Math.abs(camera.position.z+.25)<1e-8);
pov.key('ShiftLeft',true);pov.update(.05);assert.ok(Math.abs(camera.position.z+.75)<1e-8);
pov.key('ShiftLeft',false);
pov.look(0,-500);pov.update(.05);assert.equal(camera.position.y,4.6,'looking upward must not fly');
for(let i=0;i<100;i++)pov.update(.05);assert.ok(camera.position.z> -1.9,'furniture blocks movement');
pov.exit();assert.deepEqual(camera.position,before.position);assert.deepEqual(camera.quaternion.toArray(),before.quaternion.toArray());assert.deepEqual(controls.target,before.target);assert.equal(camera.near,before.near);assert.equal(controls.enabled,true);
pov.enter(new T.Vector3(5.9,3,0));pov.key('KeyD',true);for(let i=0;i<100;i++)pov.update(.05);assert.ok(camera.position.x<=6.000001,'no walking off missing ground');pov.exit();
pov.enter(new T.Vector3(0,3,0));pov.key('KeyW',true);pov.key('KeyD',true);pov.update(.05);assert.ok(Math.abs(Math.hypot(camera.position.x,camera.position.z)-.25)<1e-8,'diagonal speed is normalized');
pov.clear();const stationary=camera.position.clone();pov.update(100);assert.deepEqual(camera.position,stationary);pov.exit();
surface.dispose();assert.equal(floor.geometry.attributes.position.count,4,'disposing the index preserves source geometry');
const slope={height:(x,z)=>z*.2,blocked:()=>false};const walker=createFirstPerson({camera,controls,surface:slope,transitionSeconds:0});
walker.enter(new T.Vector3());walker.key('KeyW',true);for(let i=0;i<10;i++)walker.update(.05);assert.ok(Math.abs(camera.position.y-(camera.position.z*.2+1.6))<1e-8);walker.exit();
console.log('PASS POV 1.6 m eye height, slope following, horizontal movement, normalized speed, furniture and edge blocking, exact return view');

const flat={height:()=>3,blocked:()=>false};
const animated=createFirstPerson({camera,controls,surface:flat});
const buildView=camera.position.clone(),buildRotation=camera.quaternion.toArray(),buildTarget=controls.target.clone();
animated.enter(new T.Vector3(0,3,0));assert.equal(animated.phase,'entering');assert.deepEqual(camera.position,buildView,'entry does not teleport');
animated.key('KeyW',true);animated.key('Space',true);animated.look(100,100);
animated.update(.15);assert.ok(camera.position.z>buildView.z,'opening camera pulls back before approaching');
assert.notEqual(camera.position.y,4.6,'an intermediate camera position is rendered');
animated.update(1.35);assert.equal(animated.phase,'walk');assert.equal(camera.position.y,4.6);
const landed=camera.position.clone();animated.update(.05);assert.deepEqual(camera.position,landed,'transition inputs were ignored');
animated.key('Space',true);let apex=camera.position.y;
for(let i=0;i<56;i++){animated.update(1/60);apex=Math.max(apex,camera.position.y);}
assert.ok(Math.abs(apex-landed.y-3.9)<.002,'held jump reaches 3.90 metres above takeoff');assert.equal(animated.grounded,false);
animated.key('Space',true); // key repeat must not double-jump or auto-hop.
for(let i=0;i<100;i++)animated.update(1/60);
assert.equal(animated.grounded,true);assert.equal(camera.position.y,4.6);
animated.key('Space',false);animated.key('Space',true);animated.update(.05);assert.ok(camera.position.y>4.6);
animated.exit();assert.equal(animated.phase,'exiting');const exitStart=camera.position.clone();animated.update(.5);assert.notDeepEqual(camera.position,exitStart);
animated.update(1);assert.equal(animated.active,false);assert.deepEqual(camera.position,buildView);assert.deepEqual(camera.quaternion.toArray(),buildRotation);assert.deepEqual(controls.target,buildTarget);
animated.enter(new T.Vector3(0,3,0));animated.update(.3);animated.exit({immediate:true});assert.deepEqual(camera.position,buildView,'document changes can cancel a transition synchronously');

const lowCeiling={...flat,ceiling:(_x,_z,from,to)=>from<=5.1&&to>=5.1?5.1:null};
const jumper=createFirstPerson({camera,controls,surface:lowCeiling,transitionSeconds:0});jumper.enter(new T.Vector3(0,3,0));jumper.key('Space',true);
let highest=0;for(let i=0;i<90;i++){jumper.update(1/60);highest=Math.max(highest,camera.position.y);}
assert.ok(highest<=4.950001,'head stops at ceiling');assert.equal(camera.position.y,4.6);jumper.exit();
console.log('PASS cinematic entry/return, transition cancellation, gravity, landing, ceiling and held-space handling');

function measureJump(hold,rate,repress=false){
  const p=createFirstPerson({camera,controls,surface:flat,transitionSeconds:0});
  p.enter(new T.Vector3(0,3,0));const start=camera.position.y;p.key('Space',true);
  let peak=0;
  for(let i=0;i<rate*2;i++){
    if(i===Math.round(hold*rate))p.key('Space',false);
    if(repress&&i===Math.round(.18*rate))p.key('Space',true);
    p.update(1/rate);peak=Math.max(peak,camera.position.y-start);
  }
  assert.ok(p.grounded);p.exit();return peak;
}
for(const rate of [30,60,144]){
  assert.ok(Math.abs(measureJump(.06,rate,true)-.9)<.004,'repressing in the air cannot restart boost');
  const mid=measureJump(.23,rate);
  assert.ok(mid>1.8&&mid<3);
  assert.ok(Math.abs(measureJump(.5,rate)-3.9)<.004);
}

function walkOverBox(height,ceiling=false,sprint=false,builtIn=false){
  const stage=new T.Group(),floor=new T.Mesh(new T.PlaneGeometry(12,12),material);
  floor.rotation.x=-Math.PI/2;stage.add(floor);
  const items=new T.Group(),owner=new T.Group(),step=new T.Mesh(new T.BoxGeometry(2,height,1));
  step.position.set(0,height/2,-1.5);owner.add(step);
  if(ceiling){const roof=new T.Mesh(new T.BoxGeometry(2,.1,1));roof.position.set(0,2.15,-1.5);owner.add(roof);}
  if(builtIn){
    for(const part of owner.children)part.name='S_NHBldg_Step_04';
    stage.add(owner);
  }else items.add(owner);
  const pick=new FurniturePicking();pick.rebuild(items);
  const ground=createPovSurface(stage,pick),walker=createFirstPerson({camera,controls,surface:ground,transitionSeconds:0});
  walker.enter(new T.Vector3());walker.key('KeyW',true);if(sprint)walker.key('ShiftLeft',true);
  let highest=0;for(let i=0;i<36;i++){walker.update(1/60);highest=Math.max(highest,camera.position.y-POV_EYE_HEIGHT);}
  const result={highest,z:camera.position.z,y:camera.position.y};walker.exit();ground.dispose();return result;
}
for(const sprint of [false,true]){
  const step=walkOverBox(.6,false,sprint);
  assert.ok(Math.abs(step.highest-.6)<1e-5&&step.z< -2.2&&Math.abs(step.y-1.6)<1e-5,'climb and descend a 60 cm step');
  assert.ok(walkOverBox(.61,false,sprint).z> -1,'61 cm obstacle stops automatic traversal');
  assert.ok(walkOverBox(.6,true,sprint).z> -1,'the step requires standing headroom');
}
assert.ok(walkOverBox(.60,false,true,true).highest>.5999,'built-in garden steps are walkable');
assert.ok(walkOverBox(.61,false,true,true).z> -1,'tall built-in obstacles block movement');
assert.ok(walkOverBox(.60,true,true,true).z> -1,'built-in overhangs require headroom');
console.log('PASS variable-height jumps, 60 cm traversal, sprint and overhead clearance');


// Relative mouse events can arrive many times between two render frames.
const view=new T.PerspectiveCamera(),orbit={target:new T.Vector3(),enabled:true,update(){}};
const turnOnly=createFirstPerson({camera:view,controls:orbit,surface:{},transitionSeconds:0});
turnOnly.enter(new T.Vector3());const eye=view.position.clone(),initial=view.quaternion.clone();
turnOnly.look(0,0);assert.equal(turnOnly.turning,false);
turnOnly.look(10,-2000);turnOnly.look(-3,5);
assert.equal(turnOnly.turning,true);assert.equal(turnOnly.moving,false);
assert.deepEqual(view.quaternion.toArray(),initial.toArray());
turnOnly.update(1/60);assert.equal(turnOnly.turning,false);
const expected=new T.Quaternion().setFromEuler(new T.Euler(Math.PI*.48-.01,-.014,0,'YXZ'));
assert.ok(view.quaternion.angleTo(expected)<1e-7);
assert.deepEqual(view.position,eye);
const aim=new T.Vector3(0,0,-1).applyQuaternion(expected).multiplyScalar(10).add(eye);
assert.ok(aim.distanceTo(orbit.target)<1e-7);
turnOnly.look(90,10);turnOnly.clear();turnOnly.update(1/60);
assert.ok(view.quaternion.angleTo(expected)<1e-7,'blur drops unseen motion');
turnOnly.look(0,-1);turnOnly.update(1/60);
assert.ok(view.quaternion.angleTo(expected)<.003,'resuming starts from the displayed orientation');
turnOnly.exit();
