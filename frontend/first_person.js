import * as T from 'three';
import {cameraPose,applyCameraPose,createPovTransition} from './pov_transition.js';

export const POV_EYE_HEIGHT=1.6;
export const POV_STEP_HEIGHT=.60,POV_HEAD_HEIGHT=1.75,POV_WALK_SPEED=5,MOMO_WALK_SPEED=1.55;
const STEP_TOLERANCE=.0001;
const GRAVITY=24,TAP_HEIGHT=.9,MAX_HEIGHT=3.9,TAP_WINDOW=.1;
const JUMP_SPEED=Math.sqrt(2*GRAVITY*TAP_HEIGHT);
const BOOST_START_SPEED=JUMP_SPEED-GRAVITY*TAP_WINDOW;
// During the hold phase the net acceleration is +g. Each metre gained
// adds two metres to the eventual ballistic apex. Release cuts thrust.
const FULL_HOLD=TAP_WINDOW+(Math.sqrt(BOOST_START_SPEED**2+GRAVITY*(MAX_HEIGHT-TAP_HEIGHT))-BOOST_START_SPEED)/GRAVITY;

// Camera mode only: transforms and save history remain owned by the editor.
export function createFirstPerson({camera,controls,surface,transitionSeconds=1.5,walkSpeed=()=>POV_WALK_SPEED}){
  const keys=new Set(),euler=new T.Euler(0,0,0,'YXZ'),direction=new T.Vector3(),next=new T.Vector3();
  let saved=null,transition=null,phase='off',velocity=0,grounded=true,turning=false;
  let jumpHoldTime=Infinity;
  function sync(){camera.updateMatrixWorld();direction.set(0,0,-1).transformDirection(camera.matrixWorld);controls.target.copy(camera.position).addScaledVector(direction,10);}
  function finishExit(){applyCameraPose(camera,controls,saved);controls.enabled=saved.enabled;saved=null;transition=null;phase='off';}
  return {
    get active(){return saved!==null;},get phase(){return phase;},get grounded(){return grounded;},
    get turning(){return turning;},
    get transitionRemaining(){return transition?.remaining??0;},
    get moving(){return saved!==null&&(transition!==null||!grounded||['KeyW','KeyA','KeyS','KeyD'].some(k=>keys.has(k)));},
    enter(point){
      if(saved)return false;
      saved={...cameraPose(camera,controls),enabled:controls.enabled};
      const damping=controls.enableDamping;controls.enableDamping=false;controls.update();controls.enableDamping=damping;
      applyCameraPose(camera,controls,saved);controls.enabled=false;keys.clear();velocity=0;grounded=true;
      euler.setFromQuaternion(saved.quaternion,'YXZ');euler.x=0;euler.z=0;
      const position=point.clone();position.y+=POV_EYE_HEIGHT;
      const quaternion=new T.Quaternion().setFromEuler(euler);
      const target=position.clone().addScaledVector(new T.Vector3(0,0,-1).applyQuaternion(quaternion),10);
      const destination={position,quaternion,target,near:.05};
      transition=createPovTransition(saved,destination,transitionSeconds);phase='entering';
      if(transitionSeconds<=0){transition.update(0,camera,controls);transition=null;phase='walk';}
      return true;
    },
    exit({immediate=false}={}){
      if(!saved)return;
      keys.clear();velocity=0;turning=false;
      if(immediate||transitionSeconds<=0){finishExit();return;}
      if(phase==='exiting')return;
      transition=createPovTransition(cameraPose(camera,controls),saved,transitionSeconds);phase='exiting';
    },
    key(code,down){
      if(phase!=='walk')return;
      if(code==='Space'){
        if(down&&!keys.has(code)&&grounded){velocity=JUMP_SPEED;jumpHoldTime=0;grounded=false;}
        if(!down)jumpHoldTime=Infinity;
      }
      if(down)keys.add(code);else keys.delete(code);
    },
    clear(){
      keys.clear();jumpHoldTime=Infinity;
      if(turning){euler.setFromQuaternion(camera.quaternion,'YXZ');turning=false;}
    },
    look(x,y){
      if(phase!=='walk'||(!x&&!y))return;
      // Clamp each event so reversing at the pitch limit responds immediately.
      euler.y-=x*.002;euler.x=T.MathUtils.clamp(euler.x-y*.002,-Math.PI*.48,Math.PI*.48);
      turning=true;
    },
    update(dt){
      if(!saved)return;
      if(transition){
        if(transition.update(dt,camera,controls)){transition=null;if(phase==='exiting')finishExit();else phase='walk';}
        return;
      }
      const turned=turning;
      if(turned){camera.quaternion.setFromEuler(euler);turning=false;}
      if(!this.moving){if(turned)sync();return;}
      const time=Math.min(.05,Math.max(0,dt)),steps=Math.max(1,Math.ceil(time*120)),step=time/steps;
      const speed=walkSpeed()*(keys.has('ShiftLeft')||keys.has('ShiftRight')?2:1);
      for(let i=0;i<steps;i++){
        let feet=camera.position.y-POV_EYE_HEIGHT;
        direction.set(Number(keys.has('KeyD'))-Number(keys.has('KeyA')),0,Number(keys.has('KeyS'))-Number(keys.has('KeyW')));
        if(direction.lengthSq()){
          direction.normalize().applyAxisAngle(T.Object3D.DEFAULT_UP,euler.y);
          next.copy(camera.position).addScaledVector(direction,speed*step);
          const y=surface.height(next.x,next.z,feet+POV_STEP_HEIGHT+STEP_TOLERANCE,grounded?feet-POV_STEP_HEIGHT-STEP_TOLERANCE:-10000);
          if(y!==null&&!surface.blocked(camera.position,next,grounded?y:feet,grounded)){
            camera.position.x=next.x;camera.position.z=next.z;
            if(grounded){feet=y;camera.position.y=y+POV_EYE_HEIGHT;}
          }
        }
        if(!grounded){
          let nextFeet=feet+velocity*step-.5*GRAVITY*step*step;velocity-=GRAVITY*step;
          if(jumpHoldTime<FULL_HOLD){
            // Integrate just the part of this step inside the boost window.
            const start=T.MathUtils.clamp(TAP_WINDOW-jumpHoldTime,0,step);
            const end=T.MathUtils.clamp(FULL_HOLD-jumpHoldTime,0,step);
            const impulse=2*GRAVITY*(end-start);
            nextFeet+=impulse*(step-(start+end)/2);velocity+=impulse;
            jumpHoldTime+=step;
          }
          if(nextFeet>feet){
            const ceiling=surface.ceiling?.(camera.position.x,camera.position.z,feet+POV_HEAD_HEIGHT,nextFeet+POV_HEAD_HEIGHT);
            if(ceiling!==null&&ceiling!==undefined){nextFeet=Math.max(feet,ceiling-POV_HEAD_HEIGHT);velocity=0;jumpHoldTime=Infinity;}
          }
          const floor=surface.height(camera.position.x,camera.position.z,feet+.01,-10000);
          if(velocity<=0&&floor!==null&&nextFeet<=floor){nextFeet=floor;velocity=0;grounded=true;}
          camera.position.y=nextFeet+POV_EYE_HEIGHT;
        }
      }
      sync();
    }
  };
}
