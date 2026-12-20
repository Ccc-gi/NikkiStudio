import * as T from 'three';

const meshBox=(mesh,box)=>{
  if(mesh.isInstancedMesh){if(!mesh.boundingBox)mesh.computeBoundingBox();return box.copy(mesh.boundingBox).applyMatrix4(mesh.matrixWorld);}
  if(!mesh.geometry.boundingBox)mesh.geometry.computeBoundingBox();return box.copy(mesh.geometry.boundingBox).applyMatrix4(mesh.matrixWorld);
};
const triangles=mesh=>(mesh.geometry.index?.count??mesh.geometry.attributes.position?.count??0)/3*(mesh.isInstancedMesh?mesh.count:1);
const staticMesh=mesh=>mesh.isMesh&&!mesh.isSkinnedMesh&&!mesh.morphTargetInfluences&&!mesh.morphTexture&&!mesh.userData.isHomeGrass
  &&!Object.values(mesh.geometry.attributes).some(a=>a.isInstancedBufferAttribute);

function disposeDepthProxy(proxy){
  if(!proxy?.isInstancedMesh)return;
  // This proxy borrows the live mesh's instanceMatrix. Three's dispose listener
  // deletes that attribute's GPU buffer but only releases the proxy's VAOs;
  // the live mesh would then keep drawing stale transforms after compaction.
  // Detach the borrowed buffer before releasing the proxy's own render state.
  proxy.instanceMatrix=new T.InstancedBufferAttribute(new Float32Array(0),16);
  proxy.dispose();
}

