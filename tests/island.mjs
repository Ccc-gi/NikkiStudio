import assert from 'node:assert/strict';
const {buildIslandFromLoops,chainLoops}=await import('../frontend/scene_ground.js');
const {unionBoundary,SAVE_TO_SCENE}=await import('../frontend/build_boundary_geometry.js');

// The plot outline has to close into rings, otherwise the island cannot be built.
const square=[[[0,0],[1000,0]],[[1000,0],[1000,1000]],[[1000,1000],[0,1000]],[[0,1000],[0,0]]];
const loops=chainLoops(square);
assert.equal(loops.length,1,'a closed square chains into one ring');
assert.equal(loops[0].length,4);

// Two disjoint rings stay separate.
const two=chainLoops([...square,[[2000,0],[3000,0]],[[3000,0],[3000,1000]],[[3000,1000],[2000,1000]],[[2000,1000],[2000,0]]]);
assert.equal(two.length,2,'disjoint edges become separate rings');

const geometry=buildIslandFromLoops([[[0,0],[1000,0],[1000,1000],[0,1000]]]);
const position=geometry.attributes.position,uv=geometry.attributes.uv,index=geometry.index;
assert.ok(position.count>8);
assert.ok(uv&&uv.count===position.count,'every vertex carries a surface UV');
for(let i=0;i<uv.count;i++){
  if(position.getZ(i)!==0)continue; // rim rows tile their own sheet
  assert.ok(uv.getX(i)>=-0.01&&uv.getX(i)<=1.01,'cap u stays in the sheet');
  assert.ok(uv.getY(i)>=-0.01&&uv.getY(i)<=1.01,'cap v stays in the sheet');
}
const [grass,rock]=geometry.groups;
assert.equal(grass.start,0);
assert.ok(grass.count>0&&rock.count>0,'cap and rim are separate material groups');
assert.equal(grass.count+rock.count,index.count);
// Every cap triangle must face up (local +Z) and cover the plot footprint. The
// group also holds the grass lip, so only the triangulated cap is checked here.
const capTriangles=2; // a 4 point ring triangulates into two triangles
let capArea=0;
for(let t=0;t<capTriangles;t++){
  const a=index.getX(t*3),b=index.getX(t*3+1),c=index.getX(t*3+2);
  const ax=position.getX(a),ay=position.getY(a),bx=position.getX(b),by=position.getY(b),cx=position.getX(c),cy=position.getY(c);
  const area=(bx-ax)*(cy-ay)-(by-ay)*(cx-ax);
  assert.ok(area>0,`cap triangle ${t} faces up in local space (${area})`);
  capArea+=area/2;
}
assert.ok(Math.abs(capArea-1)<0.02,`cap covers the normalised plot (${capArea})`);
// The rim reaches well below the cap, and the deepest point is the island tip.
let minZ=0,capTop=0;
for(let i=0;i<position.count;i++){
  const z=position.getZ(i);
  if(z<minZ)minZ=z;
  if(z>capTop)capTop=z;
}
assert.ok(minZ<-0.2,'the island has a rock underside');
assert.ok(capTop===0,'the plateau stays flat at zero');
assert.ok(geometry.userData.depthMetres>0,'the island reports its depth');
// Save-space centimetres become scene metres, the unit the furniture uses.
assert.equal(SAVE_TO_SCENE,0.01);
const plot=[[[0,0],[10000,0]],[[10000,0],[10000,8000]],[[10000,8000],[0,8000]],[[0,8000],[0,0]]];
const metres=chainLoops(plot).map(loop=>loop.map(([x,z])=>[x*SAVE_TO_SCENE,z*SAVE_TO_SCENE]));
let mw=0,mh=0;
{
  let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
  for(const loop of metres)for(const [x,z] of loop){minX=Math.min(minX,x);maxX=Math.max(maxX,x);minZ=Math.min(minZ,z);maxZ=Math.max(maxZ,z);}
  mw=maxX-minX;mh=maxZ-minZ;
}
assert.equal(mw,100,'a 100 m plot keeps its size in metres');
assert.equal(mh,80);
// An asymmetric outline must survive the ground mesh's actual world transform.
// A rectangle alone cannot expose the reflected Z coordinate.
const asymmetric=[[10,20],[90,20],[90,35],[40,35],[40,80],[10,80]];
const asymmetricGeometry=buildIslandFromLoops([asymmetric]);
const positions=asymmetricGeometry.attributes.position;
const reconstructed=new Set();
for(let i=0;i<positions.count;i++){
  if(positions.getZ(i)!==0)continue;
  reconstructed.add(`${Math.round(positions.getX(i)*80+50)},${Math.round(-positions.getY(i)*60+50)}`);
}
for(const [x,z] of asymmetric)assert.ok(reconstructed.has(`${x},${z}`),`world footprint includes ${x},${z}`);
const metric=buildIslandFromLoops(metres);
const depth=metric.userData.depthMetres;
assert.ok(depth>=12&&depth<=90,`depth stays in metres (${depth})`);
// The island never sinks deeper than its own footprint: a plot this size must be
// walkable, and a deep spike would make the whole model unwieldy.
assert.ok(depth<mw,'the cliff is shallower than the plot');
console.log('island geometry ok');
