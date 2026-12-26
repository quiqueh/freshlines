// Trees: 3D conifers where the resort's forest is (placement: forest.js). Resort-agnostic.
//
// createTrees({ resort, terrain, look, noise, renderer }) -> Promise<{ object3d, update(camera), count, stats, setVisible(on), setSnow(amount) }>
//
// The trees are real models (tree-models.js: the slimmed fir pack, 3 shapes per species,
// each in 3 levels of detail), all instanced:
//   near: within ~LOD_R of the camera, the model at a level picked by distance (LOD_D), the
//         instance lists rebuilt on the CPU every LOD_REBUILD metres of camera travel;
//   far:  an impostor (impostors.js): a picture of that tree's own shape, baked at startup,
//         on a camera-facing quad (it turns to the sun in the shadow pass).
// The near/far switch happens in the vertex shader at LOD_R ± LOD_BAND/2 per tree (random per
// tree, so the boundary is a dithered ring, not a line), using the camera position from the
// last update() (uLodCenter) so the shadow pass picks the same level as the main view.
// Hidden instances collapse to a point (zero-area triangles, no fragments).
//
// Beyond the area with forest data, a ring CARD_RING metres wide gets "cards": impostors at
// half density, on the same forest cover the terrain shader paints there (forest.js mirrors
// it). Near the camera they hide, and trees placed on the fly (near shapes + impostors) stand
// in. Beyond the shadow map's reach, impostors use the terrain's sun visibility (ridges).
//
// Each model is rescaled to a unit tree (height 1, crown 1 across, trunk base at the origin);
// each instance scales it to (width, height, width), rotates and leans it. Colour, snow and
// the crown's soft shading are TREE_GLSL (impostors.js), shared with the pictures.
import * as THREE from 'three';
import { createForestField, placeTrees } from './forest.js';
import { bakeImpostors, impostorMaterial, impostorDepthMaterial, impostorBatch, impShape, TREE_GLSL } from './impostors.js';
import { loadTreeModels } from './tree-models.js';
import { pieces, breathe } from './progress.js';

const LOD_R = 60;           // m, near/far switch distance...
const LOD_BAND = 16;        // ...dithered over this band
const LOD_D = [18, 36];     // m, nearer than these: model detail level 0, then 1; beyond: 2
const VARIANTS = 3;         // tree shapes per species
const LOD_REBUILD = 15;     // m of camera travel before the near list is rebuilt
const NEAR_PICK = LOD_R + LOD_BAND / 2 + LOD_REBUILD + 5;
const CELL = 50;            // m, spatial grid for picking near trees
const FAR_TILE = 600;       // m, far trees are batched per tile of this size (culling unit)
const CARD_RING = 2500;     // m, cards this far beyond the forest-data area
const CARD_SPACING = 7.8;   // m, grid for cards: about half the density of real trees...
const CARD_SCALE = 1.3;     // ...each a bit bigger, so the canopy covers the same share of ground
const CARD_TILE = 1500;     // m, cards are batched per tile of this size (culling unit)
// Outside the forest-data area, 3D trees are placed on the fly around the camera (same cover
// function, same density as inside), and the cards fade out where they take over:
const LOCAL_TILE = 150;     // m, placement/cache unit
const MID_R = 480;          // m, local trees within this are drawn (3D near, impostors beyond)
const MID_REBUILD = 60;     // m of camera travel before the local impostor list is rebuilt
const CARD_NEAR = 400;      // m, cards closer than this to the camera are hidden (dithered ±20 m)

// species (forest.js): 0 = fir (low), 1 = mountain pine (high, near the treeline). Both use
// the fir pack: tall firs low down, the smaller, squatter ones up high. models: indices into
// the pack (Large tree_1..3, Medium tree_1..3); tint multiplies the needle texture.
const SPECIES = [
  { name: 'fir', models: [0, 1, 2], tint: [0.36, 0.46, 0.45] },  // silver fir: dark blue-green
  { name: 'pine', models: [5, 3, 4], tint: [0.40, 0.46, 0.38] }, // a little more olive
];

