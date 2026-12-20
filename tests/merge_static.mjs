import assert from 'node:assert/strict';
import * as T from 'three';
import {mergeStaticProps} from '../frontend/merge_static.js';

function material(name, {alphaTest = 0, transparent = false} = {}) {
  const m = new T.MeshStandardMaterial({color: 0xffffff});
  m.name = name;
  m.alphaTest = alphaTest;
  m.transparent = transparent;
  return m;
}

function prop(name, mat, x = 0) {
  const object = new T.Mesh(new T.BoxGeometry(1, 1, 1), mat);
  object.name = name;
  object.position.set(x, 0, 0);
  return object;
}

const stone = material('MI_Stone');
const leaf = material('MI_Leaf', {alphaTest: .2});
const glass = material('MI_Glass', {transparent: true});

const root = new T.Group();
// Two boxes sharing a material in the same cell: should weld into one.
const pavedA = prop('paving', stone, 0);
const pavedB = prop('paving', stone, 1);
root.add(pavedA, pavedB);
// A lone box: nothing to weld with, stays as it is.
const alone = prop('statue', material('MI_Statue'), 6);
root.add(alone);
// Foliage cards carry alphaTest; the canopy shadow bake and the AO prepass both
// need them separately, so they must never be merged.
const leafA = prop('leaf', leaf, 0);
const leafB = prop('leaf', leaf, 1);
root.add(leafA, leafB);
// Transparent surfaces need per-object sorting.
const glassA = prop('glass', glass, 0);
const glassB = prop('glass', glass, 1);
root.add(glassA, glassB);
// Instanced meshes are their own batching system already.
const instanced = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), material('MI_Tuft'), 4);
instanced.name = 'tufts';
root.add(instanced);
// The sky is not a prop.
const sky = prop('sky', material('MI_Sky'), 0);
root.add(sky);

const report = mergeStaticProps(root);

assert.equal(report.merged, 1, 'only the stone pair should weld');
assert.equal(report.removed, 2, 'both paving meshes are replaced by the merged one');
assert.equal(root.children.includes(pavedA), false, 'first paving mesh removed');
assert.equal(root.children.includes(pavedB), false, 'second paving mesh removed');
assert.equal(root.children.includes(alone), true, 'lone mesh untouched');
assert.equal(root.children.includes(leafA), true, 'alpha-tested foliage untouched');
assert.equal(root.children.includes(leafB), true, 'alpha-tested foliage untouched');
assert.equal(root.children.includes(glassA), true, 'transparent mesh untouched');
assert.equal(root.children.includes(glassB), true, 'transparent mesh untouched');
assert.equal(root.children.includes(instanced), true, 'instanced mesh untouched');
assert.equal(root.children.includes(sky), true, 'sky untouched');

const merged = root.children.find(o => o.name.startsWith('merged:'));
assert.ok(merged, 'a merged mesh exists');
assert.equal(merged.count, 1);
assert.equal(merged.castShadow, pavedA.castShadow, 'shadow flags carried over');
assert.equal(merged.receiveShadow, pavedA.receiveShadow, 'shadow flags carried over');
assert.equal(merged.matrixAutoUpdate, false, 'merged mesh never re-composes its matrix');
// The two boxes are 1 m apart, so the merged bounds must span both.
merged.geometry.computeBoundingBox();
const size = new T.Vector3();
merged.geometry.boundingBox.getSize(size);
assert.ok(size.x > 1.5, `merged geometry spans both boxes (x=${size.x})`);

// Meshes in different cells stay apart so frustum culling still works: two
// pairs 120 m apart must give two merged meshes, not one.
const spread = new T.Group();
const wood = material('MI_Wood');
spread.add(prop('near', wood, 0), prop('near', wood, 1));
spread.add(prop('far', wood, 120), prop('far', wood, 121));
const spreadReport = mergeStaticProps(spread);
assert.equal(spreadReport.merged, 2, 'one merged mesh per spatial cell');
assert.equal(spread.children.filter(o => o.name.startsWith('merged:')).length, 2);

console.log('merge_static ok');
