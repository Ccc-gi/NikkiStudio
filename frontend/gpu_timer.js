// Asynchronous GPU measurements: never wait for the driver or read back pixels.
export function createGpuTimer(gl){
  const ext=gl.getExtension('EXT_disjoint_timer_query_webgl2'),pending=[];
  let active=null,frame=0,last=null;
  return {
    get milliseconds(){return last;},
    get supported(){return Boolean(ext);},
    begin(){
      if(!ext)return;
      const disjoint=gl.getParameter(ext.GPU_DISJOINT_EXT);
      while(pending.length&&gl.getQueryParameter(pending[0],gl.QUERY_RESULT_AVAILABLE)){
        const query=pending.shift();
        if(!disjoint){const ms=gl.getQueryParameter(query,gl.QUERY_RESULT)/1e6;last=last===null?ms:last*.7+ms*.3;}
        gl.deleteQuery(query);
      }
      if(disjoint){for(const q of pending)gl.deleteQuery(q);pending.length=0;last=null;}
      // Avoid phase-locking to every-third-frame shadow updates.
      if(++frame%13||pending.length>=4||gl.getQuery(ext.TIME_ELAPSED_EXT,gl.CURRENT_QUERY))return;
      active=gl.createQuery();gl.beginQuery(ext.TIME_ELAPSED_EXT,active);
    },
    end(){if(active){gl.endQuery(ext.TIME_ELAPSED_EXT);pending.push(active);active=null;}},
    dispose(){if(active){gl.endQuery(ext.TIME_ELAPSED_EXT);gl.deleteQuery(active);active=null;}for(const q of pending)gl.deleteQuery(q);pending.length=0;}
  };
}
