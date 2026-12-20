// Pointer Lock requests complete asynchronously. Alt can be pressed/released
// while a request or unlock is still pending; always reconcile with intent.
export function createPovPointer({canvas,document,onChange=()=>{},onEscape=()=>{}}){
  let active=false,wanted=false,pending=false,locked=false,expectedUnlock=false;
  const emit=()=>onChange({active,wanted,pending,locked});
  function release(){
    if(document.pointerLockElement===canvas){expectedUnlock=true;document.exitPointerLock();}
  }
  function request(){
    if(!active||!wanted||pending||document.pointerLockElement===canvas)return;
    pending=true;emit();
    try{
      if(!canvas.requestPointerLock)throw Error('Pointer Lock unavailable');
      const result=canvas.requestPointerLock();
      result?.catch(()=>{pending=false;emit();});
    }catch{pending=false;emit();}
  }
  const changed=()=>{
    const was=locked;locked=document.pointerLockElement===canvas;pending=false;
    if(locked){if(!active||!wanted)release();}
    else if(expectedUnlock){expectedUnlock=false;if(active&&wanted)request();}
    else if(was&&active&&wanted)onEscape();
    emit();
  };
  const failed=()=>{pending=false;emit();};
  document.addEventListener('pointerlockchange',changed);document.addEventListener('pointerlockerror',failed);
  return {
    get locked(){return locked;},get wanted(){return wanted;},
    start(){active=true;wanted=true;request();emit();},
    ui(held){if(!active)return;wanted=!held;if(held)release();else request();emit();},
    resume(){if(!active)return;wanted=true;request();emit();},
    pause(){wanted=false;release();emit();},
    stop(){active=false;wanted=false;release();emit();},
    dispose(){this.stop();document.removeEventListener('pointerlockchange',changed);document.removeEventListener('pointerlockerror',failed);}
  };
}