function rand(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

// model in metres -> unit tree
function unitGeometry(g, model) {
  return g.clone().scale(1 / model.width, 1 / model.height, 1 / model.width);
}

// Where snow can lie, worked out once per shape (bark and needles of one level together):
//   aOpen  0..1: how open a point is to the sky straight above (1: nothing of the tree over it
//          within OPEN_H; 0: under several layers of branches). A voxel grid of the shape's
//          triangles (corners, edge midpoints, centre), then per vertex the filled voxels above.
//   aClump 0..1: smooth noise over the unit tree (two scales): snow lies in clumps.
const OPEN_N = 40, OPEN_NY = 60, OPEN_H = 10; // grid cells across, up; voxels looked through above
function addSnowAttributes(parts) {
  const filled = new Uint8Array(OPEN_N * OPEN_NY * OPEN_N);
  const cell = (x, y, z) => {
    const i = Math.floor((x + 0.6) / 1.2 * OPEN_N), j = Math.floor(y * OPEN_NY), k = Math.floor((z + 0.6) / 1.2 * OPEN_N);
    return i < 0 || j < 0 || k < 0 || i >= OPEN_N || j >= OPEN_NY || k >= OPEN_N ? -1 : (j * OPEN_N + k) * OPEN_N + i;
  };
  const mark = (x, y, z) => { const c = cell(x, y, z); if (c >= 0) filled[c] = 1; };
  for (const g of parts) {
    const P = g.attributes.position.array, I = g.index.array;
    for (let t = 0; t < I.length; t += 3) {
      const a = I[t] * 3, b = I[t + 1] * 3, c = I[t + 2] * 3;
      for (const [u, v, w] of [[1, 0, 0], [0, 1, 0], [0, 0, 1], [0.5, 0.5, 0], [0, 0.5, 0.5], [0.5, 0, 0.5], [1 / 3, 1 / 3, 1 / 3]]) {
        mark(P[a] * u + P[b] * v + P[c] * w, P[a + 1] * u + P[b + 1] * v + P[c + 1] * w, P[a + 2] * u + P[b + 2] * v + P[c + 2] * w);
      }
    }
  }
  for (const g of parts) {
    const pos = g.attributes.position, n = pos.count;
    const open = new Float32Array(n), clump = new Float32Array(n);
    for (let v = 0; v < n; v++) {
      const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v);
      let above = 0;
      for (let d = 2; d < 2 + OPEN_H; d++) { const c = cell(x, y + d / OPEN_NY, z); if (c >= 0 && filled[c]) above += 1 - (d - 2) / OPEN_H; }
      open[v] = Math.max(0, 1 - above / 2.5);
      clump[v] = valueNoise3(x * 9, y * 9, z * 9) * 0.6 + valueNoise3(x * 23 + 7, y * 23 + 7, z * 23 + 7) * 0.4;
    }
    g.setAttribute('aOpen', new THREE.BufferAttribute(open, 1));
    g.setAttribute('aClump', new THREE.BufferAttribute(clump, 1));
  }
}
function hash3(i, j, k) {
  let h = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ Math.imul(k, 2147483647);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
function valueNoise3(x, y, z) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z);
  const s = (t) => t * t * (3 - 2 * t), fx = s(x - i), fy = s(y - j), fz = s(z - k);
  const L = (a, b, t) => a + (b - a) * t;
  return L(L(L(hash3(i, j, k), hash3(i + 1, j, k), fx), L(hash3(i, j + 1, k), hash3(i + 1, j + 1, k), fx), fy),
           L(L(hash3(i, j, k + 1), hash3(i + 1, j, k + 1), fx), L(hash3(i, j + 1, k + 1), hash3(i + 1, j + 1, k + 1), fx), fy), fz);
}

