// Rendering faster than the interaction needs only burns GPU power. Keep wind
// animated while idle, and stop submitting work from background tabs entirely.
export function createFramePacer({activeFps=144,idleFps=60,activeMs=1200}={}){
  let touched=0,next=0,lastRate=0;
  return {
    configure(options){activeFps=options.activeFps;idleFps=Math.min(options.idleFps,activeFps);next=0;lastRate=0;},
    touch(now){touched=now;},
    reset(){next=0;lastRate=0;},
    frame(now,{visible=true,busy=false,loading=false}={}){
      if(!visible){next=0;lastRate=0;return null;}
      const active=busy||now-touched<activeMs,rate=loading?Math.min(idleFps,10):active?activeFps:idleFps,interval=1000/rate;
      if(rate!==lastRate){next=now;lastRate=rate;}
      if(now+.1<next)return null;
      next=now+interval-Math.max(0,(now-next)%interval);
      return {rate,active};
    }
  };
}
