import * as T from 'three';

// Periodic 3D shape noise. Constructed once, sampled only while baking the sky.
// No downloaded image, per-frame ray march or camera-dependent cloud rebuild.
export function createCloudNoise(size=64){
  const cells=8,data=new Uint8Array(size*size*size*4);
  const wrap=v=>(v%cells+cells)%cells;
  const hash=(x,y,z,seed=0)=>{
    let n=Math.imul(wrap(x)+17,374761393)^Math.imul(wrap(y)+31,668265263)^Math.imul(wrap(z)+47,1274126177)^seed;
    n=Math.imul(n^(n>>>13),1274126177);return ((n^(n>>>16))>>>0)/4294967295;
  };
  const fade=x=>x*x*(3-2*x),mix=(a,b,t)=>a+(b-a)*t;
  let index=0;
  for(let z=0;z<size;z++)for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const px=x/size*cells,py=y/size*cells,pz=z/size*cells;
    const ix=Math.floor(px),iy=Math.floor(py),iz=Math.floor(pz),fx=fade(px-ix),fy=fade(py-iy),fz=fade(pz-iz);
    const plane=dz=>mix(mix(hash(ix,iy,iz+dz),hash(ix+1,iy,iz+dz),fx),mix(hash(ix,iy+1,iz+dz),hash(ix+1,iy+1,iz+dz),fx),fy);
    const value=mix(plane(0),plane(1),fz);
    let distance=4;
    for(let dz=-1;dz<=1;dz++)for(let dy=-1;dy<=1;dy++)for(let dx=-1;dx<=1;dx++){
      const cx=ix+dx,cy=iy+dy,cz=iz+dz;
      const vx=cx+.15+.7*hash(cx,cy,cz,123)-px,vy=cy+.15+.7*hash(cx,cy,cz,456)-py,vz=cz+.15+.7*hash(cx,cy,cz,789)-pz;
      distance=Math.min(distance,vx*vx+vy*vy+vz*vz);
    }
    data[index++]=Math.round(value*255);
    data[index++]=Math.round(Math.max(0,1-Math.sqrt(distance))*255);
    data[index++]=0;data[index++]=255;
  }
  const texture=new T.Data3DTexture(data,size,size,size);
  texture.name='MorningCloudShape';texture.format=T.RGBAFormat;
  texture.minFilter=texture.magFilter=T.LinearFilter;
  texture.wrapS=texture.wrapT=texture.wrapR=T.RepeatWrapping;
  texture.unpackAlignment=1;texture.needsUpdate=true;
  return texture;
}

