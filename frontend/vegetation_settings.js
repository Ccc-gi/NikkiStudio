// Shared uniforms keep home and attached grass in step, including late loads.
export const foliageLight={value:0};
export const grassWindSpeed={value:1};
export const grassWindStrength={value:1};
export const grassMultisampled={value:false};
export const vegetationSettings={budget:null,near:12,distance:26};
export function configureVegetation(v,samples=v.antialias){
  foliageLight.value=v.foliageLight??0;
  grassMultisampled.value=samples>1;
  grassWindSpeed.value=v.windSpeed;
  grassWindStrength.value=v.wind?v.windStrength:0;
  vegetationSettings.budget=v.grassBudget;
  vegetationSettings.near=v.grassNear;
  vegetationSettings.distance=v.grassDistance;
}
