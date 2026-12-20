import assert from 'node:assert/strict';
import {createGpuTimer} from '../frontend/gpu_timer.js';
let elapsed=5_000_000,available=false,disjoint=false,deleted=0,begun=0;
const gl={QUERY_RESULT_AVAILABLE:1,QUERY_RESULT:2,CURRENT_QUERY:3,
  getExtension:()=>({GPU_DISJOINT_EXT:4,TIME_ELAPSED_EXT:5}),
  getParameter:()=>disjoint,getQuery:()=>null,createQuery:()=>({}),
  beginQuery(){begun++;},endQuery(){},deleteQuery(){deleted++;},
  getQueryParameter(q,field){return field===1?available:elapsed;}
};
const timer=createGpuTimer(gl);
for(let i=0;i<13;i++){timer.begin();timer.end();}
assert.equal(begun,1);assert.equal(timer.milliseconds,null);
timer.begin();timer.end();assert.equal(timer.milliseconds,null,'unavailable results are never read synchronously');
available=true;timer.begin();timer.end();assert.equal(timer.milliseconds,5);assert.equal(deleted,1);
disjoint=true;timer.begin();timer.end();assert.equal(timer.milliseconds,null,'invalid GPU measurements are discarded');
timer.dispose();
const unsupported=createGpuTimer({getExtension:()=>null});
unsupported.begin();unsupported.end();assert.equal(unsupported.milliseconds,null);
console.log('PASS asynchronous GPU queries, disjoint invalidation and unsupported fallback');
