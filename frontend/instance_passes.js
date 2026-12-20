// The main view draws a prefix; shadow-only instances follow in the same buffer.
// Change only the draw count inside shadow hooks. Three uploads instance buffers
// before invoking those hooks, so replacing matrices there would be too late.
const installed=new WeakMap();
export function installInstancePasses(mesh){
  if(installed.has(mesh))return installed.get(mesh);
  const range={main:mesh.count,shadow:mesh.count},stack=[];
  const before=mesh.onBeforeShadow,after=mesh.onAfterShadow;
  mesh.onBeforeShadow=function(...args){
    stack.push(this.count);this.count=range.shadow;
    try{before.apply(this,args);}catch(error){this.count=stack.pop();throw error;}
  };
  mesh.onAfterShadow=function(...args){
    try{after.apply(this,args);}finally{this.count=stack.pop()??range.main;}
  };
  const passes={
    set(main,shadow){range.main=main;range.shadow=shadow;mesh.count=main;mesh.visible=shadow>0||main>0;},
    get main(){return range.main;},get shadow(){return range.shadow;}
  };
  installed.set(mesh,passes);return passes;
}

// Visit logical instances in source order once, across all detail levels. A
// low-detail visible mesh may still need a full-detail shadow in level zero.
export class InstanceDrawLists {
  constructor(){this.levels=[];this.shadowOnly=[];}
  reset(count,separate){
    while(this.levels.length<count)this.levels.push([]);
    for(const list of this.levels)list.length=0;
    this.shadowOnly.length=0;this.separate=separate;
  }
  add(index,level,visible,casts){
    if(visible)this.levels[level].push(index);
    if(casts&&(!visible||level!==0)){
      (this.separate?this.shadowOnly:this.levels[0]).push(index);
    }
  }
  finish(){
    const base=this.levels[0],main=base.length;
    for(let i=0;i<this.shadowOnly.length;i++)base.push(this.shadowOnly[i]);
    return main;
  }
}

// A culled mesh may miss several uploads. Preserve pending writes (including
// selection tints) until Three consumes the range, even across compactions.
export function markInstanceRange(attribute,first,end){
  const start=first*attribute.itemSize,limit=end*attribute.itemSize;
  const pending=attribute.updateRanges[0];
  if(pending){
    const high=Math.max(pending.start+pending.count,limit);
    pending.start=Math.min(pending.start,start);pending.count=high-pending.start;
  }else attribute.addUpdateRange(start,limit-start);
  attribute.needsUpdate=true;
}
