// Tree impostors: a picture of each near tree shape, baked at startup, drawn as a
// camera-facing quad for every tree beyond the near range. Resort-agnostic.
//
// TREE_GLSL: colour, normal and snow rules shared by the near trees (trees.js) and these
//   pictures, so the switch from one to the other doesn't change the tree.
// bakeImpostors(renderer, shapes, { snowAmount }) -> { color, normal, rows, rebake(snowAmount) }
//   rebake: paint the pictures again with another snow load (same atlases, so materials follow)
//   shapes: [{ parts: [{ geometry, kind: 'bark' | 'needles' }], tint: [r,g,b], textures }]
//     (unit tree: trunk base at the origin, height 1, crown about 1 across; textures from
//     tree-models.js)
//   Renders each shape from the side, from VIEWS directions around it (view k: seen from
//   angle k * 360°/VIEWS in the tree's own frame, 0 = from +z), with an orthographic camera
//   into two atlases, one row per shape, one column per view: colour (albedo with snow,
//   gamma-encoded so dark needles keep their precision in 8 bits) and normal (the view's
//   normals, x right / y up / z towards the viewer). Frame per cell: x in [-IMP_X, IMP_X],
//   y in [IMP_Y0, IMP_Y1]. At runtime each picture blends the two views nearest to the
//   direction it is seen from, turned by the tree's own rotation, so it changes as you go
//   round it and matches the 3D tree it stands in for.
// impostorMaterial({ atlas, look, shared, hide, nearRect }) / impostorDepthMaterial({ atlas, shared, hide, sunDir, shadowR })
//   hide: 'lod'    -> hidden where the near trees stand (same dithered ring as trees.js)
//         'camera' -> hidden within uHideR of the camera (far cards, where on-the-fly trees take over)
// impostorBatch(data, material, depthMaterial, { cap }) -> Mesh
//   data: Float32Array, 8 floats per tree: x, y, z, height, width, shape + rotation, tint, rand
//   (shape + rotation: the atlas row plus the tree's rotation about y as a fraction of a turn,
//   see impShape()).
import * as THREE from 'three';

const IMP_X = 0.6, IMP_Y0 = -0.02, IMP_Y1 = 1.04;
const CELL = 256;
const VIEWS = 8;

/** the 6th float of an impostor row: atlas row (shape) and rotation about y (rad) in one number */
export function impShape(shape, rot) {
  const turn = rot / (2 * Math.PI);
  return shape + (turn - Math.floor(turn)) * 0.999;
}

export const TREE_GLSL = /* glsl */`
// p: position in the unit tree (trunk base at the origin, height 1, crown ~1 across)
// needles: tinted to the species; the crown shades itself low down and towards the trunk
vec3 treeNeedles(vec3 tex, vec3 tint, vec3 p) {
  return tex * tint * mix(0.55, 1.1, smoothstep(0.05, 0.9, p.y)) * mix(0.45, 1.0, smoothstep(0.03, 0.3, length(p.xz)));
}
// bark: grey (silver fir), whatever colour the texture has
vec3 treeBark(vec3 tex) { float l = dot(tex, vec3(0.3, 0.59, 0.11)); return mix(vec3(l), tex, 0.25) * 0.9; }
// the crown's rounded shape, blended into the lighting so needle cards don't flicker
vec3 treeRadial(vec3 p) { return normalize(vec3(p.x, (p.y - 0.45) * 0.6 + 0.12, p.z)); }
// snow lies where the branches are open to the sky above (open: aOpen), more on surfaces
// facing up (up: the surface normal's world y, facing the viewer), in clumps (aClump); the
// load (amount: conditions.js treeSnow, 0.55 a good winter day) fills it in from the most open
const vec3 TREE_SNOW = vec3(0.80, 0.82, 0.86);
float treeSnow(float open, float up, float clump, float amount, float y) {
  float lie = open * (0.45 + 0.55 * clamp(up, 0.0, 1.0)) + 0.35 * (clump - 0.5);
  return smoothstep(0.82, 0.98, lie + 0.62 * amount)
    * smoothstep(-0.35, 0.0, up)
    * (1.0 - 0.6 * smoothstep(0.88, 0.97, y)); // the leader shoot is too thin to hold much
}
`;

