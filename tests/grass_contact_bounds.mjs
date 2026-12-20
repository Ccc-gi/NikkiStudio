import assert from 'node:assert/strict';
import * as T from 'three';
import {contactFootprint} from '../frontend/grass_occupancy.js';
const floor=new T.Box3(new T.Vector3(-10,0,-10),new T.Vector3(10,0,10));
let samples=0;
const height=(x,z)=>{samples++;return Math.abs(x)<=10&&Math.abs(z)<=10?{y:0}:null;};
function finish(generator){for(;;){const step=generator.next();if(step.done)return [...step.value].sort();}}
function make(x,y,z,scale=1){const owner=new T.Group(),mesh=new T.Mesh(new T.BoxGeometry(2,2,2));owner.position.set(x,y,z);owner.scale.set(scale,1,scale);owner.rotation.y=.4;owner.add(mesh);return owner;}
for(const owner of [make(0,.5,0),make(0,5,0),make(30,0,0),make(0,-5,0),make(9,.2,9,-2)]){
  const exact=finish(contactFootprint(owner,height));samples=0;
  const accelerated=finish(contactFootprint(owner,height,floor));
  assert.deepEqual(accelerated,exact);
  if(owner.position.y===5||owner.position.y===-5||owner.position.x===30)assert.equal(samples,0,'non-contact geometry skips all floor sampling');
}
console.log('PASS: contact bounds preserve exact footprints at edges/negative scale and skip elevated, buried and outlying meshes');