// ---------- material ----------
// Needles are many crossing cut-out cards: shaded naively, every hidden layer costs a full
// lighting pass. So they are drawn twice: pass 'pre' only marks where needles are (depth, with
// alpha-to-coverage edges), pass 'main' shades just the pixels whose depth equals that, once.
// Both share the vertex code (invariant gl_Position), so the depths match exactly. The main
// pass has no discard at all: any discard in a shader turns off the GPU's early depth test.
function treeMaterial(kind, sp, shared, look, tex, pass = 'main', normalMap = true) {
  const needles = kind === 'needles', pre = pass === 'pre', main = needles && !pre;
  // envMapIntensity < 1: a crown is mostly self-shadowed inside, so it sees far less of the
  // bright snow and sky than an open surface does (otherwise conifers read grey)
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 0.9, metalness: 0, envMapIntensity: 0.5, side: THREE.DoubleSide,
    map: needles ? tex.needles : tex.bark, normalMap: !normalMap || pre ? null : needles ? tex.needlesNormal : tex.barkNormal,
    alphaTest: pre ? 0.5 : 0, alphaToCoverage: pre,
  });
  if (pre) mat.colorWrite = false;
  if (main) { mat.depthWrite = false; mat.depthFunc = THREE.EqualDepth; }
  const own = { uTint: { value: new THREE.Color().setRGB(...sp.tint) } };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
invariant gl_Position;
${TREE_GLSL}
attribute float aRand; attribute float aTint; attribute float aClump; attribute float aOpen;
uniform vec3 uLodCenter; uniform float uLodR, uLodBand;
varying float vTint; varying vec3 vP; varying float vFade; varying vec3 vRadialV; varying float vClump; varying float vOpen;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vTint = aTint; vP = position; vClump = aClump; vOpen = aOpen;
{
  // dissolve trees the camera is about to enter: from 2.5 m outside the crown to just outside it
  vec3 tp = instanceMatrix[3].xyz;
  float crownR = 0.5 * length(instanceMatrix[0].xyz), treeH = length(instanceMatrix[1].xyz);
  vFade = smoothstep(crownR + 0.3, crownR + 2.5, distance(cameraPosition.xz, tp.xz));
  if (cameraPosition.y > tp.y + treeH + 1.0) vFade = 1.0;
  // beyond the switch ring the impostor stands in
  vec2 ip = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
  if (distance(ip, uLodCenter.xz) > uLodR + (aRand - 0.5) * uLodBand) transformed = vec3(0.0);
}`)
      .replace('#include <defaultnormal_vertex>', `#include <defaultnormal_vertex>
{
  vec3 rn = treeRadial(position);
  mat3 imR = mat3(instanceMatrix);
  rn /= vec3(dot(imR[0], imR[0]), dot(imR[1], imR[1]), dot(imR[2], imR[2]));
  vRadialV = normalize(normalMatrix * (imR * rn));
}`);
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', `#include <common>
${TREE_GLSL}
uniform vec3 uTint; uniform float uSnowAmount;
varying float vTint; varying vec3 vP; varying float vFade; varying vec3 vRadialV; varying float vClump; varying float vOpen;
float gTreeSnow = 0.0;
float bayer4(vec2 p) {
  ivec2 q = ivec2(mod(p, 4.0));
  int i = q.x + q.y * 4;
  const float m[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
  return (m[i] + 0.5) / 16.0;
}`)
      .replace('#include <map_fragment>', `#include <map_fragment>
${main ? '' : 'if (vFade < 0.999 && vFade <= bayer4(gl_FragCoord.xy)) discard; // screen-door fade near the camera'}
${pre ? '#include <alphatest_fragment>\ngl_FragColor = vec4(1.0, 1.0, 1.0, diffuseColor.a); return; // depth only (alpha drives coverage)' : ''}
${needles ? 'diffuseColor.rgb = treeNeedles(diffuseColor.rgb, uTint, vP) * (1.0 + 0.25 * vTint);' : 'diffuseColor.rgb = treeBark(diffuseColor.rgb);'}`)
      .replace('#include <normal_fragment_maps>', `
float treeUp = dot(normal, (viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz); // geometric, facing the viewer
#include <normal_fragment_maps>
${needles ? 'normal = normalize(mix(vRadialV, normal, 0.4));' : ''}
gTreeSnow = treeSnow(vOpen, treeUp, vClump, uSnowAmount, vP.y);
diffuseColor.rgb = mix(diffuseColor.rgb, TREE_SNOW, gTreeSnow);`)
      // needles and bark: little sheen (a plain dielectric F0 of 0.04 turns dark crowns grey);
      // snow on the branches keeps its normal specular
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
{ float sheen = mix(0.25, 1.0, gTreeSnow); material.specularColor *= sheen; material.specularF90 *= sheen; }`);
  };
  mat.userData.uniforms = own; // for lookdev tuning from the console
  mat.customProgramCacheKey = () => `baqueira-tree-model-v2-${kind}-${pass}-${normalMap ? 'n' : 'f'}`;
  if (!pre) look?.applyAtmosphere?.(mat);
  return mat;
}

