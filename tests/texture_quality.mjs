import assert from 'node:assert/strict';
import * as T from 'three';
import {applyTextureQuality,textureQualityForLevel} from '../frontend/texture_quality.js';
const levels=[2048,1024,512,256,128,64,32,16,8,4,2,1];
const make=()=>new T.CompressedTexture(levels.map(size=>({width:size,height:size,data:new Uint8Array(16)})),2048,2048);
for(const [level,size] of [['fine',2048],['standard',1024],['light',512]]){
  const texture=make(),first=texture.mipmaps.find(m=>m.width===size),last=texture.mipmaps.at(-1);
  applyTextureQuality(texture,textureQualityForLevel(level));
  assert.equal(texture.image.width,size);assert.equal(texture.image.height,size);
  assert.deepEqual(texture.mipmaps[0],first);assert.deepEqual(texture.mipmaps.at(-1),last);
  assert.deepEqual(texture.mipmaps[0].data,first.data);
  if(level==='fine')assert.equal(texture.mipmaps[0].data,first.data);
  else assert.notEqual(texture.mipmaps[0].data.buffer,first.data.buffer,'trimmed mips must release the full source allocation');
}
const small=new T.CompressedTexture([{width:256,height:128,data:new Uint8Array(16)}],256,128);
applyTextureQuality(small,'preview');assert.equal(small.image.width,256);
console.log('PASS: fine preserves full compressed texture; standard/light use existing mip levels and unchanged pixels');

// A mip promoted to base level must begin on complete BC blocks in both axes.
const cropped=new T.CompressedTexture([1200,600,300,150,75].map(width=>({
  width,height:width/2|0,data:new Uint8Array(16)
})),1200,600);
applyTextureQuality(cropped,'light');
assert.equal(cropped.image.width,1200,'retain the valid base when every small mip is unaligned');