export const CLOUD_SKY_FRAGMENT=`
precision highp sampler3D;
uniform sampler3D uCloudNoise;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform vec3 uGround;
uniform vec3 uSunDirection;
uniform vec3 uSunColor;
uniform float uSunGlow;
uniform float uCloudHeight;
uniform float uCloudOpacity;
uniform float uCloudScale;
uniform float uCloudCoverage;
uniform float uSkyCloudScale;
uniform float uSkyCloudCoverage;
uniform float uSkyCloudOpacity;
varying vec3 vDirection;

float cloudDensity(vec3 p,float bottom,float thickness,float scale,float coverage){
  float h=(p.y-bottom)/thickness;
  if(h<=0.0||h>=1.0)return 0.0;
  vec3 q=p*scale*0.12;
  q.y*=1.25;
  vec2 shape=texture(uCloudNoise,q).rg;
  vec2 detail=texture(uCloudNoise,q*3.07+vec3(.13,.27,.49)).rg;
  vec2 fine=texture(uCloudNoise,q*8.13+vec3(.41,.09,.32)).rg;
  // Broad masses with rounded lobes; fine noise only erodes their silhouette.
  float body=dot(shape,vec2(.27,.39))+dot(detail,vec2(.10,.24));
  float profile=smoothstep(0.0,.14,h)*(1.0-smoothstep(.36,1.0,h));
  float threshold=coverage*.45+.08+(1.0-profile)*.32;
  float density=max(0.0,body-threshold+dot(fine,vec2(.09,.10))-.13);
  return clamp(density*11.0,0.0,1.0)*profile;
}

vec3 cloudLayer(vec3 d,vec3 background,float bottom,float thickness,float scale,float coverage,float opacity){
  if(opacity<=.001||abs(d.y)<.008)return background;
  // These clouds are distant scenery: a stable sky origin prevents swimming or
  // cubemap rebakes while editing. Terrain fog remains camera-relative.
  vec3 origin=vec3(0.0,180.0,0.0);
  float a=(bottom-origin.y)/d.y,b=(bottom+thickness-origin.y)/d.y;
  float start=max(0.0,min(a,b)),finish=min(6500.0,max(a,b));
  if(finish<=start)return background;
  float stepLength=(finish-start)/112.0;
  float transmittance=1.0;vec3 radiance=vec3(0.0);
  vec3 sunlight=normalize(uSunDirection);
  float forward=pow(max(dot(d,sunlight),0.0),8.0);
  // Daylight reaches the cloud base from the sky; the sun warms its upper rim.
  float day=smoothstep(.25,.72,sunlight.y);
  // The lower deck occupies most of the frame in an aerial view. Keep its
  // broad, sunlit tops below the bloom threshold and retain shadow detail.
  float sea=step(d.y,0.0);
  vec3 shade=mix(uZenith,uHorizon,.65)*mix(.18,.37,day)+vec3(.035,.065,.12);
  vec3 lit=uGround*mix(vec3(1.0),uSunColor,.65)*mix(1.2,1.65-.85*sea,day);
  float jitter=fract(sin(dot(d,vec3(127.1,311.7,74.7)))*43758.5453);
  for(int i=0;i<112;i++){
    vec3 p=origin+d*(start+(float(i)+jitter)*stepLength);
    float density=cloudDensity(p,bottom,thickness,scale,coverage);
    if(density>.001){
      float closeShade=cloudDensity(p+sunlight*45.0,bottom,thickness,scale,coverage);
      float farShade=cloudDensity(p+sunlight*120.0,bottom,thickness,scale,coverage);
      float direct=exp(-(closeShade*45.0+farShade*75.0)*.018);
      vec3 gradient=vec3(
        cloudDensity(p+vec3(18,0,0),bottom,thickness,scale,coverage),
        cloudDensity(p+vec3(0,18,0),bottom,thickness,scale,coverage),
        cloudDensity(p+vec3(0,0,18),bottom,thickness,scale,coverage))-vec3(density);
      vec3 normal=normalize(-gradient+vec3(0,.0001,0));
      direct*=.35+.65*max(dot(normal,sunlight),0.0);
      float silver=pow(1.0-density,2.0)*forward*.18;
      vec3 lighting=shade+lit*(direct*.85+silver);
      float alpha=1.0-exp(-density*stepLength*.042);
      radiance+=transmittance*alpha*lighting;
      transmittance*=1.0-alpha;
      if(transmittance<.008)break;
    }
  }
  // Thin wisps are translucent, dense pockets have a defined silver edge.
  float coverageAlpha=smoothstep(.05,.85,1.0-transmittance)*opacity;
  vec3 cloud=radiance/max(1.0-transmittance,.001);
  cloud=mix(uHorizon,cloud,exp(-start*.00014));
  return mix(background,cloud,coverageAlpha);
}

void main(){
  vec3 d=normalize(vDirection),sun=normalize(uSunDirection);
  float up=max(d.y,0.0);
  // Concentrate the pale, long atmospheric path near the horizon at noon.
  // Keep low-sun warmth tied to elevation instead of baking dawn into all skies.
  float day=smoothstep(.25,.72,sun.y);
  float gradient=mix(pow(up,.45),up*1.095/(up+.095),day);
  vec3 sky=mix(uHorizon,uZenith,gradient);
  if(d.y<0.0)sky=mix(uHorizon,uZenith,clamp(-d.y*.8,0.0,.55));
  sky=mix(sky,vec3(.86,.72,.56),exp(-abs(d.y)*9.0)*.14*(1.0-day));
  float facing=max(dot(normalize(vec3(d.x,.1,d.z)),normalize(vec3(sun.x,.1,sun.z))),0.0);
  float dawn=pow(facing,3.0)*exp(-abs(d.y)*5.0);
  sky=mix(sky,vec3(1.10,.82,.57),dawn*.38*(1.0-day));
  float sunDot=max(dot(d,sun),0.0);
  sky+=uSunColor*(pow(sunDot,4200.0)*5.0+pow(sunDot,180.0)*.25+pow(sunDot,8.0)*.10)*uSunGlow;
  sky=cloudLayer(d,sky,uCloudHeight-360.0,420.0,uCloudScale,uCloudCoverage,uCloudOpacity);
  sky=cloudLayer(d,sky,350.0,520.0,uSkyCloudScale,uSkyCloudCoverage,uSkyCloudOpacity);
  gl_FragColor=vec4(max(sky,0.0),1.0);
}`;
