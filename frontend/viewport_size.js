import {setLodViewport} from './native_lod.js';
import {Vector2} from 'three';

// Run inside the render loop, after layout changes and before drawing. A
// ResizeObserver runs after animation-frame callbacks: resizing there clears
// the completed WebGL frame just before the browser presents it.
export function createViewportSize(renderer,camera,panel){
  const buffer=new Vector2();let initialized=false;
  return {
    sync({holdBuffer=false}={}){
      const width=panel.clientWidth,height=panel.clientHeight;
      if(width<=0||height<=0)return false;
      setLodViewport(camera,width,height);
      const aspect=width/height;
      if(camera.aspect!==aspect){camera.aspect=aspect;camera.updateProjectionMatrix();}
      // CSS fills the changing viewport; projection still follows its actual
      // aspect. Keep GPU targets stable for the short UI slide, then resize
      // once and redraw immediately at the settled resolution.
      renderer.getSize(buffer);
      if((!holdBuffer||!initialized)&&(buffer.x!==width||buffer.y!==height)){
        renderer.setSize(width,height,false);initialized=true;return true;
      }
      initialized=true;return false;
    }
  };
}
