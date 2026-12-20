// Bounded screen-space trace for the opaque home river. Use view metres and
// the same depth decoding as contact shadows. Misses keep the sky reflection.
export const RIVER_REFLECTION = `
uniform vec3 uViewUp;
uniform float uRiverReflection;
uniform sampler2D uMirror;
uniform mat4 uMirrorClip;
uniform float uMirrorLevel,uMirrorValid;
vec2 riverUV(vec3 point){
  return 0.5-0.5*(point.xy/(point.z*uProjectionScale)+uJitter);
}
vec3 reflectRiver(vec3 water,float wave){
  if(uRiverReflection<=0.0 || uPerspective<0.5)return water;
  vec3 origin=contactPosition(vUv);
  vec3 view=normalize(origin);
  float grazing=1.0-clamp(-dot(view,uViewUp),0.0,1.0);
  float strength=min(0.68,uRiverReflection*(0.20+0.68*grazing*grazing));
  strength*=1.0-smoothstep(90.0,185.0,-origin.z);
  if(strength<0.01)return water;
  if(uMirrorValid>0.5){
    float delta=dot(origin,uViewUp)+uMirrorLevel;
    vec4 clip=uMirrorClip*vec4(origin,1.0);
    if(clip.w>0.0&&abs(delta)<0.5){
      vec2 uv=clip.xy/clip.w*.5+.5+wave*vec2(.045,.092);
      vec2 edge=min(uv,1.0-uv);
      vec4 mirror=texture2D(uMirror,uv);
      float fade=(1.0-smoothstep(.13,.5,abs(delta)))*smoothstep(.0,.05,min(edge.x,edge.y));
      float coverage=fade*smoothstep(.03,.97,mirror.a);
      water=mix(water,min(mirror.rgb,vec3(.54)),strength*coverage);
      if(coverage>.99)return water;
      strength*=1.0-coverage;
    }
  }
  vec3 ray=reflect(view,uViewUp);
  ray.xy+=vec2(0.13,0.24)*clamp(wave,-0.24,0.24);
  float nearHit=0.0;
  float farHit=0.24;
  for(int i=0;i<13;i++){
    vec3 point=origin+ray*farHit;
    if(point.z>=-uClip.x)break;
    vec2 uv=riverUV(point);
    if(any(lessThan(uv,vec2(0.0)))||any(greaterThan(uv,vec2(1.0))))break;
    if(contactPosition(uv).z>point.z){
      // Refine the first crossing. Reject discontinuities where a foreground
      // object hides the actual reflector and fade at the viewport edges.
      for(int j=0;j<4;j++){
        float mid=(nearHit+farHit)*0.5;
        vec3 q=origin+ray*mid;
        if(contactPosition(riverUV(q)).z>q.z)farHit=mid;else nearHit=mid;
      }
      vec3 hit=origin+ray*farHit;
      uv=riverUV(hit);
      vec3 surface=contactPosition(uv);
      float gap=abs(surface.z-hit.z);
      float confidence=1.0-smoothstep(0.40,1.5+farHit*0.10,gap);
      confidence*=smoothstep(0.01,0.32,dot(surface-origin,uViewUp));
      vec2 edge=min(uv,1.0-uv);
      confidence*=smoothstep(0.0,0.055,min(edge.x,edge.y));
      vec4 sampleColor=texture2D(tDiffuse,uv);
      if(texture2D(uSurface,uv).a>0.0)break;
      vec2 blur=uTexel*vec2(1.5,0.8);
      vec3 colour=sampleColor.rgb*2.0+texture2D(tDiffuse,uv+blur).rgb+texture2D(tDiffuse,uv-blur).rgb;
      return mix(water,min(colour*0.25,vec3(0.46)),strength*confidence);
    }
    nearHit=farHit;
    farHit=farHit*1.43+0.11;
  }
  return water;
}
`;
