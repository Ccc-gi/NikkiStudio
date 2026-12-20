import * as T from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// The garden is assembled from hundreds of small static props that share a
// handful of materials. Each of them costs a draw call, and at 1440p the frame
// is submit-bound rather than fill-bound, so welding them together buys frame
// time. Meshes are bucketed by material *and* by a coarse spatial cell: merging
// the whole island into one mesh would also draw it when it is behind you.
//
// Meshes that other systems need to touch individually are left alone:
//   - instanced meshes (grass, flowers, repeated props)
//   - anything with alphaTest (foliage cards; the canopy shadow bake and the AO
//     prepass both treat those specially)
//   - transparent materials (sorting) and the terrain/water/sky
//   - meshes flagged with userData.noMerge
const CELL = 24;
const MAX_BUCKET_TRIANGLES = 240000;

function triangleCount(geometry) {
  const count = geometry.index ? geometry.index.count : (geometry.attributes.position?.count ?? 0);
  return count / 3;
}

function materialOf(object) {
  return Array.isArray(object.material) ? object.material[0] : object.material;
}

function mergeable(object) {
  if (!object.isMesh || object.isInstancedMesh || object.isSkinnedMesh) return false;
  if (!object.visible || object.userData?.noMerge) return false;
  const material = materialOf(object);
  if (!material || material.transparent) return false;
  if ((material.alphaTest ?? 0) > 0) return false;
  if (!object.geometry?.attributes?.position) return false;
  const named = `${object.name} ${material.name}`;
  return !/sky|cloud|ground|island|water|river|terrain/i.test(named);
}

export function mergeStaticProps(root, {cell = CELL, onReport} = {}) {
  const buckets = new Map();
  const meshes = [];
  root.traverse(object => {
    if (mergeable(object)) meshes.push(object);
  });
  for (const object of meshes) {
    object.updateWorldMatrix(true, false);
    const position = new T.Vector3().setFromMatrixPosition(object.matrixWorld);
    const cellKey = `${Math.round(position.x / cell)},${Math.round(position.z / cell)}`;
    const material = materialOf(object);
    const key = `${material.uuid}|${object.castShadow ? 1 : 0}${object.receiveShadow ? 1 : 0}|${cellKey}`;
    const bucket = buckets.get(key) ?? {material, castShadow: object.castShadow, receiveShadow: object.receiveShadow, meshes: []};
    bucket.meshes.push(object);
    buckets.set(key, bucket);
  }

  let mergedBatches = 0;
  let removed = 0;
  for (const bucket of buckets.values()) {
    if (bucket.meshes.length < 2) continue;
    let total = 0;
    for (const mesh of bucket.meshes) total += triangleCount(mesh.geometry);
    if (total > MAX_BUCKET_TRIANGLES) continue;
    const geometries = [];
    for (const mesh of bucket.meshes) {
      const geometry = mesh.geometry.clone();
      geometry.applyMatrix4(mesh.matrixWorld);
      // Merging needs identical attribute sets; a stray tangent or colour would
      // make mergeGeometries give up and silently return null.
      for (const name of Object.keys(geometry.attributes)) {
        if (!['position', 'normal', 'uv'].includes(name)) geometry.deleteAttribute(name);
      }
      if (!geometry.attributes.normal) geometry.computeVertexNormals();
      if (!geometry.attributes.uv) {
        const count = geometry.attributes.position.count;
        geometry.setAttribute('uv', new T.BufferAttribute(new Float32Array(count * 2), 2));
      }
      geometries.push(geometry);
    }
    const merged = mergeGeometries(geometries, false);
    if (!merged) continue;
    const mesh = new T.Mesh(merged, bucket.material);
    mesh.castShadow = bucket.castShadow;
    mesh.receiveShadow = bucket.receiveShadow;
    mesh.matrixAutoUpdate = false;
    mesh.name = `merged:${bucket.material.name || 'material'}`;
    root.add(mesh);
    mergedBatches += 1;
    for (const old of bucket.meshes) {
      old.parent?.remove(old);
      removed += 1;
    }
  }
  onReport?.({merged: mergedBatches, removed});
  return {merged: mergedBatches, removed};
}
