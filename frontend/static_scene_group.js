import * as T from 'three';

// matrixWorldAutoUpdate=false only skips a node's own multiplication in Three;
// updateMatrixWorld still visits and recomposes all of its descendants. Static
// editor branches can skip that automatic walk altogether. Edits explicitly use
// updateWorldMatrix(true, true), including newly attached children.
export class StaticSceneGroup extends T.Group {
  constructor(){super();this.worldMatricesFrozen=false;}
  freezeWorldMatrices(){this.updateWorldMatrix(true,true);this.worldMatricesFrozen=true;return this;}
  updateMatrixWorld(force){if(!this.worldMatricesFrozen)super.updateMatrixWorld(force);}
}
