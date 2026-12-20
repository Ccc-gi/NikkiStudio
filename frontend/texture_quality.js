export function textureQualityForLevel(level){return level==='fine'?'original':level==='light'?'light':'preview';}

// Use existing compressed mip levels without resampling game pixels or exports.
export function applyTextureQuality(texture,quality){
  if(!texture.isCompressedTexture||quality==='original')return texture;
  const maxSize=quality==='light'?512:1024;
  const index=texture.mipmaps.findIndex(m=>m.width<=maxSize&&m.height<=maxSize&&m.width%4===0&&m.height%4===0);
  if(index>0){
    // Subarray views retain the entire original KTX allocation. Copy just the
    // selected mip payloads so a light fallback also saves decoded CPU memory.
    texture.mipmaps=texture.mipmaps.slice(index).map(m=>({...m,data:m.data.slice()}));
    texture.image.width=texture.mipmaps[0].width;texture.image.height=texture.mipmaps[0].height;
  }
  return texture;
}