// SHADOW_R: far trees beyond this distance from the camera are left out of the shadow pass:
// the sun's shadow map only covers ±700 m around a point a little ahead of the camera.
const SHADOW_R = 950;
function depthMaterial(shared, alphaTex = null) {
  const mat = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, side: THREE.DoubleSide });
  const own = { uLodSide: { value: 1 }, uShadowR: { value: SHADOW_R }, tBranch: { value: alphaTex } };
  mat.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, shared, own);
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', `#include <common>
attribute float aRand;
uniform vec3 uLodCenter; uniform float uLodR, uLodBand, uLodSide, uShadowR;
varying vec2 vBUv;`)
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vBUv = uv;
{
  vec2 ip = vec2(instanceMatrix[3][0], instanceMatrix[3][2]);
  float dc = distance(ip, uLodCenter.xz);
  float dl = dc - (uLodR + (aRand - 0.5) * uLodBand);
  if (dl * uLodSide > 0.0 || dc > uShadowR) transformed = vec3(0.0);
}`);
    if (alphaTex) shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nuniform sampler2D tBranch;\nvarying vec2 vBUv;')
      .replace('#include <alphatest_fragment>', 'if (texture(tBranch, vBUv).a < 0.5) discard;');
  };
  mat.customProgramCacheKey = () => `baqueira-tree-depth-v4-${alphaTex ? 'a' : 's'}`;
  return mat;
}

// ---------- cards: the ring beyond the data area ----------
function cardData(field, inner) {
  const outer = { xmin: inner.xmin - CARD_RING, xmax: inner.xmax + CARD_RING, zmin: inner.zmin - CARD_RING, zmax: inner.zmax + CARD_RING };
  const ring = [
    { ...outer, zmax: inner.zmin }, { ...outer, zmin: inner.zmax },
    { xmin: outer.xmin, xmax: inner.xmin, zmin: inner.zmin, zmax: inner.zmax },
    { xmin: inner.xmax, xmax: outer.xmax, zmin: inner.zmin, zmax: inner.zmax },
  ];
  const tiles = new Map();
  let count = 0;
  for (const a of ring) {
    const C = placeTrees(field, a, { spacing: CARD_SPACING, pisteClear: 0 });
    for (let i = 0; i < C.count; i++) {
      const key = Math.floor(C.x[i] / CARD_TILE) + ',' + Math.floor(C.z[i] / CARD_TILE);
      if (!tiles.has(key)) tiles.set(key, []);
      tiles.get(key).push(C.x[i], C.y[i] - 0.3, C.z[i], C.height[i] * CARD_SCALE, C.width[i] * CARD_SCALE,
        impShape(C.species[i] * VARIANTS + (C.variant[i] % VARIANTS), C.rot[i]), C.tint[i], (C.variant[i] + 0.5) / 256);
    }
    count += C.count;
  }
  return { count, outer, tiles };
}

