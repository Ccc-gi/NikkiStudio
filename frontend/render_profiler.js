// Opt-in diagnostics only. GPU queries are read after completion and never nest.
// A prime sample interval visits different phases of periodic shadow refreshes.
export function createRenderProfiler(renderer,post,{sampleEvery=11,capacity=600}={}){
  const gl=renderer.getContext(),ext=gl.getExtension('EXT_disjoint_timer_query_webgl2');
  let enabled=false,index=0,current=null,segment=null,lastGpu=null,sample=false;
  const stack=[],pending=[],cpu=[],gpu=[],restores=[];
  const counters=()=>({calls:renderer.info.render.calls,triangles:renderer.info.render.triangles});
  function collect(){
    if(!ext)return false;
    const disjoint=gl.getParameter(ext.GPU_DISJOINT_EXT);
    if(disjoint){for(const frame of pending)for(const {query} of frame.queries)gl.deleteQuery(query);pending.length=0;gpu.length=0;lastGpu=null;return true;}
    while(pending.length&&pending[0].queries.every(({query})=>gl.getQueryParameter(query,gl.QUERY_RESULT_AVAILABLE))){
      const frame=pending.shift(),stages={};
      for(const {name,query} of frame.queries){stages[name]=(stages[name]??0)+gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6;gl.deleteQuery(query);}
      const total=Object.values(stages).reduce((a,b)=>a+b,0);
      lastGpu=lastGpu===null?total:lastGpu*.7+total*.3;
      gpu.push({frame:frame.frame,stages,total});if(gpu.length>capacity)gpu.shift();
    }
    return false;
  }
  function close(){
    if(!segment)return;
    const {name,start,before,query}=segment,after=counters();
    current.cpu[name]=(current.cpu[name]??0)+performance.now()-start;
    current.calls[name]=(current.calls[name]??0)+after.calls-before.calls;
    current.triangles[name]=(current.triangles[name]??0)+after.triangles-before.triangles;
    if(query){gl.endQuery(ext.TIME_ELAPSED_EXT);current.queries.push({name,query});}
    segment=null;
  }
  function open(name){
    if(!name)return;
    const query=sample?gl.createQuery():null;
    if(query)gl.beginQuery(ext.TIME_ELAPSED_EXT,query);
    segment={name,start:performance.now(),before:counters(),query};
  }
  function push(name){close();stack.push(name);open(name);}
  function pop(){close();stack.pop();open(stack.at(-1));}
  function wrap(object,key,name,condition=()=>true){
    const original=object[key];
    function measured(...args){
      if(!current||!condition())return original.apply(this,args);
      push(name);try{return original.apply(this,args);}finally{pop();}
    }
    object[key]=measured;restores.push(()=>{if(object[key]===measured)object[key]=original;});
  }
  const api={
    get enabled(){return enabled;},get milliseconds(){return lastGpu;},get supported(){return Boolean(ext);},
    setEnabled(value){
      if(enabled===Boolean(value))return;
      enabled=Boolean(value);
      if(enabled){
        for(const [name,pass] of Object.entries(post.stages))wrap(pass,'render',name);
        wrap(renderer.shadowMap,'render','shadow',()=>renderer.shadowMap.enabled&&(renderer.shadowMap.autoUpdate||renderer.shadowMap.needsUpdate));
      }else{for(const restore of restores.splice(0))restore();api.reset();}
    },
    measure(name,draw){
      if(!current)return draw();
      push(name);try{return draw();}finally{pop();}
    },
    beginFrame(){
      if(!enabled)return;
      const disjoint=collect();index++;
      sample=Boolean(ext&&!disjoint&&index%sampleEvery===0&&pending.length<6&&!gl.getQuery(ext.TIME_ELAPSED_EXT,gl.CURRENT_QUERY));
      current={frame:index,cpu:{},calls:{},triangles:{},queries:[]};
    },
    endFrame(){
      if(!current)return;close();stack.length=0;
      cpu.push({frame:current.frame,stages:current.cpu,calls:current.calls,triangles:current.triangles,total:Object.values(current.cpu).reduce((a,b)=>a+b,0)});
      if(cpu.length>capacity)cpu.shift();
      if(current.queries.length)pending.push(current);
      current=null;sample=false;
    },
    reset(){
      if(current)throw Error('Cannot reset profiling during a render');
      for(const frame of pending)for(const {query} of frame.queries)gl.deleteQuery(query);
      pending.length=0;cpu.length=0;gpu.length=0;lastGpu=null;index=0;
    },
    snapshot(){return {supported:Boolean(ext),cpu:cpu.map(row=>({...row})),gpu:gpu.map(row=>({...row}))};}
  };
  return api;
}
