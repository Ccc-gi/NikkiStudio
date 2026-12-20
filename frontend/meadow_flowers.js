import * as T from 'three';
import {indexFloor, floorHeight} from './home_grass.js';

// Scattered meadow blossoms. The garden beds already carry the showy flowers; what
// makes an open lawn read as a meadow instead of a carpet is the small stuff
// dotted through the grass, in loose patches rather than an even sprinkle.
function hash2(x, y) {
  const v = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return v - Math.floor(v);
}
function noise2(x, y) {
  const ix = Math.floor(x), iy = Math.floor(y);
  const fx = x - ix, fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy), b = hash2(ix + 1, iy), c = hash2(ix, iy + 1), d = hash2(ix + 1, iy + 1);
  return (a + (b - a) * ux) * (1 - uy) + (c + (d - c) * ux) * uy;
}

const SPACING = 0.9, RADIUS = 46, CAPACITY = 5600;

function blossomTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, size, size);
  const c = size / 2;
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 - Math.PI / 2;
    ctx.beginPath();
    ctx.ellipse(c + Math.cos(a) * 13, c + Math.sin(a) * 13, 11, 9, a, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.fillStyle = '#ffe9a8';
  ctx.beginPath();
  ctx.arc(c, c, 7, 0, Math.PI * 2);
  ctx.fill();
  const texture = new T.CanvasTexture(canvas);
  texture.colorSpace = T.SRGBColorSpace;
  texture.anisotropy = 4;
  return texture;
}

function crossedQuads() {
  const plane = new T.PlaneGeometry(1, 1);
  plane.translate(0, .5, 0);
  const a = plane.clone();
  const b = plane.clone().rotateY(Math.PI / 2);
  const merged = new T.BufferGeometry();
  const pos = [], uv = [], index = [];
  for (const g of [a, b]) {
    const p = g.getAttribute('position'), u = g.getAttribute('uv'), idx = g.index;
    const base = pos.length / 3;
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      uv.push(u.getX(i), u.getY(i));
    }
    for (let i = 0; i < idx.count; i++) index.push(base + idx.getX(i));
  }
  merged.setAttribute('position', new T.Float32BufferAttribute(pos, 3));
  merged.setAttribute('uv', new T.Float32BufferAttribute(uv, 2));
  merged.setIndex(index);
  merged.computeVertexNormals();
  return merged;
}