// ---------- trees ----------
export async function createTrees({ resort, terrain, look, noise, renderer, place }) { // place: forest.js TREE_DEFAULTS to change
  const hf = terrain.heightField;
  // the loading screen's 'trees': the files (tree-models.js), then placing and making them (weights ≈ MB-worth)
  const piece = pieces('trees');
  const made = { placed: piece(2), baked: piece(1), cards: piece(1) };
  const models = await loadTreeModels(undefined, piece);
  const t0 = performance.now();
  const field = createForestField({
    heightAt: hf.heightAt, normalAt: hf.normalAt, mask: resort.masks,
    nearBounds: resort.manifest.terrain.near.bounds, nearRect: hf.rect, blendWidth: hf.blendWidth, noise,
    wholeMask: !!resort.manifest.masks.whole,
  });
  const area = { xmin: hf.rect.xmin, xmax: hf.rect.xmax, zmin: hf.rect.zmin, zmax: hf.rect.zmax };
  const T = placeTrees(field, area, place);
  made.placed(1);
  await breathe();

  const shared = {
    uLodCenter: { value: new THREE.Vector3(1e9, 0, 1e9) },
    uLodR: { value: LOD_R }, uLodBand: { value: LOD_BAND },
    uSnowAmount: { value: 0.55 },
  };

  const group = new THREE.Group();
  group.name = 'trees';
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), s = new THREE.Vector3(), p = new THREE.Vector3();
  function treeMatrix(i, out, S = T) {
    // lean: small tilt about x and z, then spin about the trunk axis
    e.set(S.leanZ[i], S.rot[i], -S.leanX[i], 'XYZ');
    q.setFromEuler(e);
    s.set(S.width[i], S.height[i], S.width[i]);
    p.set(S.x[i], S.y[i] - 0.25, S.z[i]); // sunk a little: never floats on a slope
    return out.compose(p, q, s);
  }
  const rnd = (i, S = T) => (S.variant[i] + 0.5) / 256;

  const lods = SPECIES.map((sp, si) => {
    // near: rebuilt around the camera. VARIANTS shapes per species, each at 3 levels of detail;
    // per level one instance list shared by the bark and needles meshes.
    // the farthest level skips the normal maps: their detail doesn't show there, their cost does
    const matsFor = (far) => ({ bark: treeMaterial('bark', sp, shared, look, models.textures, 'main', !far),
      needles: treeMaterial('needles', sp, shared, look, models.textures, 'main', !far), pre: treeMaterial('needles', sp, shared, look, models.textures, 'pre') });
    const matsNear = matsFor(false), matsFar = matsFor(true);
    const depth = { bark: depthMaterial(shared), needles: depthMaterial(shared, models.textures.needles) };
    const variants = sp.models.map((mi, v) => {
      const model = models.trees[mi];
      const levels = model.lods.map((lod, li) => {
        const cap = 3000;
        const geo = { bark: unitGeometry(lod.bark, model), needles: unitGeometry(lod.needles, model) };
        addSnowAttributes([geo.bark, geo.needles]);
        const nr = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage);
        const nt = new THREE.InstancedBufferAttribute(new Float32Array(cap), 1).setUsage(THREE.DynamicDrawUsage);
        const meshes = {};
        let list = null;
        geo.bark.setAttribute('aRand', nr); geo.bark.setAttribute('aTint', nt);
        geo.needles.setAttribute('aRand', nr); geo.needles.setAttribute('aTint', nt);
        for (const kind of ['bark', 'pre', 'needles']) {
          const g = kind === 'bark' ? geo.bark : geo.needles;
          const mesh = new THREE.InstancedMesh(g, (li === model.lods.length - 1 ? matsFar : matsNear)[kind], cap);
          if (list) mesh.instanceMatrix = list; else { list = mesh.instanceMatrix; list.setUsage(THREE.DynamicDrawUsage); }
          mesh.count = 0;
          mesh.frustumCulled = false; // follows the camera
          mesh.receiveShadow = kind !== 'pre';
          mesh.castShadow = kind !== 'pre'; // the needles' shadow comes from the main mesh's depth material
          if (mesh.castShadow) mesh.customDepthMaterial = depth[kind];
          mesh.name = `trees-${sp.name}${v}-lod${li}-${kind}`;
          // before the terrain and the far trees: bark and the needles' depth first (nearest level
          // first, so the depth test rejects what it hides), then the needles' shading
          mesh.renderOrder = kind === 'needles' ? -1 : -4 + li * 0.1;
          group.add(mesh);
          meshes[kind] = mesh;
        }
        const tris = (geo.bark.index.count + geo.needles.index.count) / 3;
        return { ...meshes, geo, nr, nt, cap, tris };
      });
      return { levels };
    });
    return { variants };
  });

  // ---- impostors: bake each shape once, then every tree beyond LOD_R is its picture. Baked from
  // the least detailed level: that is what stands at the switch, so the two match there ----
  const imp = bakeImpostors(renderer, SPECIES.flatMap((sp, si) => lods[si].variants.map((Vr) => ({
    parts: [{ geometry: Vr.levels.at(-1).geo.bark, kind: 'bark' }, { geometry: Vr.levels.at(-1).geo.needles, kind: 'needles' }],
    tint: sp.tint, textures: models.textures,
  }))), { snowAmount: shared.uSnowAmount.value });
  made.baked(1);
  await breathe();
  const impMat = impostorMaterial({ atlas: imp, look, shared, hide: 'lod', nearRect: hf.rect });
  const impDepth = impostorDepthMaterial({ atlas: imp, shared, hide: 'lod', sunDir: look.sunDirection, shadowR: SHADOW_R });
  const impRow = (S, i, out) => out.push(S.x[i], S.y[i] - 0.25, S.z[i], S.height[i], S.width[i],
    impShape(S.species[i] * VARIANTS + (S.variant[i] % VARIANTS), S.rot[i]), S.tint[i], rnd(i, S));
  const farTiles = new Map();
  for (let i = 0; i < T.count; i++) {
    const key = Math.floor(T.x[i] / FAR_TILE) + ',' + Math.floor(T.z[i] / FAR_TILE);
    if (!farTiles.has(key)) farTiles.set(key, []);
    impRow(T, i, farTiles.get(key));
  }
  const farMeshes = [];
  for (const rows of farTiles.values()) {
    const mesh = impostorBatch(new Float32Array(rows), impMat, impDepth);
    mesh.name = 'trees-far';
    farMeshes.push(mesh); group.add(mesh);
  }
  // on-the-fly trees outside the data area, beyond LOD_R: one dynamic batch
  const mid = impostorBatch(new Float32Array(0), impMat, impDepth, { cap: 40000 });
  mid.name = 'trees-mid';
  group.add(mid);
  // the ring of cards
  const C = cardData(field, area);
  const cardMat = impostorMaterial({ atlas: imp, look, shared, hide: 'camera', nearRect: hf.rect, hideR: CARD_NEAR });
  const cardMeshes = [];
  for (const rows of C.tiles.values()) {
    const mesh = impostorBatch(new Float32Array(rows), cardMat, null);
    mesh.name = 'trees-cards';
    cardMeshes.push(mesh); group.add(mesh);
  }
  const cards = { count: C.count, outer: C.outer, meshes: cardMeshes };
  made.cards(1);
  const placeMs = performance.now() - t0;

  // spatial grid for picking near trees
  const gx0 = area.xmin, gz0 = area.zmin;
  const GW = Math.ceil((area.xmax - area.xmin) / CELL), GH = Math.ceil((area.zmax - area.zmin) / CELL);
  const cells = Array.from({ length: GW * GH }, () => []);
  for (let i = 0; i < T.count; i++) {
    const c = Math.min(GW - 1, Math.floor((T.x[i] - gx0) / CELL)), r = Math.min(GH - 1, Math.floor((T.z[i] - gz0) / CELL));
    cells[r * GW + c].push(i);
  }

  // ---- trees placed on the fly outside the data area ----
  const inArea = (x, z) => x >= area.xmin && x < area.xmax && z >= area.zmin && z < area.zmax;
  const local = new Map(); // tile key -> trees (struct of arrays, as placeTrees returns)
  function localTilesNear(cx, cz, R) {
    const out = [];
    const i0 = Math.floor((cx - R) / LOCAL_TILE), i1 = Math.floor((cx + R) / LOCAL_TILE);
    const j0 = Math.floor((cz - R) / LOCAL_TILE), j1 = Math.floor((cz + R) / LOCAL_TILE);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x0 = i * LOCAL_TILE, z0 = j * LOCAL_TILE, x1 = x0 + LOCAL_TILE, z1 = z0 + LOCAL_TILE;
      if (x0 >= area.xmin && x1 <= area.xmax && z0 >= area.zmin && z1 <= area.zmax) continue; // fully inside: static trees
      const nx = Math.max(x0, Math.min(cx, x1)), nz = Math.max(z0, Math.min(cz, z1));
      if (Math.hypot(nx - cx, nz - cz) > R) continue;
      const key = i + ',' + j;
      let t = local.get(key);
      if (!t) {
        const all = placeTrees(field, { xmin: x0, xmax: x1, zmin: z0, zmax: z1 });
        const keep = [];
        for (let k = 0; k < all.count; k++) if (!inArea(all.x[k], all.z[k])) keep.push(k);
        t = { count: keep.length };
        for (const name of ['x', 'y', 'z', 'height', 'width', 'rot', 'leanX', 'leanZ', 'species', 'variant', 'tint']) {
          const src = all[name], dst = new src.constructor(keep.length);
          keep.forEach((k, n) => { dst[n] = src[k]; });
          t[name] = dst;
        }
        t.cx = (x0 + x1) / 2; t.cz = (z0 + z1) / 2;
        local.set(key, t);
      }
      out.push(t);
    }
    // forget tiles far behind
    for (const [key, t] of local) if (Math.hypot(t.cx - cx, t.cz - cz) > 3 * R) local.delete(key);
    return out;
  }
  const outsideReach = (cx, cz, R) =>
    cx > area.xmin + R && cx < area.xmax - R && cz > area.zmin + R && cz < area.zmax - R; // all within R is inside

  const lastMid = new THREE.Vector3(1e9, 0, 1e9);
  let midCount = 0;
  function rebuildMid(cx, cz) {
    const rows = [];
    if (!outsideReach(cx, cz, MID_R + MID_REBUILD)) {
      const R2 = MID_R * MID_R;
      for (const S of localTilesNear(cx, cz, MID_R)) for (let i = 0; i < S.count; i++) {
        const dx = S.x[i] - cx, dz = S.z[i] - cz;
        if (dx * dx + dz * dz <= R2 && rows.length < 40000 * 8) impRow(S, i, rows);
      }
    }
    mid.userData.setData(new Float32Array(rows));
    midCount = rows.length / 8;
  }

  const last = new THREE.Vector3(1e9, 0, 1e9);
  let rebuilds = 0, nearCount = 0;
  function rebuildNear(cx, cz) {
    const fill = lods.map((L) => L.variants.map((Vr) => Vr.levels.map(() => 0)));
    const c0 = Math.max(0, Math.floor((cx - NEAR_PICK - gx0) / CELL)), c1 = Math.min(GW - 1, Math.floor((cx + NEAR_PICK - gx0) / CELL));
    const r0 = Math.max(0, Math.floor((cz - NEAR_PICK - gz0) / CELL)), r1 = Math.min(GH - 1, Math.floor((cz + NEAR_PICK - gz0) / CELL));
    const R2 = NEAR_PICK * NEAR_PICK;
    const picked = [];
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) for (const i of cells[r * GW + c]) {
      const dx = T.x[i] - cx, dz = T.z[i] - cz, d2 = dx * dx + dz * dz;
      if (d2 <= R2) picked.push(d2, T, i);
    }
    if (!outsideReach(cx, cz, NEAR_PICK)) for (const S of localTilesNear(cx, cz, NEAR_PICK)) for (let i = 0; i < S.count; i++) {
      const dx = S.x[i] - cx, dz = S.z[i] - cz, d2 = dx * dx + dz * dz;
      if (d2 <= R2) picked.push(d2, S, i);
    }
    // front to back, so the depth test rejects the crowns hidden behind nearer ones
    const order = Array.from({ length: picked.length / 3 }, (_, k) => k).sort((a, b) => picked[3 * a] - picked[3 * b]);
    for (const o of order) {
      const d = Math.sqrt(picked[3 * o]), S = picked[3 * o + 1], i = picked[3 * o + 2];
      const r = rnd(i, S), si = S.species[i], vi = S.variant[i] % VARIANTS;
      // level of detail by distance, the boundaries jittered per tree (±4 m) so they don't form rings
      const li = d < LOD_D[0] + (r - 0.5) * 8 ? 0 : d < LOD_D[1] + (r - 0.5) * 8 ? 1 : 2;
      const Lv = lods[si].variants[vi].levels[li], k = fill[si][vi][li];
      if (k >= Lv.cap) continue;
      Lv.bark.setMatrixAt(k, treeMatrix(i, m, S));
      Lv.nr.array[k] = r; Lv.nt.array[k] = S.tint[i];
      fill[si][vi][li]++;
    }
    nearCount = 0;
    lods.forEach((L, si) => L.variants.forEach((Vr, vi) => Vr.levels.forEach((Lv, li) => {
      Lv.bark.count = Lv.needles.count = Lv.pre.count = fill[si][vi][li]; nearCount += fill[si][vi][li];
      Lv.bark.instanceMatrix.needsUpdate = true; Lv.nr.needsUpdate = true; Lv.nt.needsUpdate = true;
    })));
    rebuilds++;
  }

  function update(camera) {
    const c = camera.position;
    if (Math.hypot(c.x - last.x, c.z - last.z) > LOD_REBUILD) {
      last.copy(c);
      rebuildNear(c.x, c.z);
      // move the switch centre only together with the near list, so the two always agree
      shared.uLodCenter.value.copy(c);
    }
    if (Math.hypot(c.x - lastMid.x, c.z - lastMid.z) > MID_REBUILD) {
      lastMid.copy(c);
      rebuildMid(c.x, c.z);
    }
  }

  const stats = () => ({
    trees: T.count, placeMs: Math.round(placeMs), nearTrees: nearCount, rebuilds,
    trisNear: lods.reduce((a, L) => a + L.variants.reduce((b, Vr) => b + Vr.levels.reduce((c, Lv) => c + Lv.bark.count * Lv.tris, 0), 0), 0),
    nearByLevel: [0, 1, 2].map((li) => lods.reduce((a, L) => a + L.variants.reduce((b, Vr) => b + Vr.levels[li].bark.count, 0), 0)),
    farTiles: farMeshes.length,
    cards: cards.count, cardTiles: cards.meshes.length, localTiles: local.size, midTrees: midCount,
  });

  return {
    object3d: group, update, count: T.count, stats, trees: T, field,
    /** where trees stand (3D or cards): the terrain stops painting forest there, up close */
    area: cards.outer,
    setVisible(on) { group.visible = on; },
    /** snow on the branches (conditions.js treeSnow): near trees at once, far pictures repainted */
    setSnow(amount) {
      if (Math.abs(amount - shared.uSnowAmount.value) < 1e-3) return;
      shared.uSnowAmount.value = amount;
      imp.rebake(amount);
    },
    uniforms: shared, impostors: imp,
    /** for the game's credits line */
    credit: models.credit,
  };
}
