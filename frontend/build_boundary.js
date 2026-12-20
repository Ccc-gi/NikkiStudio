import * as T from 'three';
import {unionBoundary,sampleBoundary} from './build_boundary_geometry.js';

export function installBuildBoundary({scene,ground,camera,controls}){
  const toggle=document.querySelector('#showBuildBoundary'),focus=document.querySelector('#focusBuildBoundary');
  const note=document.querySelector('#buildBoundaryNote');
  // Legality inserts its label after #space later during workspace setup,
  // leaving these two related helpers adjacent in the toolbar.
  document.querySelector('#space').after(toggle.parentElement);
  const boundaryColor='#ffffff';
  const bandColor='#ffffff';
  const layer=new T.Group();layer.name='MaximumBuildBoundary';layer.visible=false;scene.add(layer);
  const ray=new T.Raycaster(),down=new T.Vector3(0,-1,0);
  let bounds=null;
  try{toggle.checked=localStorage.getItem('nikki.buildBoundary')==='true';}catch{}
  function refresh(){layer.visible=toggle.checked&&!!bounds;focus.hidden=!layer.visible;}
  toggle.onchange=()=>{try{localStorage.setItem('nikki.buildBoundary',String(toggle.checked));}catch{}refresh();};
  focus.onclick=()=>{
    if(!bounds)return;
    const center=bounds.getCenter(new T.Vector3()),size=bounds.getSize(new T.Vector3());
    const vertical=T.MathUtils.degToRad(camera.fov),horizontal=2*Math.atan(Math.tan(vertical/2)*camera.aspect);
    const distance=Math.max(size.x,size.z)/2/Math.tan(Math.min(vertical,horizontal)/2)*1.2;
    controls.target.copy(center);camera.position.copy(center).add(new T.Vector3(0,.95,.32).normalize().multiplyScalar(distance));
    camera.far=Math.max(camera.far,distance*4);camera.updateProjectionMatrix();controls.update();
  };
  const ready=fetch('/save_validation_rules.json',{cache:'no-store'}).then(r=>{if(!r.ok)throw Error('HTTP '+r.status);return r.json();}).then(rules=>{
    // sampleBoundary converts the plot's save centimetres into scene metres.
    const edges=unionBoundary(rules.polygons??{});
    if(!edges.length)throw Error('没有可用的地块边界数据');
    ground.updateWorldMatrix(true,false);
    const positions=sampleBoundary(edges,(x,z)=>{
      ray.set(new T.Vector3(x,10000,z),down);
      return ray.intersectObject(ground,false)[0]?.point.y??ground.position.y;
    });
    const geometry=new T.BufferGeometry();geometry.setAttribute('position',new T.Float32BufferAttribute(positions,3));geometry.computeBoundingBox();
    bounds=geometry.boundingBox.clone();
    // A thin translucent ribbon gives the one-pixel contour a readable footprint
    // at oblique angles without filling the entire plot.
    const ribbon=[];
    for(let i=0;i<positions.length;i+=6){
      const a=positions.slice(i,i+3),b=positions.slice(i+3,i+6),dx=b[0]-a[0],dz=b[2]-a[2],len=Math.hypot(dx,dz);
      if(!len)continue;
      const nx=-dz/len*.09,nz=dx/len*.09;
      const p=[a[0]+nx,a[1],a[2]+nz],q=[a[0]-nx,a[1],a[2]-nz],r=[b[0]+nx,b[1],b[2]+nz],s=[b[0]-nx,b[1],b[2]-nz];
      ribbon.push(...p,...q,...r,...r,...q,...s);
    }
    const bandGeometry=new T.BufferGeometry();bandGeometry.setAttribute('position',new T.Float32BufferAttribute(ribbon,3));
    const band=new T.Mesh(bandGeometry,new T.MeshBasicMaterial({color:bandColor,transparent:true,opacity:.3,side:T.DoubleSide,depthWrite:false}));
    const line=new T.LineSegments(geometry,new T.LineBasicMaterial({color:boundaryColor,transparent:true,opacity:.95,depthWrite:false}));
    band.raycast=line.raycast=()=>{};layer.add(band,line);
    note.textContent='全部扩建后的最大范围 · 仅辅助显示，允许越界。当前预览地面为平面。';
    toggle.disabled=false;refresh();
  }).catch(error=>{note.textContent='边界加载失败：'+error.message;toggle.disabled=true;focus.hidden=true;});
  return {ready,layer};
}
