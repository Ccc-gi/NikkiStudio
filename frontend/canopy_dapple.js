import * as T from 'three';

// Art-directed pools in garden world coordinates, measured at the boardwalk
// bend and the lawn beside the bench. The projector stays put as the camera moves.
const pools=[
  {target:[126.054, .878, 30.231],height:8,angle:.58,intensity:400},
  {target:[123.419, .313, 36.926],height:7,angle:.63,intensity:220}
];

function canopyCookie(){
  const size=128,pixels=new Uint8Array(size*size*4);
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const u=x/size,v=y/size;
    const pattern=Math.sin(17*u+3*Math.sin(6*v))*Math.cos(14*v+2*Math.sin(9*u))+.26*Math.sin(34*u+20*v);
    const value=Math.round(255*(.2+.8*T.MathUtils.smoothstep(pattern,-.5,.55)));
    const i=(y*size+x)*4;
    pixels[i]=pixels[i+1]=pixels[i+2]=value;
    pixels[i+3]=255;
  }
  const map=new T.DataTexture(pixels,size,size);
  map.magFilter=map.minFilter=T.LinearFilter;
  map.needsUpdate=true;
  return map;
}

export function createCanopyDapple(scene){
  const group=new T.Group(),map=canopyCookie();
  group.name='GardenCanopyDapple';
  const lights=pools.map(({target,height,angle,intensity})=>{
    const light=new T.SpotLight(0xffedc9,intensity,height*4,angle,.98,2);
    light.target.position.fromArray(target);
    light.position.copy(light.target.position).add(new T.Vector3(2,height,3));
    light.map=map;
    group.add(light,light.target);
    return light;
  });
  scene.add(group);
  return (enabled,sunScale)=>{
    group.visible=enabled&&sunScale>0;
    lights.forEach((light,i)=>{light.intensity=pools[i].intensity*sunScale;});
  };
}
