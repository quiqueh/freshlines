// Boulders: granite stones lying in the snow round the outcrops and beside the runs (boulders-place.js
// says where), half buried, with snow on top. Deeper snow buries them more and caps them whiter.
// Two levels of detail: faceted stones with shadows near the camera, simpler ones further out, none
// beyond FAR (a few pixels). Resort-agnostic.
//
// createBoulders({ terrain, look, keepOut }) -> { object3d, update(camera), stats, list }
//   keepOut (optional): the lifts' towers and stations (markers.solids): no stones on or against them
import * as THREE from 'three';
import { placeBoulders, KINDS } from './boulders-place.js';

const NEAR = 180, FAR = 900, MOVE = 40; // m; rebuild the visible lists when the camera moves MOVE

// a lumpy stone: an icosphere pushed in and out by smooth noise, flattened (each kind its own shape)
function stoneGeometry(kind, detail) {
  const g = new THREE.IcosahedronGeometry(1, detail);
  const p = g.attributes.position, v = new THREE.Vector3();
  const seed = kind * 12.9898 + 4.1;
  const n3 = (x, y, z) => Math.sin(x * 1.7 + seed) * Math.cos(y * 2.3 - seed) * Math.sin(z * 1.9 + 2 * seed);
  const flat = 0.7 + 0.05 * kind;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const r = 1 + 0.3 * n3(v.x * 1.4, v.y * 1.4, v.z * 1.4) + 0.1 * n3(v.x * 3.7 + 1, v.y * 3.7, v.z * 3.7 - 1);
    v.multiplyScalar(r);
    v.y *= flat;
    v.x *= 1.15 + 0.1 * kind; // longer one way: blocks, not balls
    if (v.y < -0.35) v.y = -0.35 + (v.y + 0.35) * 0.3; // a flatter underside (it sits in the snow)
    p.setXYZ(i, v.x, v.y, v.z);
  }
  const ng = g.index ? g.toNonIndexed() : g; // faceted: granite breaks in planes (this shape already is)
  ng.computeVertexNormals();
  return ng;
}

