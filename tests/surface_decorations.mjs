import assert from 'node:assert/strict';
import * as T from 'three';
import {packedDensity,surfaceCoverage,surfaceGrassIndex,surfaceHeight,surfaceVerticalScale,surfaceWeight,speciesBudget} from '../frontend/surface_decorations.js';
import {placementSupportPoints} from '../frontend/workspace_placement.js';
const grid={resolution:{X:2,Y:2},weights:[0,255,128,0]};
assert.equal(surfaceWeight(grid,.1,.1),0);
assert.equal(surfaceWeight(grid,.9,.1),1);
assert.equal(surfaceWeight(grid,.1,.9),128/255);
assert.equal(surfaceCoverage(grid,.1,.9),true);
assert.equal(surfaceCoverage(grid,.9,.9),false);
// schema 2 payloads still decode through the legacy coverage table
assert.equal(surfaceCoverage({...grid,weights:undefined,coverage:[0,255,128,0]},.9,.1),true);
assert.equal(surfaceWeight({resolution:{X:1,Y:1},weights:[255]},0,0),1);
assert.equal(surfaceWeight({...grid,weights:[255]},0,0),0,'size mismatch stays uncovered');
assert.equal(surfaceWeight({resolution:{X:2,Y:2}},0,0),0,'missing table stays uncovered');
// one byte packs four 2-bit densities; heights are biased centimetres
const packed={resolution:{X:3,Y:1},weights:[228],heights:[32768,32868,0]};
assert.deepEqual([0,1,2,3].map(field=>packedDensity(packed,field,0)),[0,1,2,3]);
assert.equal(surfaceHeight(packed,.1,0),0);
assert.equal(surfaceHeight(packed,.5,0),1);
assert.equal(surfaceHeight(packed,.9,0),null);
assert.equal(packedDensity({resolution:{X:1,Y:1}},0,0),0,'missing table has no density');
assert.equal(speciesBudget({},5000,5000),1500,'50 m slope caps the budget');
assert.equal(speciesBudget({},100,100),240,'tiny items keep a readable minimum');
assert.ok(speciesBudget({},2500,2500)<1500);
// A squashed terrain component stores the bake in its squashed space already;
// the decoration has to cancel that parent scale exactly once.
assert.equal(surfaceVerticalScale({scale:[1,1,.375]}),1/.375);
assert.equal(surfaceVerticalScale({scale:[1,1,1]}),1);
assert.equal(surfaceVerticalScale(undefined),1);
// The synthetic index covers the bake in the component's local space; the
// field's inverse parent scale must not leak into height sampling.
const local=new T.Group(),part=new T.Mesh(new T.BoxGeometry(4,2,4));local.scale.set(1,.5,1);local.add(part);local.updateMatrixWorld(true);
const grassIndex=surfaceGrassIndex({resolution:{X:2,Y:2},heights:[32768,32868,32968,33068]},local,part);
assert.equal(grassIndex.triangles.length,8);
assert.equal(grassIndex.sampleHeight(-2,-2),0);
assert.equal(grassIndex.sampleHeight(0,0),3);
assert.ok(grassIndex.normalAt(0,0).y>0);
const node=new T.Group(),base=new T.Mesh(new T.BoxGeometry(2,2,2));node.add(base);
const before=placementSupportPoints([node]);
const flowers=new T.InstancedMesh(new T.BoxGeometry(100,100,100),new T.MeshBasicMaterial(),1);
flowers.userData.surfaceDecorations=true;flowers.setMatrixAt(0,new T.Matrix4().makeTranslation(0,-100,0));node.add(flowers);
assert.deepEqual(placementSupportPoints([node]),before);
console.log('PASS coverage weights, packed 2-bit density, height field, species budget and decoration-independent placement');