export function bakeImpostors(renderer, shapes, { snowAmount = 0.55 } = {}) {
  const rows = shapes.length, W = CELL * VIEWS, H = CELL * rows;
  const mk = () => {
    const rt = new THREE.WebGLRenderTarget(W, H, { samples: 4, depthBuffer: true });
    rt.texture.colorSpace = THREE.NoColorSpace;
    rt.texture.generateMipmaps = true;
    rt.texture.minFilter = THREE.LinearMipmapLinearFilter;
    rt.texture.magFilter = THREE.LinearFilter;
    rt.texture.anisotropy = 4;
    return rt;
  };
  const rtColor = mk(), rtNormal = mk();
  const cam = new THREE.OrthographicCamera(-IMP_X, IMP_X, IMP_Y1, IMP_Y0, 0.1, 10);
  cam.position.set(0, 0, 5);
  cam.updateMatrixWorld();

  const vert = /* glsl */`
    ${TREE_GLSL}
    attribute float aClump; attribute float aOpen;
    varying vec3 vN; varying vec3 vR; varying vec2 vUv; varying vec3 vP; varying float vClump; varying float vOpen;
    void main() {
      vN = normalize(normalMatrix * normal); vR = normalize(normalMatrix * treeRadial(position)); vUv = uv; vP = position; vClump = aClump; vOpen = aOpen;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }`;
  const frag = (pass) => /* glsl */`
    ${TREE_GLSL}
    uniform vec3 uTint; uniform sampler2D tMap; uniform float uKind; uniform float uSnowAmount;
    varying vec3 vN; varying vec3 vR; varying vec2 vUv; varying vec3 vP; varying float vClump; varying float vOpen;
    void main() {
      vec4 t = texture2D(tMap, vUv);
      if (uKind > 0.5 && t.a < 0.5) discard;
      vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0); // view space = world axes (side view)
      vec3 c = uKind > 0.5 ? treeNeedles(t.rgb, uTint, vP) : treeBark(t.rgb);
      c = mix(c, TREE_SNOW, treeSnow(vOpen, n.y, vClump, uSnowAmount, vP.y));
      ${pass === 'color'
        ? 'gl_FragColor = vec4(pow(c, vec3(1.0 / 2.2)), 1.0);'
        : `vec3 nb = uKind > 0.5 ? normalize(mix(normalize(vR), n, 0.4)) : n;
           gl_FragColor = vec4(nb * 0.5 + 0.5, 1.0);`}
    }`;
  const mats = {};
  const matFor = (pass, kind, shape) => {
    const key = pass + kind + shapes.indexOf(shape);
    const needles = kind === 'needles';
    if (!mats[key]) mats[key] = new THREE.ShaderMaterial({
      vertexShader: vert, fragmentShader: frag(pass),
      uniforms: {
        uTint: { value: new THREE.Color().setRGB(...shape.tint) },
        tMap: { value: needles ? shape.textures.needles : shape.textures.bark },
        uKind: { value: needles ? 1 : 0 }, uSnowAmount: { value: bakeAmount },
      },
      side: THREE.DoubleSide,
    });
    return mats[key];
  };

  function bake(amount) {
    for (const m of Object.values(mats)) m.uniforms.uSnowAmount.value = amount;
    const prevTarget = renderer.getRenderTarget(), prevClear = new THREE.Color(), prevAlpha = renderer.getClearAlpha();
    renderer.getClearColor(prevClear);
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    renderer.setClearColor(0x000000, 0);
    for (const [pass, rt] of [['color', rtColor], ['normal', rtNormal]]) {
      renderer.setRenderTarget(rt);
      renderer.clear(true, true, true);
      shapes.forEach((shape, c) => {
        const scene = new THREE.Scene(), tree = new THREE.Group();
        for (const part of shape.parts) tree.add(new THREE.Mesh(part.geometry, matFor(pass, part.kind, shape)));
        scene.add(tree);
        for (let k = 0; k < VIEWS; k++) {
          tree.rotation.y = -k * 2 * Math.PI / VIEWS; // the camera stays on +z
          tree.updateMatrixWorld(true);
          rt.viewport.set(k * CELL, c * CELL, CELL, CELL);
          rt.scissor.set(k * CELL, c * CELL, CELL, CELL);
          rt.scissorTest = true;
          renderer.setRenderTarget(rt);
          renderer.render(scene, cam);
        }
      });
      rt.scissorTest = false;
      rt.viewport.set(0, 0, W, H);
    }
    renderer.setRenderTarget(prevTarget);
    renderer.setClearColor(prevClear, prevAlpha);
    renderer.autoClear = prevAutoClear;
  }
  let bakeAmount = snowAmount;
  bake(snowAmount);
  return {
    color: rtColor.texture, normal: rtNormal.texture, rows, targets: [rtColor, rtNormal],
    rebake(amount) { bakeAmount = amount; bake(amount); },
  };
}

