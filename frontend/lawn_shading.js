// All lawn surfaces use the same continuous world-space colour field. No
// per-tuft random sampling of the large patches, even when a LOD changes.
export const LAWN_FIELD = `
float lawnHash(vec2 cell){
  vec3 p=fract(cell.xyx*vec3(.1031,.1030,.0973));
  p+=dot(p,p.yzx+33.33);
  return fract((p.x+p.y)*p.z);
}
float lawnNoise(vec2 p){
  vec2 i=floor(p),f=fract(p);
  f=f*f*(3.0-2.0*f);
  return mix(mix(lawnHash(i),lawnHash(i+vec2(1,0)),f.x),
             mix(lawnHash(i+vec2(0,1)),lawnHash(i+vec2(1,1)),f.x),f.y);
}
vec3 lawnTint(vec2 xz){
  vec2 p=mat2(.8,.6,-.6,.8)*xz;
  float meadow=lawnNoise(p*.035+vec2(4.2,1.7));
  float patchTone=lawnNoise(xz*.103+meadow*1.3);
  float tuft=lawnNoise(p*.31+patchTone*.8);
  float dry=smoothstep(.19,.81,.48*meadow+.37*patchTone+.15*tuft);
  return mix(vec3(.61,.80,1.02),vec3(1.17,1.09,.89),dry);
}
`;
