import * as T from 'three';

// Procedural ground texture used while game materials are unavailable.
export function createMeadowTexture() {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 256;
  const c = canvas.getContext('2d'); c.fillStyle = '#8c9e64'; c.fillRect(0, 0, 256, 256);
  let seed = 918; const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  for (let i = 0; i < 14000; i++) {
    const shade = 80 + Math.floor(random() * 40); c.fillStyle = `rgba(${shade + 26},${shade + 43},${shade - 6},.16)`;
    c.fillRect(random() * 256, random() * 256, 1 + random() * 3, 1 + random() * 4);
  }
  const texture = new T.CanvasTexture(canvas); texture.wrapS = texture.wrapT = T.RepeatWrapping;
  texture.colorSpace = T.SRGBColorSpace; texture.anisotropy = 4; return texture;
}
