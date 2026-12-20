import * as T from 'three';

// A mask texel stores the distance to the selected surface. All foreground
// layers share the same screen-door pattern so overlapping branches open together.
const mode = {value:0}, mask = {value:null}, bufferSize = {value:new T.Vector2()};
const screenBounds = {value:new T.Vector4()};
export function applyViewCutaway(material) {
  const compile = material.onBeforeCompile, key = material.customProgramCacheKey();
  const foliage = Boolean(material.userData.foliage);
  material.onBeforeCompile = function(shader, renderer) {
    compile.call(this, shader, renderer);
    Object.assign(shader.uniforms,{cutawayMode:mode,cutawayMask:mask,cutawayBuffer:bufferSize,cutawayBounds:screenBounds});
    shader.fragmentShader = `uniform int cutawayMode;
uniform sampler2D cutawayMask;
uniform vec2 cutawayBuffer;
uniform vec4 cutawayBounds;
` + shader.fragmentShader.replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>
      float cutaway = 0.0;
      if (cutawayMode == 1 && all(greaterThanEqual(gl_FragCoord.xy,cutawayBounds.xy))
                           && all(lessThanEqual(gl_FragCoord.xy,cutawayBounds.zw))) {
        vec2 code = texture2D(cutawayMask, gl_FragCoord.xy / cutawayBuffer).rg;
        float targetZ = exp2(dot(code, vec2(65280.,255.)) * (16.0/65535.0)) - 1.0;
        if (targetZ > vViewPosition.z + max(0.04, 0.009 * vViewPosition.z)) cutaway = .875;
      }
      ${foliage ? 'if (cutawayMode == 2) cutaway = 1.0 - smoothstep(.18, .75, length(vViewPosition));' : ''}
      if (cutaway > 0.0) {
        float noise = fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(.06711056,.00583715))));
        if (noise < cutaway) discard;
      }`);
  };
  material.customProgramCacheKey = () => key+'|view-cutaway-'+Number(foliage);
}

function maskMaterial(source) {
  const mat = new T.MeshDepthMaterial({side:source.side, map:source.alphaTest ? source.map : null,
    alphaMap:source.alphaMap, alphaTest:source.alphaTest});
  mat.visible = source.visible;
  mat.onBeforeCompile = shader => {
    shader.vertexShader = 'varying float targetEyeZ;\n'+shader.vertexShader.replace('#include <project_vertex>',
      '#include <project_vertex>\ntargetEyeZ = -mvPosition.z;');
    shader.fragmentShader = 'varying float targetEyeZ;\n'+shader.fragmentShader.replace('#include <logdepthbuf_fragment>',
      `#include <logdepthbuf_fragment>
       float code = round(clamp(log2(1.0 + targetEyeZ)/16.,0.,1.)*65535.);
       gl_FragColor = vec4(floor(code/256.), mod(code,256.), 0., 255.) / 255.;
       return;`);
  };
  return mat;
}

// Project the selection bounds once per view. Crossing the near plane can
// project a corner behind the eye, so use the full screen in that case.
function projectBounds(box,camera,size,rect,corner) {
  rect.set(size.x,size.y,0,0);
  for (const x of [box.min.x,box.max.x]) for (const y of [box.min.y,box.max.y]) for (const z of [box.min.z,box.max.z]) {
    corner.set(x,y,z).applyMatrix4(camera.matrixWorldInverse);
    if (corner.z >= -camera.near) { rect.set(0,0,size.x,size.y); return; }
    corner.applyMatrix4(camera.projectionMatrix);
    const px=(corner.x*.5+.5)*size.x, py=(corner.y*.5+.5)*size.y;
    rect.x=Math.min(rect.x,px-3); rect.y=Math.min(rect.y,py-3);
    rect.z=Math.max(rect.z,px+3); rect.w=Math.max(rect.w,py+3);
  }
}

export function createViewCutaway(renderer) {
  const scene = new T.Scene(), previousColor = new T.Color(), cameraMatrix = new T.Matrix4(), projection = new T.Matrix4();
  const revealed = new Set(), poses = new Map(), terrain = new T.Group();
  const terrainDepth = new T.MeshDepthMaterial({colorWrite:false,side:T.DoubleSide});
  const skip = new T.MeshDepthMaterial({visible:false});
  scene.add(terrain);
  const corner = new T.Vector3(), previousSize = new T.Vector2();
  let current = null, target = null, pairs = [], materials = new Map();
  function reset() {
    revealed.clear();
    poses.clear();
    for (const {proxy} of pairs) {
      scene.remove(proxy);
      if (proxy.isInstancedMesh) proxy.dispose();
    }
    for (const material of materials.values()) material.dispose();
    materials.clear();
    pairs = [];
    current = null;
  }
  function getMaterial(source) {
    if (!materials.has(source)) materials.set(source,maskMaterial(source));
    return materials.get(source);
  }
  return {
    revealed,
    setTerrain(root) {
      reset();
      terrain.clear();
      root.traverse(mesh=>{
        if (!mesh.isMesh || mesh.isInstancedMesh) return;
        const names = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        const depth = names.map(m=>/^MI_NH_Ground_/.test(m?.name) ? terrainDepth : skip);
        if (!depth.includes(terrainDepth)) return;
        // Draw permanent ground depth first so buried parts of a selection
        // cannot punch a hole through branches above the lawn.
        const proxy = new T.Mesh(mesh.geometry,Array.isArray(mesh.material) ? depth : depth[0]);
        proxy.matrixAutoUpdate=false;
        proxy.matrix.copy(mesh.matrixWorld);
        proxy.renderOrder=-1;
        terrain.add(proxy);
      });
    },
    update(camera,entry,walking,batchEntries) {
      mode.value = walking ? 2 : 0;
      if (walking || !entry?.owner.visible) {
        if (current) reset();
        return;
      }
      let dirty = entry !== current;
      if (dirty) {
        reset();
        current = entry;
        for (const {batch} of batchEntries??[]) revealed.add(batch.render);
        for (const mesh of entry.meshes) {
          revealed.add(mesh);
          for (const bone of mesh.skeleton?.bones??[]) if (bone && !poses.has(bone)) poses.set(bone,new T.Matrix4());
          const proxy = mesh.isSkinnedMesh || mesh.isInstancedMesh ? mesh.clone(false) : new T.Mesh(mesh.geometry);
          proxy.morphTargetInfluences = mesh.morphTargetInfluences;
          proxy.matrixAutoUpdate = false;
          proxy.material = Array.isArray(mesh.material) ? mesh.material.map(getMaterial) : getMaterial(mesh.material);
          scene.add(proxy);
          pairs.push({mesh,proxy,morph:mesh.morphTargetInfluences?.slice()});
        }
      }
      if (!pairs.length) return;
      renderer.getDrawingBufferSize(bufferSize.value);
      const size = bufferSize.value, scale = Math.min(1,960 / Math.max(size.x,size.y));
      const w = Math.max(1,Math.round(size.x*scale)), h = Math.max(1,Math.round(size.y*scale));
      if (!target) target = new T.WebGLRenderTarget(w,h,{minFilter:T.NearestFilter,magFilter:T.NearestFilter});
      if (target.width !== w || target.height !== h) { target.setSize(w,h); dirty = true; }
      for (const [bone,world] of poses) {
        if (!world.equals(bone.matrixWorld)) { world.copy(bone.matrixWorld); dirty=true; }
      }
      for (const {mesh,proxy,morph} of pairs) {
        if (morph) for (let i=0;i<morph.length;i++) {
          if (morph[i]!==mesh.morphTargetInfluences[i]) { morph[i]=mesh.morphTargetInfluences[i]; dirty=true; }
        }
        let shown = mesh.visible || entry.batched.has(mesh);
        for (let node = mesh.parent; shown && node; node = node.parent) shown = node.visible;
        if (proxy.visible !== shown || !proxy.matrix.equals(mesh.matrixWorld)) dirty = true;
        proxy.visible = shown;
        proxy.matrix.copy(mesh.matrixWorld);
        proxy.matrixWorldNeedsUpdate = true;
      }
      camera.updateWorldMatrix(true,false);
      if (dirty || !previousSize.equals(size) || !cameraMatrix.equals(camera.matrixWorld) || !projection.equals(camera.projectionMatrix)) {
        projectBounds(entry.bounds,camera,size,screenBounds.value,corner);
        previousSize.copy(size);
        const oldTarget = renderer.getRenderTarget(), alpha = renderer.getClearAlpha(), shadow = renderer.shadowMap.enabled;
        renderer.getClearColor(previousColor);
        try {
          renderer.shadowMap.enabled = false;
          renderer.setRenderTarget(target);
          renderer.setClearColor(0,0);
          renderer.clear();
          renderer.render(scene,camera);
        } finally {
          renderer.setRenderTarget(oldTarget);
          renderer.setClearColor(previousColor,alpha);
          renderer.shadowMap.enabled = shadow;
        }
        cameraMatrix.copy(camera.matrixWorld);
        projection.copy(camera.projectionMatrix);
      }
      mask.value = target.texture;
      mode.value = 1;
    },
    end() { mode.value = 0; },
    dispose() { reset(); terrain.clear(); terrainDepth.dispose(); skip.dispose(); target?.dispose(); target = null; mask.value = null; mode.value = 0; }
  };
}
