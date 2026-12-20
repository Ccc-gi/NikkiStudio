import {BufferAttribute,Vector3} from 'three';

// Estimate leaf cover in the rest mesh once. Shared geometry and all its
// instances use the same four bytes per vertex, including native LODs.
const cells=8;
const fields=new WeakMap();
const cell=x=>Math.min(cells-1,Math.max(0,Math.floor(x*cells)));
const index=(x,y,z)=>(y*cells+z)*cells+x;

function canopyField(geometry){
  if(!geometry.boundingBox)geometry.computeBoundingBox();
  const box=geometry.boundingBox,extent=box.getSize(new Vector3());
  extent.max(new Vector3(.001,.001,.001));
  const positions=geometry.attributes.position,indices=geometry.index;
  const count=indices?.count??positions.count;
  const coverage=new Float32Array(cells**3),visibility=new Float32Array(cells**3);
  const a=new Vector3(),b=new Vector3(),c=new Vector3(),center=new Vector3(),area=new Vector3();
  const tileArea=extent.x*extent.z/(cells*cells);
  for(let i=0;i+2<count;i+=3){
    a.fromBufferAttribute(positions,indices?indices.getX(i):i);
    b.fromBufferAttribute(positions,indices?indices.getX(i+1):i+1);
    c.fromBufferAttribute(positions,indices?indices.getX(i+2):i+2);
    center.copy(a).add(b).add(c).multiplyScalar(1/3).sub(box.min).divide(extent);
    area.crossVectors(b.sub(a),c.sub(a));
    // Vertical leaves also obstruct oblique sky light. Cards include empty
    // alpha margins, so their full triangle area would overstate extinction.
    const depth=(Math.abs(area.y)*.75+area.length()*.25)*.5/tileArea;
    coverage[index(cell(center.x),cell(center.y),cell(center.z))]+=depth;
  }
  for(let z=0;z<cells;z++)for(let x=0;x<cells;x++){
    let above=0;
    for(let y=cells-1;y>=0;y--){
      let layer=0;
      for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
        const sx=x+dx,sz=z+dz;
        if(sx<0||sz<0||sx>=cells||sz>=cells)continue;
        const weight=(dx===0?2:1)*(dz===0?2:1)/16;
        layer+=weight*Math.min(4,coverage[index(sx,y,sz)]);
      }
      visibility[index(x,y,z)]=Math.exp(-.65*(above+layer*.25));
      above+=layer;
    }
  }
  return {min:box.min.clone(),extent,visibility};
}

function sampleVisibility(grid,x,y,z){
  const u=Math.max(0,Math.min(cells-1,x*cells-.5)),v=Math.max(0,Math.min(cells-1,y*cells-.5)),w=Math.max(0,Math.min(cells-1,z*cells-.5));
  const a=Math.floor(u),b=Math.floor(v),c=Math.floor(w);
  const dx=u-a,dy=v-b,dz=w-c;
  let value=0;
  for(let k=0;k<2;k++)for(let j=0;j<2;j++)for(let i=0;i<2;i++){
    value+=grid[index(Math.min(cells-1,a+i),Math.min(cells-1,b+j),Math.min(cells-1,c+k))]
      *(i?dx:1-dx)*(j?dy:1-dy)*(k?dz:1-dz);
  }
  return value;
}

export function prepareFoliageForm(geometry,base=geometry){
  if(geometry.hasAttribute('foliageForm'))return;
  let field=fields.get(base);
  if(!field){field=canopyField(base);fields.set(base,field);}
  const positions=geometry.attributes.position,packed=new Uint8Array(positions.count*4);
  const p=new Vector3(),outward=new Vector3();
  for(let i=0;i<positions.count;i++){
    p.fromBufferAttribute(positions,i).sub(field.min).divide(field.extent);
    // The crown is a broad dome. Keep a little upward bias near its centre.
    outward.set(2*p.x-1,1.7*p.y-.62,2*p.z-1).normalize();
    packed[i*4]=Math.round((outward.x*.5+.5)*255);
    packed[i*4+1]=Math.round((outward.y*.5+.5)*255);
    packed[i*4+2]=Math.round((outward.z*.5+.5)*255);
    packed[i*4+3]=Math.round(255*sampleVisibility(field.visibility,p.x,p.y,p.z));
  }
  geometry.setAttribute('foliageForm',new BufferAttribute(packed,4,true));
}
