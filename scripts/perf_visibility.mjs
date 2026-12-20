// Open a dedicated save_scene.html?debug=1 tab in Chrome with remote debugging.
// Load a real save and set the desired camera; then compare identical resources:
// node scripts/perf_visibility.mjs --port 9237 --frames 120 --out report.json
import {writeFile} from 'node:fs/promises';
const args=Object.fromEntries(process.argv.slice(2).flatMap((v,i,a)=>v.startsWith('--')?[[v.slice(2),a[i+1]]]:[]));
const pages=await fetch(`http://127.0.0.1:${args.port??9237}/json/list`).then(r=>r.json());
const page=pages.find(p=>p.type==='page'&&p.url.includes('save_scene')&&p.url.includes('debug'));
if(!page)throw Error('Open save_scene.html?debug=1 with a loaded test save first');
const socket=new WebSocket(page.webSocketDebuggerUrl),pending=new Map();let id=0;
await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
socket.onmessage=event=>{const message=JSON.parse(event.data);pending.get(message.id)?.(message);pending.delete(message.id);};
const send=(method,params)=>new Promise(resolve=>{const request=++id;pending.set(request,resolve);socket.send(JSON.stringify({id:request,method,params}));});
async function audit(frames){
  const n=window.__nikki;if(!n?.batches||!n.homeGrass)throw Error('Current debug editor and environment are required');
  const rq=n.renderQuality,adaptive=rq.adaptive,enabled=n.batches.visibility.enabled,draw=rq.draw;
  const toggle=value=>{n.batches.visibility.enabled=value;n.batches.visibility.dirty=true;n.homeGrass.setCullingEnabled(value);n.surfaceDecorations.setCullingEnabled(value);rq.post.setContentCulling(value);};
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  const stats=values=>{const s=[...values].sort((a,b)=>a-b);return {mean:values.reduce((a,b)=>a+b,0)/values.length,p95:s[Math.floor(s.length*.95)]};};
  const result={level:rq.level,canvas:[n.renderer.domElement.width,n.renderer.domElement.height],rounds:[]};
  try{
    rq.setAdaptive(false);
    for(const active of [false,true,true,false]){
      toggle(active);const cpu=[],gpu=[],triangles=[];
      rq.draw=function(...args){const t=performance.now();try{return draw.apply(this,args);}finally{cpu.push(performance.now()-t);if(this.gpuFrameMs!==null)gpu.push(this.gpuFrameMs);triangles.push(n.renderer.info.render.triangles);}};
      for(let i=0;i<frames;i++){window.dispatchEvent(new Event('pointermove'));await frame();}
      rq.draw=draw;
      result.rounds.push({enabled:active,cpuMs:stats(cpu.slice(15)),gpuMs:gpu.length>15?stats(gpu.slice(15)):null,
        triangles:stats(triangles.slice(15)),aoSkipped:rq.post.aoSkipped,furniture:{...n.batches.visibility.metrics},surface:n.surfaceDecorations.stats(),homeGrass:{...n.homeGrass.group.userData}});
    }
    return result;
  }finally{rq.draw=draw;toggle(enabled);rq.setAdaptive(adaptive);}
}
try{
  const frames=Math.max(40,Number(args.frames??120));
  const response=await send('Runtime.evaluate',{expression:`(${audit.toString()})(${frames})`,returnByValue:true,awaitPromise:true,timeout:240000});
  if(response.error||response.result?.exceptionDetails)throw Error(JSON.stringify(response.error??response.result.exceptionDetails));
  const text=JSON.stringify(response.result.result.value,null,2)+'\n';
  if(args.out)await writeFile(args.out,text);console.log(text);
}finally{socket.close();}