// ---------- runtime ----------
const VERT_PARS = (rows) => /* glsl */`
attribute vec4 aImp;   // x, y, z of the trunk base, height
attribute vec4 aImp2;  // width, shape + rotation (impShape), tint, random
uniform vec3 uLodCenter; uniform float uLodR, uLodBand, uHideR;
varying vec2 vImpUv0, vImpUv1; varying float vImpF;
#define IMP_ROWS ${rows.toFixed(1)}
#define IMP_VIEWS ${VIEWS.toFixed(1)}
bool impHidden(vec3 camPos) {
#ifdef HIDE_LOD
  return distance(aImp.xz, uLodCenter.xz) < uLodR + (aImp2.w - 0.5) * uLodBand;
#else
  return distance(aImp.xz, camPos.xz) < uHideR + (aImp2.w - 0.5) * 40.0;
#endif
}
vec3 impPlace(vec3 toEye, out vec3 right) {
  vec3 f = toEye; f.y = 0.0;
  f = length(f) > 1e-3 ? normalize(f) : vec3(0.0, 0.0, 1.0);
  right = vec3(f.z, 0.0, -f.x);
  // which views: the direction it is seen from, in the tree's own frame
  float shape = floor(aImp2.y), turn = fract(aImp2.y) / 0.999;
  float a = fract(atan(f.x, f.z) / 6.2831853 - turn) * IMP_VIEWS;
  float k0 = floor(a), k1 = mod(k0 + 1.0, IMP_VIEWS);
  vImpF = a - k0;
  vImpUv0 = vec2((k0 + position.x + 0.5) / IMP_VIEWS, (shape + position.y) / IMP_ROWS);
  vImpUv1 = vec2((k1 + position.x + 0.5) / IMP_VIEWS, (shape + position.y) / IMP_ROWS);
  return aImp.xyz + right * (position.x * ${(2 * IMP_X).toFixed(3)} * aImp2.x)
       + vec3(0.0, (position.y * ${(IMP_Y1 - IMP_Y0).toFixed(3)} + ${IMP_Y0.toFixed(3)}) * aImp.w, 0.0);
}`;

export function impostorMaterial({ atlas, look, shared, hide, nearRect, hideR = 0 }) {
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.9, metalness: 0, envMapIntensity: 0.5,
    side: THREE.DoubleSide, alphaToCoverage: true,
  });
  const tu = look.terrainUniforms;
  const own = {
    tImpColor: { value: atlas.color }, tImpNormal: { value: atlas.normal }, uHideR: { value: hideR },
    uNearRect: { value: new THREE.Vector4(nearRect.xmin, nearRect.zmin, nearRect.xmax, nearRect.zmax) },
  };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, own, {
      tTerrainShadowNear: tu.tTerrainShadowNear, tTerrainShadowFar: tu.tTerrainShadowFar,
      uFarBounds: tu.uFarBounds, uTerrainShadowOn: tu.uTerrainShadowOn,
    });
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
${VERT_PARS(atlas.rows)}
uniform sampler2D tTerrainShadowNear, tTerrainShadowFar; uniform vec4 uNearRect, uFarBounds; uniform float uTerrainShadowOn;
varying float vTint; varying vec3 vRight; varying vec3 vToCam; varying float vSunVis;`)
      .replace('#include <beginnormal_vertex>', `
