// Split intersecting rings and retain only edges separating their union from
// empty space. Coordinates remain in save centimetres until rendering.
// The scene works in metres (save positions are divided by 100), so anything
// drawn from these rings has to be converted first.
export const SAVE_TO_SCENE=0.01;
const cross=(a,b)=>a[0]*b[1]-a[1]*b[0];
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]];
const at=(a,d,t)=>[a[0]+d[0]*t,a[1]+d[1]*t];
export function insideRing(p,ring){
  let inside=false;
  for(let i=0,j=ring.length-1;i<ring.length;j=i++){
    const a=ring[i],b=ring[j];
    if((a[1]>p[1])!==(b[1]>p[1])&&p[0]<(b[0]-a[0])*(p[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
  }
  return inside;
}
export function unionBoundary(polygons){
  const rings=Object.values(polygons).filter(r=>r.length>=3),edges=[];
  for(const ring of rings)for(let i=0;i<ring.length;i++){
    const a=ring[i],b=ring[(i+1)%ring.length],d=sub(b,a);
    if(Math.hypot(...d)>1e-8)edges.push({a,d,cuts:[0,1]});
  }
  for(let i=0;i<edges.length;i++)for(let j=i+1;j<edges.length;j++){
    const e=edges[i],f=edges[j],delta=sub(f.a,e.a),den=cross(e.d,f.d);
    if(Math.abs(den)>1e-9){
      const t=cross(delta,f.d)/den,u=cross(delta,e.d)/den;
      if(t>=0&&t<=1&&u>=0&&u<=1){e.cuts.push(t);f.cuts.push(u);}
    }else if(Math.abs(cross(delta,e.d))<1e-7){
      for(const [edge,other] of [[e,f],[f,e]])for(const p of [other.a,at(other.a,other.d,1)]){
        const v=sub(p,edge.a),t=(v[0]*edge.d[0]+v[1]*edge.d[1])/(edge.d[0]**2+edge.d[1]**2);
        if(t>0&&t<1)edge.cuts.push(t);
      }
    }
  }
  const result=[],seen=new Set(),inside=p=>rings.some(r=>insideRing(p,r));
  for(const e of edges){
    const cuts=[...new Set(e.cuts)].sort((a,b)=>a-b),len=Math.hypot(...e.d);
    for(let i=1;i<cuts.length;i++){
      if((cuts[i]-cuts[i-1])*len<1e-6)continue;
      const a=at(e.a,e.d,cuts[i-1]),b=at(e.a,e.d,cuts[i]),m=at(a,sub(b,a),.5);
      const offset=Math.min(.001,(cuts[i]-cuts[i-1])*len*.01),nx=-e.d[1]/len*offset,ny=e.d[0]/len*offset;
      if(inside([m[0]+nx,m[1]+ny])===inside([m[0]-nx,m[1]-ny]))continue;
      const key=[a,b].map(p=>p.map(v=>v.toFixed(5)).join(',')).sort().join('|');
      if(!seen.has(key)){seen.add(key);result.push([a,b]);}
    }
  }
  return result;
}

export function sampleBoundary(segments,heightAt,spacing=1){
  const positions=[];
  for(const [a,b] of segments){
    const n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/100/spacing));
    for(let i=0;i<n;i++)for(const t of [i/n,(i+1)/n]){
      const x=(a[0]+(b[0]-a[0])*t)/100,z=(a[1]+(b[1]-a[1])*t)/100;
      positions.push(x,heightAt(x,z)+.08,z);
    }
  }
  return positions;
}