export function createBoulders({ terrain, look, keepOut = null }) {
  const group = new THREE.Group();
  group.name = 'boulders';
  const r = terrain.heightField.rect;
  const n = new THREE.Vector3();
  const t0 = performance.now();
  const list = placeBoulders({
    bounds: { xmin: r.xmin, zmin: r.zmin, xmax: r.xmax, zmax: r.zmax },
    maskAt: terrain.maskAt, exposureAt: terrain.exposureAt,
    slopeAt: (x, z) => 1 - terrain.normalAt(x, z, n).y,
    keepOut,
  });
  const placeMs = performance.now() - t0;

  // granite grey, a little warm; snow caps on top (more and whiter with deeper snow)
  const snowDepth = look.terrainUniforms.uSnowDepth;
  const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true }); // tone per stone (instance colour)
  look.applyAtmosphere(mat);
  const prev = mat.onBeforeCompile;
  mat.onBeforeCompile = (shader, rr) => {
    prev?.call(mat, shader, rr);
    shader.uniforms.uSnowDepth = snowDepth;
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vWorldNormal;\nuniform float uSnowDepth;\n')
      .replace('#include <map_fragment>', `#include <map_fragment>
  {
    vec3 q = vWorldPos * 1.9;
    float wob = 0.5 * sin(q.x + 1.3 * sin(q.z)) * sin(q.z * 1.3 + 0.7 * sin(q.x * 1.7)) + 0.25 * sin(q.x * 3.1 - q.z * 2.3);
    float cap = smoothstep(0.84, 0.94, normalize(vWorldNormal).y + 0.12 * wob + 0.3 * (uSnowDepth - 0.8)); // the flattest tops; more with deeper snow
    float tone = 0.85 + 0.15 * sin(q.x * 0.7 + q.z * 0.9);
    diffuseColor.rgb = mix(diffuseColor.rgb * tone, vec3(0.85, 0.87, 0.9), cap);
  }`);
  };
  const key = mat.customProgramCacheKey?.() ?? '';
  mat.customProgramCacheKey = () => key + '|baqueira-boulder-v2';

  // each stone its own granite tone: darker or lighter, warmer or cooler
  const tones = new Map();
  for (const b of list) {
    const u = (Math.sin(b.x * 12.9898 + b.z * 78.233) * 43758.5453) % 1, w = (Math.sin(b.x * 4.1 + b.z * 9.7) * 1531.3) % 1;
    const v = 0.13 + 0.11 * Math.abs(u), warm = 0.03 * w;
    tones.set(b, new THREE.Color(v * (1 + warm), v, v * (1 - warm * 1.5)));
  }
  const make = (detail, max, shadow) => Array.from({ length: KINDS }, (_, k) => {
    const m = new THREE.InstancedMesh(stoneGeometry(k, detail), mat, Math.max(1, max));
    for (let i = 0; i < Math.max(1, max); i++) m.setColorAt(i, tones.get(list[0]) || new THREE.Color(0.25, 0.24, 0.23));
    m.castShadow = shadow; m.receiveShadow = true;
    m.frustumCulled = false; // the visible lists are rebuilt from the camera position
    m.count = 0;
    group.add(m);
    return m;
  });
  const byKind = Array.from({ length: KINDS }, (_, k) => list.filter((b) => b.kind === k));
  // few, large facets: granite blocks break in planes (and they're cheap)
  const near = make(1, Math.max(...byKind.map((l) => l.length)), true);
  const far = make(0, Math.max(...byKind.map((l) => l.length)), false);

  // each stone's matrix (sitting on the slope, half buried by the snow depth)
  const mats = new Map();
  const up = new THREE.Vector3(0, 1, 0), q = new THREE.Quaternion(), qy = new THREE.Quaternion(), qt = new THREE.Quaternion();
  const pos = new THREE.Vector3(), scl = new THREE.Vector3(), ax = new THREE.Vector3();
  let builtDepth = -1;
  function buildMatrices() {
    const depth = snowDepth.value;
    for (const b of list) {
      terrain.normalAt(b.x, b.z, n);
      q.setFromUnitVectors(up, n.lerp(up, 0.75).normalize());              // nearly upright, leaning a little into the slope
      qy.setFromAxisAngle(up, b.yaw);
      ax.set(Math.cos(b.yaw), 0, Math.sin(b.yaw));
      qt.setFromAxisAngle(ax, b.tilt);
      q.multiply(qy).multiply(qt);
      const bury = b.size * (0.05 + 0.2 * depth) + 2.4 * Math.max(0, depth - 1); // deeper snow: more of it under (knee-deep: only the big ones' tops)
      pos.set(b.x, terrain.heightAt(b.x, b.z) - bury, b.z);
      scl.set(b.size, b.size, b.size * (0.8 + 0.4 * ((b.yaw * 7.3) % 1)));
      mats.set(b, new THREE.Matrix4().compose(pos, q, scl));
    }
    builtDepth = depth;
  }

  const last = new THREE.Vector3(Infinity, 0, 0);
  const stats = { boulders: list.length, placeMs: Math.round(placeMs), near: 0, far: 0 };
  function update(camera) {
    const c = camera.position;
    const depthChanged = Math.abs(snowDepth.value - builtDepth) > 1e-3;
    if (depthChanged) buildMatrices();
    if (!depthChanged && Math.hypot(c.x - last.x, c.z - last.z) < MOVE) return;
    last.copy(c);
    stats.near = stats.far = 0;
    for (let k = 0; k < KINDS; k++) {
      let a = 0, b = 0;
      for (const s of byKind[k]) {
        const d = Math.hypot(s.x - c.x, s.z - c.z);
        if (d < NEAR + MOVE) { near[k].setMatrixAt(a, mats.get(s)); near[k].setColorAt(a++, tones.get(s)); }
        else if (d < FAR) { far[k].setMatrixAt(b, mats.get(s)); far[k].setColorAt(b++, tones.get(s)); }
      }
      near[k].count = a; far[k].count = b;
      near[k].instanceMatrix.needsUpdate = far[k].instanceMatrix.needsUpdate = true;
      near[k].instanceColor.needsUpdate = far[k].instanceColor.needsUpdate = true;
      stats.near += a; stats.far += b;
    }
  }

  return { object3d: group, update, stats, list }; // list: where they lie (obstacles.js)
}