vec3 impRight;
vec3 impPos = impPlace(cameraPosition - aImp.xyz, impRight);
vec3 objectNormal = normalize(vec3(-impRight.z, 0.0, impRight.x));`)
      .replace('#include <begin_vertex>', `
vec3 transformed = impHidden(cameraPosition) ? aImp.xyz : impPos;
vTint = aImp2.z; vRight = impRight; vToCam = objectNormal;
{
  // beyond the sun's shadow map (±700 m), ridges still shade the trees: terrain sun visibility
  float tv = 1.0;
  if (uTerrainShadowOn > 0.5) {
    vec2 uvN = (aImp.xz - uNearRect.xy) / (uNearRect.zw - uNearRect.xy);
    tv = (all(greaterThan(uvN, vec2(0.0))) && all(lessThan(uvN, vec2(1.0))))
      ? textureLod(tTerrainShadowNear, uvN, 0.0).r
      : textureLod(tTerrainShadowFar, (aImp.xz - uFarBounds.xy) / (uFarBounds.zw - uFarBounds.xy), 0.0).r;
  }
  vSunVis = mix(1.0, tv, smoothstep(450.0, 650.0, distance(aImp.xz, cameraPosition.xz)));
}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
uniform sampler2D tImpColor, tImpNormal;
#define IMP_CUT 0.62
varying vec2 vImpUv0, vImpUv1; varying float vImpF; varying float vTint; varying vec3 vRight; varying vec3 vToCam; varying float vSunVis;
float gImpSnow = 0.0;`)
      .replace('#include <alphatest_fragment>', `
vec4 impC = mix(texture(tImpColor, vImpUv0), texture(tImpColor, vImpUv1), vImpF); // the two nearest views
// cut a little inside the half-covered edge: shrunk (mipmapped) needle pictures fill in, and
// would read denser than the 3D trees they stand in for. Sharpened for alpha-to-coverage.
float impCov = (impC.a - IMP_CUT) / max(fwidth(impC.a), 1e-4) + 0.5;
if (impCov <= 0.0) discard;
diffuseColor.a = clamp(impCov, 0.0, 1.0);
vec3 impAlb = pow(impC.rgb / max(impC.a, 1e-3), vec3(2.2)); // mips average with the empty background
gImpSnow = smoothstep(0.12, 0.45, dot(impAlb, vec3(0.333)));
diffuseColor.rgb = impAlb * (1.0 + 0.2 * vTint * (1.0 - gImpSnow));`)
      .replace('#include <normal_fragment_maps>', `{
  vec4 nt = mix(texture(tImpNormal, vImpUv0), texture(tImpNormal, vImpUv1), vImpF);
  vec3 nb = nt.xyz / max(nt.a, 1e-3) * 2.0 - 1.0;
  // tipped up a little: a picture only keeps the crown's near side; in 3D the lit needles of
  // the far side show through the gaps, so against the light the picture would read too dark
  vec3 wn = normalize(nb.x * vRight + (nb.y + 0.25) * vec3(0.0, 1.0, 0.0) + nb.z * 0.8 * vToCam);
  normal = normalize((viewMatrix * vec4(wn, 0.0)).xyz);
}`)
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
{ float sheen = mix(0.25, 1.0, gImpSnow); material.specularColor *= sheen; material.specularF90 *= sheen; }`)
      .replace('#include <lights_fragment_begin>', THREE.ShaderChunk.lights_fragment_begin.replace(
        'getDirectionalLightInfo( directionalLight, directLight );',
        'getDirectionalLightInfo( directionalLight, directLight );\n\t\tdirectLight.color *= vSunVis;'));
  };
  mat.defines = hide === 'lod' ? { HIDE_LOD: '' } : {};
  mat.customProgramCacheKey = () => `baqueira-impostor-v2-${hide}`;
  look?.applyAtmosphere?.(mat);
  return mat;
}