export function createMeadowFlowers(scene, publicScene) {
  const index = indexFloor(publicScene);
  if (!index.triangles.length) throw Error('未找到游戏地面');

  const material = new T.MeshStandardMaterial({
    map: blossomTexture(),
    transparent: false,
    alphaTest: .45,
    roughness: .85,
    metalness: 0,
    side: T.DoubleSide
  });
  // Same gust clock as the grass: a blossom standing still inside a moving field
  // is what gives the whole thing away. Smaller amplitude, since a stem flexes
  // less than a blade.
  const wind = {value: 0};
  material.onBeforeCompile = shader => {
    shader.uniforms.uFlowerWind = wind;
    shader.vertexShader = 'uniform float uFlowerWind;\n' + shader.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
      #ifdef USE_INSTANCING
        vec3 flowerOrigin=vec3(instanceMatrix[3][0],instanceMatrix[3][1],instanceMatrix[3][2]);
      #else
        vec3 flowerOrigin=vec3(0.0);
      #endif
      float flowerPhase=uFlowerWind*1.6+flowerOrigin.x*.42+flowerOrigin.z*.31;
      float flowerBend=sin(flowerPhase)*.62+sin(flowerPhase*2.3+1.7)*.38;
      float flowerTip=clamp(position.y,0.0,1.0);
      transformed.x+=flowerBend*flowerTip*.085;
      transformed.z+=cos(flowerPhase*.77)*flowerTip*.05;`);
  };
  material.customProgramCacheKey = () => 'meadow-flower-wind';
  const batch = new T.InstancedMesh(crossedQuads(), material, CAPACITY);
  batch.onBeforeRender = () => { wind.value = performance.now() * .001; };
  batch.count = 0;
  batch.frustumCulled = false;
  batch.raycast = () => {};
  batch.castShadow = false;
  batch.receiveShadow = true;
  batch.name = 'MeadowFlowers';
  const group = new T.Group();
  group.name = 'MeadowFlowersGroup';
  group.add(batch);
  group.visible = false;
  scene.add(group);

  // Warm yellows dominate, with a scatter of white and the odd pink.
  const palette = [
    new T.Color(0xd8ae2e), new T.Color(0xcbb444), new T.Color(0xcfcab2),
    new T.Color(0xd08b9c), new T.Color(0xc79a26)
  ];

  const matrix = new T.Matrix4(), position = new T.Vector3(), scale = new T.Vector3();
  const up = new T.Vector3(0, 1, 0), quat = new T.Quaternion(), twist = new T.Quaternion();
  // One allocation per instance here was pure GC pressure on every rebuild.
  const tiltAxis = new T.Vector3(1, 0, 0);
  let lastX = Infinity, lastZ = Infinity, enabled = false;

  function update(camera, active) {
    enabled = active;
    group.visible = active;
    if (!active) return;
    const cx = camera.position.x, cz = camera.position.z;
    if (Math.hypot(cx - lastX, cz - lastZ) < 9) return;
    lastX = cx; lastZ = cz;

    const ix0 = Math.floor((cx - RADIUS) / SPACING), ix1 = Math.ceil((cx + RADIUS) / SPACING);
    const iz0 = Math.floor((cz - RADIUS) / SPACING), iz1 = Math.ceil((cz + RADIUS) / SPACING);
    let count = 0;
    for (let ix = ix0; ix <= ix1 && count < CAPACITY; ix++) {
      for (let iz = iz0; iz <= iz1 && count < CAPACITY; iz++) {
        const x = (ix + hash2(ix, iz)) * SPACING;
        const z = (iz + hash2(ix + 71, iz - 13)) * SPACING;
        const distance = Math.hypot(x - cx, z - cz);
        // A crossed card right under the lens reads as a flat sticker, and a
        // person standing in a meadow is not looking at their own boots.
        if (distance < 1.6) continue;
        // Loose clumps: a uniform sprinkle looks like noise, patches look grown.
        const clump = noise2(x * .085, z * .085);
        if (clump < .50) continue;
        if (hash2(ix + 17, iz + 29) > (clump - .50) * 2.8 + .12) continue;
        const fade = T.MathUtils.smoothstep(RADIUS - distance, 0, 18);
        if (fade <= hash2(ix + 5, iz + 3)) continue;
        const hit = floorHeight(index, x, z);
        if (!hit) continue;
        // Blossoms are centimetres, not metres: the quad is unit-sized so this
        // scale is the actual flower size.
        const s = (.13 + hash2(ix + 11, iz + 7) * .09) * (.72 + fade * .28);
        // Sit a little proud of the ground: the blades are ~40 cm and a
        // blossom at turf level is invisible from eye height.
        position.set(x, hit.y + .36, z);
        quat.setFromAxisAngle(up, hash2(ix + 3, iz + 19) * Math.PI * 2);
        quat.multiply(twist.setFromAxisAngle(tiltAxis, (hash2(ix + 23, iz + 31) - .5) * .35));
        scale.set(s, s * (.8 + hash2(ix + 41, iz + 13) * .5), s);
        matrix.compose(position, quat, scale);
        batch.setMatrixAt(count, matrix);
        const pick = palette[Math.floor(hash2(ix + 61, iz + 43) * palette.length) % palette.length];
        batch.setColorAt(count, pick);
        count++;
      }
    }
    batch.count = count;
    batch.instanceMatrix.needsUpdate = true;
    if (batch.instanceColor) batch.instanceColor.needsUpdate = true;
    group.userData.count = count;
  }

  return {
    group, update,
    dispose() { scene.remove(group); batch.geometry.dispose(); material.map?.dispose(); material.dispose(); },
    get enabled() { return enabled; }
  };
}
