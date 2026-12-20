import assert from 'node:assert/strict';
import {createRenderProfiler} from '../frontend/render_profiler.js';
let active=null,available=false,disjoint=false,deleted=0,created=0;
const gl={QUERY_RESULT_AVAILABLE:1,QUERY_RESULT:2,CURRENT_QUERY:3,
  getExtension:()=>({GPU_DISJOINT_EXT:4,TIME_ELAPSED_EXT:5}),getParameter:()=>disjoint,getQuery:()=>active,
  createQuery:()=>({id:++created}),beginQuery(t,q){assert.equal(active,null,'GPU queries never nest');active=q;},
  endQuery(){assert.ok(active);active=null;},deleteQuery(){deleted++;},getQueryParameter(q,p){return p===1?available:250000;}};
const renderer={getContext:()=>gl,info:{render:{calls:0,triangles:0}},shadowMap:{enabled:true,autoUpdate:false,needsUpdate:true}};
const draw=n=>{renderer.info.render.calls++;renderer.info.render.triangles+=n;};
renderer.shadowMap.render=()=>{if(renderer.shadowMap.needsUpdate){draw(5);renderer.shadowMap.needsUpdate=false;}};
const passes=[{render(){renderer.shadowMap.render();draw(10);}},{render(){draw(2);}},{render(){draw(0);}},{render(){draw(0);}}];
const post={stages:{beauty:passes[0],ao:passes[1],bloom:passes[2],output:passes[3]}},original=passes[0].render,profiler=createRenderProfiler(renderer,post,{sampleEvery:1,capacity:3});
assert.equal(profiler.enabled,false);profiler.setEnabled(true);
profiler.beginFrame();for(const pass of passes)pass.render();profiler.endFrame();
assert.equal(active,null);assert.equal(profiler.snapshot().gpu.length,0);
let row=profiler.snapshot().cpu[0];assert.equal(row.triangles.beauty,10);assert.equal(row.triangles.shadow,5);assert.equal(row.triangles.ao,2);
assert.equal(row.calls.beauty,1);assert.equal(row.calls.shadow,1,'shadow work is excluded from the beauty counters');
available=true;profiler.beginFrame();for(const pass of passes)pass.render();profiler.endFrame();
row=profiler.snapshot().gpu[0];assert.equal(row.stages.beauty,.5);assert.equal(row.stages.shadow,.25);assert.equal(row.total,1.5);
for(let i=0;i<5;i++){profiler.beginFrame();for(const pass of passes)pass.render();profiler.endFrame();}
assert.equal(profiler.snapshot().cpu.length,3);assert.equal(profiler.snapshot().gpu.length,3,'diagnostic storage is bounded');
disjoint=true;profiler.beginFrame();for(const pass of passes)pass.render();profiler.endFrame();assert.equal(profiler.milliseconds,null);
profiler.setEnabled(false);assert.equal(passes[0].render,original);assert.ok(deleted>0);
const unsupported=createRenderProfiler({...renderer,getContext:()=>({getExtension:()=>null})},post,{sampleEvery:1});
unsupported.setEnabled(true);unsupported.beginFrame();for(const pass of passes)pass.render();unsupported.endFrame();
assert.equal(unsupported.snapshot().supported,false);assert.equal(unsupported.snapshot().gpu.length,0);assert.equal(unsupported.snapshot().cpu.length,1);unsupported.setEnabled(false);
console.log('PASS per-pass CPU/GPU profiling, non-nested asynchronous queries, disjoint discard, bounded buffers and original method restoration');
