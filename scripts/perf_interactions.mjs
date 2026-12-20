// Real-save picking and static-matrix A/B audit. Open the editor with ?debug=1
// in a Chrome started with --remote-debugging-port=9237, then run:
// node scripts/perf_interactions.mjs [--port 9237] [--save path.json] [--out report.json]
// --save replaces the debug page's document; use a dedicated test tab.
import {readFile,writeFile} from 'node:fs/promises';
const args=Object.fromEntries(process.argv.slice(2).flatMap((v,i,a)=>v.startsWith('--')?[[v.slice(2),a[i+1]]]:[]));
const pages=await fetch(`http://127.0.0.1:${args.port??9237}/json/list`).then(r=>r.json());
const page=pages.find(p=>p.type==='page'&&p.url.includes('save_scene')&&p.url.includes('debug'));
if(!page)throw Error('Open a dedicated save_scene.html?debug=1 test tab first');
const socket=new WebSocket(page.webSocketDebuggerUrl),pending=new Map();let id=0;
await new Promise((resolve,reject)=>{socket.onopen=resolve;socket.onerror=reject;});
socket.onmessage=event=>{const result=JSON.parse(event.data);pending.get(result.id)?.(result);pending.delete(result.id);};
const send=(method,params)=>new Promise(resolve=>{const request=++id;pending.set(request,resolve);socket.send(JSON.stringify({id:request,method,params}));});

async function audit(save){
  const n=window.__nikki;if(!n?.picking)throw Error('Current debug editor with indexed picking is required');
  if(save)await n.loadSaveDocument(save,'performance-test.json');
  const T=await import('three'),rq=n.renderQuality,wasAdaptive=rq.adaptive;
  const branches=n.scene.children.filter(o=>'worldMatricesFrozen' in o),frozen=branches.map(o=>o.worldMatricesFrozen);
  const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
  const stats=values=>{const s=[...values].sort((a,b)=>a-b);return {mean:values.reduce((a,b)=>a+b,0)/values.length,p50:s[Math.floor(s.length*.5)],p95:s[Math.floor(s.length*.95)],max:s.at(-1)};};
  try{
    rq.setAdaptive(false);
    const group=n.picking.group,pool=n.scene.getObjectByName('FurnitureInstanceBatches');
    if(!group?.children.length)throw Error('Load a save before measuring');
    const ray=new T.Raycaster(),points=[],legacyMs=[],indexedMs=[];let mismatches=0,hits=0;
    for(let y=0;y<5;y++)for(let x=0;x<7;x++)points.push(new T.Vector2(x/6*1.8-.9,y/4*1.6-.8));
    for(let i=0;i<group.children.length;i+=Math.max(1,Math.floor(group.children.length/80))){
      const p=group.children[i].position.clone().project(n.camera);
      if(Math.abs(p.x)<1&&Math.abs(p.y)<1&&p.z<1)points.push(new T.Vector2(p.x,p.y));
    }
    function owner(hit){
      if(hit.object.isInstancedMesh){const o=hit.object.userData.owners?.[hit.instanceId];return hit.object.visible&&o?.visible?o:null;}
      for(let p=hit.object;p&&p!==group;p=p.parent)if(!p.visible)return null;
      let o=hit.object;while(o.parent&&o.parent!==group)o=o.parent;return o.parent===group?o:null;
    }
    for(const point of points){
      ray.setFromCamera(point,n.camera);let t=performance.now();
      const a=ray.intersectObjects([...group.children,...pool.children],true).find(h=>owner(h));legacyMs.push(performance.now()-t);
      t=performance.now();const b=n.picking.intersect(ray);indexedMs.push(performance.now()-t);
      if(a)hits++;
      if(Boolean(a)!==Boolean(b)||a&&(owner(a)!==b.owner||Math.abs(a.distance-b.distance)>.001))mismatches++;
      await frame();
    }
    const rounds=[];
    for(const enabled of [false,true,true,false]){
      branches.forEach(o=>o.worldMatricesFrozen=enabled);
      const matrix=[];for(let i=0;i<20;i++){const t=performance.now();n.scene.updateMatrixWorld();matrix.push(performance.now()-t);}
      const costs=[],draw=rq.draw;
      rq.draw=function(...args){const t=performance.now();try{return draw.apply(this,args);}finally{costs.push(performance.now()-t);}};
      try{for(let i=0;i<120;i++){window.dispatchEvent(new Event('pointermove'));await frame();}}
      finally{rq.draw=draw;}
      rounds.push({frozen:enabled,matrixWalkMs:stats(matrix),drawCpuMs:stats(costs.slice(10))});
    }
    return {rows:group.children.length,rays:points.length,hits,mismatches,legacyPickMs:stats(legacyMs),indexedPickMs:stats(indexedMs),
      canvas:[n.renderer.domElement.width,n.renderer.domElement.height],level:rq.level,rounds,
      summary:{...document.querySelector('#summary').dataset},performance:{...document.querySelector('#performance').dataset}};
  }finally{branches.forEach((o,i)=>o.worldMatricesFrozen=frozen[i]);rq.setAdaptive(wasAdaptive);}
}
try{
  const save=args.save?await readFile(args.save,'utf8'):null;
  const result=await send('Runtime.evaluate',{expression:`(${audit.toString()})(${JSON.stringify(save)})`,awaitPromise:true,returnByValue:true,timeout:240000});
  if(result.error||result.result?.exceptionDetails)throw Error(JSON.stringify(result.error??result.result.exceptionDetails));
  const report=result.result.result.value,text=JSON.stringify(report,null,2);
  if(args.out)await writeFile(args.out,text+'\n');
  console.log(text);if(report.mismatches)process.exitCode=1;
}finally{socket.close();}