// Queries use a cached depth-only view of static, opaque occluders. Animated
// leaves, alpha masks and transparent surfaces never establish hidden results.
// Any view/scene change restores everything immediately; no stale-frame hiding.
export class OcclusionCulling {
  constructor(renderer,scene,camera,{budget=24,settleFrames=2}={}){
    this.renderer=renderer;this.scene=scene;this.camera=camera;this.gl=renderer.getContext();this.budget=budget;this.settleFrames=settleFrames;
    this.supported=typeof this.gl.createQuery==='function';this.enabled=true;this.entries=[];this.epoch=0;this.signature='';this.view=[];this.viewId=0;this.stable=0;this.cursor=0;this.target=null;this.depthReady=false;
    this.revealed=null;this.probes=new T.Scene();this.depthScene=new T.Scene();this.boxGeometry=new T.BoxGeometry(1,1,1);
    this.probeMaterial=new T.MeshBasicMaterial({colorWrite:false,depthWrite:false,depthTest:true,side:T.DoubleSide});
    this.depthMaterials=new Map();this.pending=[];this.metrics={tested:0,hidden:0,savedTriangles:0,queries:0};
    this.probeBounds=new T.Box3();this.activeQuery=null;
  }
  invalidate(){this.epoch++;this.signature='';this.depthReady=false;this.stable=0;this.cursor=0;for(const entry of this.entries)entry.hidden=false;}
  rebuild(roots,{partial=false}={}){
    for(const item of this.pending)this.gl.deleteQuery(item.query);this.pending=[];
    // Detached owners and retired batches must lose their hooks too. Keep the
    // other depth proxies and their VAOs alive across single-object edits.
    const changed=new Set(),live=new Set(),box=new T.Box3();
    for(const root of roots)if(root)root.traverse(mesh=>{
      if(!mesh.isMesh)return;
      if(partial)changed.add(mesh);
      if(!partial||root.parent)live.add(mesh);
    });
    if(!partial)this.depthScene.clear();
    this.entries=this.entries.filter(entry=>{
      if(partial&&!changed.has(entry.mesh))return true;
      entry.restore();entry.depth?.removeFromParent();disposeDepthProxy(entry.depth);
      return false;
    });
    live.forEach(mesh=>{
      if(!mesh.visible||!staticMesh(mesh))return;
      const materials=Array.isArray(mesh.material)?mesh.material:[mesh.material];
      if(materials.some(m=>!m||m.transparent||m.isShaderMaterial||m.displacementMap))return;
      const bounds=meshBox(mesh,box).clone();if(bounds.isEmpty()||!Number.isFinite(bounds.min.x))return;
      const entry={mesh,bounds,hidden:false,triangles:triangles(mesh),query:triangles(mesh)>=256,probe:null};this.entries.push(entry);
      const before=mesh.onBeforeRender,after=mesh.onAfterRender,stack=[];
      const owner=this;
      function beforeDraw(...args){
        before.apply(this,args);const [,drawScene,drawCamera,geometry]=args;
        if(owner.enabled&&entry.hidden&&!owner.revealed?.has(mesh)&&drawScene===owner.scene&&drawCamera===owner.camera&&!drawScene.overrideMaterial){
          if(this.isInstancedMesh){stack.push({count:this.count});this.count=0;}
          else{stack.push({geometry,start:geometry.drawRange.start,count:geometry.drawRange.count});geometry.setDrawRange(0,0);}
        }else stack.push(null);
      }
      function afterDraw(...args){try{after.apply(this,args);}finally{const state=stack.pop();if(state?.geometry)state.geometry.setDrawRange(state.start,state.count);else if(state)this.count=state.count;}}
      mesh.onBeforeRender=beforeDraw;mesh.onAfterRender=afterDraw;
      entry.restore=()=>{if(mesh.onBeforeRender===beforeDraw)mesh.onBeforeRender=before;if(mesh.onAfterRender===afterDraw)mesh.onAfterRender=after;};
      if(materials.some(m=>m.alphaTest>0||m.alphaHash||!m.depthWrite||!m.depthTest||m.displacementMap||m.isShaderMaterial||m.polygonOffset||m.clippingPlanes?.length||m.depthFunc!==T.LessEqualDepth))return;
      const depth=materials.map(material=>{
        if(!this.depthMaterials.has(material.side))this.depthMaterials.set(material.side,new T.MeshDepthMaterial({colorWrite:false,side:material.side}));
        return this.depthMaterials.get(material.side);
      });
      const depthMaterial=Array.isArray(mesh.material)?depth:depth[0];
      const proxy=mesh.isInstancedMesh?new T.InstancedMesh(mesh.geometry,depthMaterial,mesh.instanceMatrix.count):new T.Mesh(mesh.geometry,depthMaterial);
      if(mesh.isInstancedMesh)proxy.instanceMatrix=mesh.instanceMatrix;
      proxy.matrixAutoUpdate=false;proxy.matrixWorldAutoUpdate=false;proxy.frustumCulled=false;
      entry.depth=proxy;this.depthScene.add(proxy);
    });
    this.invalidate();
  }
  beginFrame(){
    this.camera.updateMatrixWorld();const size=this.renderer.getDrawingBufferSize(new T.Vector2());
    const view=[...this.camera.projectionMatrix.elements,...this.camera.matrixWorldInverse.elements];
    // OrbitControls can alternate at double-precision roundoff while the GPU
    // sees the same view. Ignore only sub-nanometre numerical noise; probe bounds
    // have a 30 cm conservative guard. Every meaningful move invalidates results.
    if(view.length!==this.view.length||view.some((value,i)=>Math.abs(value-this.view[i])>1e-10)){this.view=view;this.viewId++;}
    const signature=[this.enabled,this.epoch,this.viewId,this.samples??0,size.x,size.y].join(',');
    if(signature!==this.signature){this.signature=signature;this.stable=0;this.cursor=0;this.depthReady=false;for(const entry of this.entries)entry.hidden=false;}
    else this.stable++;
    this.metrics.hidden=0;this.metrics.savedTriangles=0;
    for(const entry of this.entries)if(entry.hidden){this.metrics.hidden++;this.metrics.savedTriangles+=entry.triangles;}
    for(let i=this.pending.length-1;i>=0;i--){
      const item=this.pending[i];
      if(!this.gl.getQueryParameter(item.query,this.gl.QUERY_RESULT_AVAILABLE))continue;
      const shown=this.gl.getQueryParameter(item.query,this.gl.QUERY_RESULT);this.gl.deleteQuery(item.query);this.pending.splice(i,1);
      if(item.signature===this.signature&&this.enabled)item.entry.hidden=!shown;
    }
  }
  createProbe(){
    const probe=new T.Mesh(this.boxGeometry,this.probeMaterial);
    probe.frustumCulled=false;
    // Keep each GL query scoped to one bounding box even if Three sorts
    // the probes. One scene render also means only one MSAA resolve per group.
    probe.onBeforeRender=()=>{
      const query=this.gl.createQuery();
      if(!query)return;
      this.gl.beginQuery(this.gl.ANY_SAMPLES_PASSED_CONSERVATIVE,query);
      this.activeQuery=query;
    };
    probe.onAfterRender=()=>{
      if(!this.activeQuery)return;
      this.gl.endQuery(this.gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
      this.pending.push({entry:probe.entry,query:this.activeQuery,signature:this.signature});
      this.activeQuery=null;this.metrics.tested++;this.metrics.queries++;
    };
    this.probes.add(probe);
    return probe;
  }
  issue(samples=0){
    if(!this.enabled||!this.supported||this.stable<this.settleFrames||this.cursor>=this.entries.length||this.pending.length>this.budget*3)return;
    if(this.gl.getQuery(this.gl.ANY_SAMPLES_PASSED_CONSERVATIVE,this.gl.CURRENT_QUERY))return;
    const r=this.renderer,size=r.getDrawingBufferSize(new T.Vector2()),current=r.getRenderTarget(),auto=r.autoClear,shadowUpdate=r.shadowMap.needsUpdate;
    if(!this.target||this.target.width!==size.x||this.target.height!==size.y||this.target.samples!==samples){this.target?.dispose();this.target=new T.WebGLRenderTarget(size.x,size.y,{depthBuffer:true,stencilBuffer:false,samples});this.depthReady=false;}
    const frustum=new T.Frustum().setFromProjectionMatrix(new T.Matrix4().multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse));
    try{
      r.autoClear=false;r.setRenderTarget(this.target);
      if(!this.depthReady){
        for(const entry of this.entries){const {mesh,depth}=entry;if(!depth)continue;
          let active=mesh.visible;for(let parent=mesh.parent;parent;parent=parent.parent)active=active&&parent.visible;
          depth.visible=active&&(!mesh.isInstancedMesh||mesh.count>0)&&frustum.intersectsBox(entry.bounds);
          depth.matrixWorld.copy(mesh.matrixWorld);if(mesh.isInstancedMesh)depth.count=mesh.count;
        }
        r.clear(false,true,false);r.render(this.depthScene,this.camera);this.depthReady=true;
      }
      let issued=0;
      while(issued<this.budget&&this.cursor<this.entries.length){
        const entry=this.entries[this.cursor++],mesh=entry.mesh;
        if(!entry.query||!mesh.visible||(mesh.isInstancedMesh&&mesh.count===0))continue;
        let active=true;for(let parent=mesh.parent;parent;parent=parent.parent)active=active&&parent.visible;
        const bounds=this.probeBounds.copy(entry.bounds).expandByScalar(.3);
        if(!active||bounds.distanceToPoint(this.camera.position)<this.camera.near*2||!frustum.intersectsBox(bounds))continue;
        const probe=this.probes.children[issued]??this.createProbe();
        probe.entry=entry;probe.visible=true;bounds.getCenter(probe.position);bounds.getSize(probe.scale);issued++;
      }
      if(issued)r.render(this.probes,this.camera);
    }finally{
      if(this.activeQuery){
        this.gl.endQuery(this.gl.ANY_SAMPLES_PASSED_CONSERVATIVE);
        this.gl.deleteQuery(this.activeQuery);this.activeQuery=null;
      }
      for(const probe of this.probes.children){probe.visible=false;probe.entry=null;}
      r.setRenderTarget(current);r.autoClear=auto;r.shadowMap.needsUpdate=shadowUpdate;
    }
  }
  dispose(){this.rebuild([]);this.probes.clear();this.target?.dispose();this.boxGeometry.dispose();this.probeMaterial.dispose();for(const material of this.depthMaterials.values())material.dispose();}
}