export function impostorDepthMaterial({ atlas, shared, hide, sunDir, shadowR, hideR = 0 }) {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  const own = { tImpColor: { value: atlas.color }, uSunDir: { value: sunDir }, uShadowR: { value: shadowR }, uHideR: { value: hideR } };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
${VERT_PARS(atlas.rows)}
uniform vec3 uSunDir; uniform float uShadowR;`)
      .replace('#include <begin_vertex>', `
// in the shadow pass the picture turns to face the sun, so the shadow has the tree's outline
vec3 impRight;
vec3 transformed = impPlace(uSunDir, impRight);
if (impHidden(uLodCenter) || distance(aImp.xz, uLodCenter.xz) > uShadowR) transformed = aImp.xyz;`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tImpColor;\nvarying vec2 vImpUv0, vImpUv1; varying float vImpF;')
      .replace('#include <alphatest_fragment>', 'if (texture(tImpColor, vImpF < 0.5 ? vImpUv0 : vImpUv1).a < 0.5) discard;');
  };
  mat.defines = hide === 'lod' ? { HIDE_LOD: '' } : {};
  mat.customProgramCacheKey = () => `baqueira-impostor-depth-v2-${hide}`;
  return mat;
}

const QUAD = (() => {
  const g = new THREE.PlaneGeometry(1, 1);
  g.translate(0, 0.5, 0); // base on the ground: x in -0.5..0.5, y in 0..1
  return g;
})();

export function impostorBatch(data, material, depthMaterial, { cap = 0 } = {}) {
  const n = data.length / 8, size = Math.max(n, cap);
  const g = new THREE.InstancedBufferGeometry();
  g.index = QUAD.index;
  g.setAttribute('position', QUAD.getAttribute('position'));
  g.setAttribute('normal', QUAD.getAttribute('normal'));
  g.setAttribute('uv', QUAD.getAttribute('uv'));
  const arr = new Float32Array(size * 8);
  arr.set(data);
  const buf = new THREE.InstancedInterleavedBuffer(arr, 8);
  if (cap) buf.setUsage(THREE.DynamicDrawUsage);
  g.setAttribute('aImp', new THREE.InterleavedBufferAttribute(buf, 4, 0));
  g.setAttribute('aImp2', new THREE.InterleavedBufferAttribute(buf, 4, 4));
  g.instanceCount = n;
  const mesh = new THREE.Mesh(g, material);
  if (depthMaterial) { mesh.customDepthMaterial = depthMaterial; mesh.castShadow = true; }
  mesh.receiveShadow = true;
  mesh.matrixAutoUpdate = false;
  mesh.renderOrder = 1; // after the terrain: trees behind ridges fail the depth test early
  if (cap) {
    mesh.frustumCulled = false;
    mesh.userData.setData = (d) => { arr.set(d); g.instanceCount = d.length / 8; buf.needsUpdate = true; };
  } else {
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let k = 0; k < n; k++) {
      x0 = Math.min(x0, data[8 * k]); x1 = Math.max(x1, data[8 * k]);
      y0 = Math.min(y0, data[8 * k + 1]); y1 = Math.max(y1, data[8 * k + 1] + data[8 * k + 3]);
      z0 = Math.min(z0, data[8 * k + 2]); z1 = Math.max(z1, data[8 * k + 2]);
    }
    g.boundingBox = new THREE.Box3(new THREE.Vector3(x0 - 15, y0, z0 - 15), new THREE.Vector3(x1 + 15, y1 + 5, z1 + 15));
    g.boundingSphere = g.boundingBox.getBoundingSphere(new THREE.Sphere());
  }
  return mesh;
}
