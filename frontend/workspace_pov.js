import * as T from 'three';
import {createFirstPerson,POV_WALK_SPEED,MOMO_WALK_SPEED} from './first_person.js';
import {createPovSurface} from './pov_surface.js';
import {createPovPointer} from './pov_pointer.js';
import {createMomoFollow,loadMomo,disposeMomo,MOMO_FOLLOW_DISTANCE} from './pov_follow.js';

export function installPov({camera,controls,canvas,panel,root,scene,picking,canEnter,onEnter,onExit,loadAvatar=loadMomo}){
  const button=document.querySelector('#pov'),appbar=document.querySelector('.appbar');
  const momoButton=document.querySelector('#povMomo');
  let follow=null,wantFollow=false,loading=false,session=0,loadError='';
  let followDistance=MOMO_FOLLOW_DISTANCE,buildZoom=camera.zoom,eyeZoom=1,zoomInput=false;
  const returnButton=document.createElement('button');returnButton.className='pov-return';returnButton.textContent='返回建造模式';returnButton.hidden=true;
  appbar.insertBefore(returnButton,document.querySelector('.document-status'));
  const hint=document.createElement('div');hint.className='pov-hint';hint.hidden=true;hint.setAttribute('role','status');panel.append(hint);
  const resume=document.createElement('button');resume.className='pov-resume';resume.textContent='点击画面继续环顾';resume.hidden=true;panel.append(resume);
  const ray=new T.Raycaster(),pointer=new T.Vector2(),altKeys=new Set();
  let phase='off',surface=null,walker=null,enabled=true,last=performance.now(),inert=[],editorLabel=null,appbarInert=false;
  let uiElapsed=0,uiHidden=0,exitUiHidden=1;
  const reducedMotion=globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');
  const easeUi=value=>{const t=Math.max(0,Math.min(1,value));return t*t*t*(t*(t*6-15)+10);};
  function setUiHidden(value){
    uiHidden=value;document.body.style.setProperty('--pov-ui-hidden',String(value));
    document.body.classList.toggle('pov-hidden',value===1);
  }
  const inPov=()=>['entering','walk','exiting'].includes(phase);
  const uiHeld=()=>altKeys.size>0&&phase!=='exiting';
  function refresh(){
    panel.dataset.pov=phase;panel.dataset.povMouse=uiHeld()?'ui':capture.locked?'locked':'paused';
    document.body.classList.toggle('pov-ui',uiHeld());document.body.classList.toggle('pov-captured',inPov()&&capture.locked&&!uiHeld());
    if(inPov())appbar.inert=!uiHeld();
    resume.hidden=phase!=='walk'||capture.locked||uiHeld();
    panel.dataset.povView=wantFollow?'momo':'eye';
    if(phase==='pick')hint.textContent=wantFollow?'点击地面选择大喵的起点 · Esc 取消':'点击地面选择站位 · 眼高 1.6 米 · Esc 取消';
    else if(phase==='entering')hint.textContent=wantFollow?'正在进入大喵跟随视角…':'正在进入第一人称…';
    else if(phase==='exiting')hint.textContent='正在返回建造模式…';
    else hint.textContent=uiHeld()?'松开 Alt 返回视角控制':'WASD 行走 · 鼠标环顾 · 滚轮缩放 · V 切换视角 · 空格轻点低跳 / 长按高跳 · Shift 加速 · Alt 菜单 · Esc 返回建造';
    if(wantFollow&&loading)hint.textContent+=' · 正在读取大喵模型和动作';
    if(loadError)hint.textContent+=' · '+loadError;
  }
  async function toggleFollow(on){
    wantFollow=on;loadError='';
    if(!on)follow?.hide();
    refresh();
    if(!on||loading||follow)return;
    loading=true;refresh();const current=session;
    try{
      const asset=await loadAvatar();
      if(current!==session){disposeMomo(asset);return;}
      follow=createMomoFollow(asset,scene,camera,controls);
    }catch(error){
      if(current===session){wantFollow=false;loadError=error.message;}
    }finally{
      if(current===session){loading=false;refresh();}
    }
  }
  const capture=createPovPointer({canvas,document,onChange:()=>{if(phase!=='off')refresh();},onEscape:()=>exit('escape')});
  function closeTransientUi(){
    for(const menu of appbar.querySelectorAll('details[open]'))menu.open=false;
    for(const dialog of document.querySelectorAll('#settingsDialog[open],#helpDialog[open]'))dialog.close();
  }
  function finish(){
    ++session;follow?.dispose();follow=null;wantFollow=false;loading=false;loadError='';
    phase='off';capture.stop();walker=null;surface?.dispose();surface=null;altKeys.clear();
    controls.enabled=enabled;
    for(const [element,value] of inert)element.inert=value;inert=[];appbar.inert=appbarInert;
    document.body.classList.remove('pov-active','pov-selecting','pov-ui','pov-captured','pov-layout','pov-hidden');
    document.body.style.removeProperty('--pov-ui-hidden');uiElapsed=0;uiHidden=0;
    delete panel.dataset.pov;delete panel.dataset.povMouse;delete panel.dataset.povView;
    hint.hidden=true;resume.hidden=true;returnButton.hidden=true;button.textContent='第一人称 · 1.6m';button.setAttribute('aria-pressed','false');
    momoButton?.setAttribute('aria-pressed','false');
    if(editorLabel)canvas.setAttribute('aria-label',editorLabel);onExit();button.focus({preventScroll:true});
  }
  function exit(reason='button',{immediate=false}={}){
    if(phase==='off')return;
    if(phase==='exiting'&&!immediate)return;
    panel.dataset.povExit=reason;altKeys.clear();closeTransientUi();
    exitUiHidden=uiHidden;
    follow?.hide();
    camera.zoom=buildZoom;camera.updateProjectionMatrix();zoomInput=false;
    phase='exiting';capture.stop();walker?.clear();walker?.exit({immediate});
    if(!walker?.active){finish();return;}
    last=performance.now();refresh();
  }
  function start(momo){
    if(phase!=='off'){exit();return;}
    if(!canEnter())return;
    editorLabel=canvas.getAttribute('aria-label');appbarInert=appbar.inert;enabled=controls.enabled;
    buildZoom=camera.zoom;eyeZoom=1;followDistance=MOMO_FOLLOW_DISTANCE;
    surface=createPovSurface(root(),picking);onEnter();controls.enabled=false;
    walker=createFirstPerson({camera,controls,surface,walkSpeed:()=>(wantFollow && follow ? MOMO_WALK_SPEED : POV_WALK_SPEED)});phase='pick';
    for(const element of document.querySelectorAll('.toolbar,.left-panel,.right-panel,.view-hint')){inert.push([element,element.inert]);element.inert=true;}
    document.body.classList.add('pov-selecting');hint.hidden=false;button.textContent='取消第一人称';button.setAttribute('aria-pressed','true');refresh();canvas.focus({preventScroll:true});
    canvas.setAttribute('aria-label','选择站位，WASD 行走，鼠标环顾，滚轮缩放，V 切换大喵跟随，按住 Alt 操作菜单，Esc 返回建造');
    if(momo){momoButton.setAttribute('aria-pressed','true');toggleFollow(true);}
  }
  button.addEventListener('click',()=>start(false));
  momoButton?.addEventListener('click',()=>start(true));
  returnButton.addEventListener('click',()=>exit());
  resume.addEventListener('click',()=>{canvas.focus({preventScroll:true});capture.resume();});
  const consume=e=>{e.preventDefault();e.stopImmediatePropagation();};
  for(const type of ['pointerdown','pointerup','pointermove','pointercancel','mousedown','mouseup','click','dblclick','contextmenu','wheel','copy']){
    window.addEventListener(type,event=>{
      if(phase==='off'||event.target!==canvas)return;
      consume(event);
      if(type==='wheel'&&phase==='walk'&&!uiHeld()&&event.deltaY){
        const unit=event.deltaMode===1?16:event.deltaMode===2?canvas.clientHeight:1;
        const factor=Math.exp(T.MathUtils.clamp(event.deltaY*unit,-400,400)*.0016);
        if(wantFollow)followDistance=T.MathUtils.clamp(followDistance*factor,.8,8);
        else eyeZoom=T.MathUtils.clamp(eyeZoom/factor,.75,3);
        zoomInput=true;
      }
      if(type!=='pointerdown'||event.button!==0||uiHeld())return;
      canvas.focus({preventScroll:true});
      if(phase==='pick'){
        const rect=canvas.getBoundingClientRect();pointer.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);
        camera.updateMatrixWorld();ray.setFromCamera(pointer,camera);const point=surface.pick(ray);
        if(!point){hint.textContent='请选择草地或可站立的物品表面 · Esc 取消';return;}
        if(surface.blocked(point.clone().add(new T.Vector3(0,1.6,0)),point.clone().add(new T.Vector3(.001,1.6,0)),point.y)){hint.textContent='这里空间不足，请选择开阔的站位 · Esc 取消';return;}
        controls.enabled=enabled;walker.enter(point);phase='entering';last=performance.now();
        document.body.classList.remove('pov-selecting');document.body.classList.add('pov-active','pov-layout');returnButton.hidden=false;
        uiElapsed=0;setUiHidden(reducedMotion?.matches?1:0);
        capture.start();refresh();
      }else if(phase==='walk')capture.resume();
    },{capture:true,passive:false});
  }
  window.addEventListener('keydown',event=>{
    if(phase==='off')return;
    if(event.code==='AltLeft'||event.code==='AltRight'){
      consume(event);altKeys.add(event.code);clearInput();if(inPov())capture.ui(true);refresh();return;
    }
    if(event.key==='Escape'){consume(event);exit('escape');return;}
    if(uiHeld())return;
    consume(event);
    if(phase==='walk'&&event.code==='KeyV'&&!event.ctrlKey&&!event.metaKey){
      if(!event.repeat)toggleFollow(!wantFollow);return;
    }
    if(phase==='walk'&&capture.locked&&!event.ctrlKey&&!event.metaKey&&!event.repeat)walker.key(event.code,true);
  },true);
  window.addEventListener('keyup',event=>{
    if(phase==='off')return;
    walker?.key(event.code,false);
    if(event.code==='AltLeft'||event.code==='AltRight'){
      consume(event);altKeys.delete(event.code);
      if(!uiHeld()&&inPov()&&phase!=='exiting'){closeTransientUi();canvas.focus({preventScroll:true});capture.ui(false);}
      refresh();
    }
  },true);
  document.addEventListener('mousemove',event=>{if(phase==='walk'&&capture.locked&&!uiHeld())walker.look(event.movementX,event.movementY);});
  function clearInput(){follow?.restore();walker?.clear();}
  window.addEventListener('blur',()=>{if(phase==='off')return;clearInput();altKeys.clear();capture.pause();refresh();});
  canvas.addEventListener('blur',clearInput);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)exit('hidden',{immediate:true});});
  return {exit,get active(){return phase!=='off';},get moving(){return walker?.moving??false;},get turning(){return zoomInput||Boolean(walker?.turning);},get phase(){return phase;},
    get uiTransitioning(){return inPov()&&uiHidden>0&&uiHidden<1;},
    update(){
      const now=performance.now(),dt=(now-last)/1000;last=now;
      zoomInput=false;
      follow?.restore();
      walker?.update(dt);
      if(phase==='exiting'&&!walker?.active){finish();return;}
      if(walker?.active&&phase!==walker.phase){phase=walker.phase;refresh();}
      if(inPov()){
        uiElapsed+=Math.max(0,dt);
        // Share the camera's frame clock. No delayed callbacks can reopen UI
        // after an interrupted transition or a document change.
        setUiHidden(phase==='exiting'
          ? exitUiHidden*(reducedMotion?.matches?1:easeUi(walker.transitionRemaining/.3))
          : reducedMotion?.matches?1:easeUi(uiElapsed/.3));
      }
      if(inPov()){panel.dataset.povPosition=camera.position.toArray().map(v=>v.toFixed(5)).join(',');panel.dataset.povEyeHeight='1.6';panel.dataset.povGrounded=String(walker.grounded);}
      if(phase==='walk'){
        const targetZoom=buildZoom*(wantFollow?1:eyeZoom);
        if(camera.zoom!==targetZoom){
          camera.zoom=T.MathUtils.damp(camera.zoom,targetZoom,14,Math.max(0,dt));
          if(Math.abs(camera.zoom-targetZoom)<.0001)camera.zoom=targetZoom;
          camera.updateProjectionMatrix();
        }
        if(wantFollow)follow?.update(dt,surface,picking.version,walker.grounded,followDistance);
      }
    }
  };
}
