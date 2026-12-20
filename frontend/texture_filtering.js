let requested=8,maximum=8;
// Weak references avoid retaining textures from discarded assets.
const textures=new Set(),registered=new WeakSet();
export function registerTextureFiltering(texture){
  if(!texture?.isTexture)return;
  if(!registered.has(texture)){registered.add(texture);textures.add(new WeakRef(texture));}
  const value=Math.min(requested,maximum);
  if(texture.anisotropy!==value){texture.anisotropy=value;texture.needsUpdate=true;}
}
export function configureTextureFiltering(value=requested,max=maximum){
  requested=value;maximum=max;
  for(const ref of textures){const texture=ref.deref();if(texture)registerTextureFiltering(texture);else textures.delete(ref);}
  return Math.min(requested,maximum);
}
export function prepareTextureFiltering(root){
  const seen=new Set();
  root.traverse(o=>{
    if(!o.isMesh)return;
    for(const material of Array.isArray(o.material)?o.material:[o.material]){
      if(!material||seen.has(material))continue;
      seen.add(material);
      for(const value of Object.values(material))if(value?.isTexture)registerTextureFiltering(value);
    }
  });
}
