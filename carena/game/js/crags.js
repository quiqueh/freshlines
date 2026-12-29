// Granite blocks as big as houses, and the stones round them (crag-shapes.js: their shapes), in the terrain's own snow and
// rock: bare on the sides, snow where they're flat, and with a picture of stone on them their snow in the round too
// (crag-snow.js). Resort-agnostic: where they stand comes with the package.
//
// createCrags({ rocks, look, terrain, stone, snow }) -> { object3d, stats, setSnow(k) }
//   snow: false: only what's painted on;  setSnow: how much of it lies on them and against them (1: a good day's)
// loadStone() -> the picture of stone they wear, for createLook and createCrags: { colour, relief, size, deep, wall }
import * as THREE from 'three';
import { makeCrag } from './crag-shapes.js';
import { capOf, bankOf, normalsOf } from './crag-snow.js';

const STONE = new URL('../assets/granite/', import.meta.url).href; // (pipeline/rocks/stone.py)
export async function loadStone() {
  const loader = new THREE.TextureLoader();
  const [colour, relief] = await Promise.all(['colour', 'relief'].map((name) => loader.loadAsync(`${STONE}${name}.webp`)));
  colour.colorSpace = THREE.SRGBColorSpace;
  for (const t of [colour, relief]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; }
  return { colour, relief, size: 6, deep: 0.42, wall: 38 }; // m a picture covers; how deep its relief looks; m it covers on a wall of the mountain
}

const FAR = 60;      // m: from here on a rock's snow has less in it
const SECTION = 110; // m: one mesh for all the rocks of a square this big, so what's behind you isn't drawn

// the six sides of a cube, n x n cells each, blown up to the skin of the solid
function addPart(part, n, out, own) {
  const [wx, , wz] = part.world(1, 0, 0, 1), way = [wx - part.mid[0], wz - part.mid[2]]; // the way its first side faces
  for (let side = 0; side < 6; side++) {
    const base = out.pos.length / 3, axis = side >> 1, s = side & 1 ? 1 : -1;
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) {
      const u = Math.tan((i / n - 0.5) * Math.PI / 2), v = Math.tan((j / n - 0.5) * Math.PI / 2), d = [0, 0, 0]; // (even steps in angle)
      d[axis] = s; d[(axis + 1) % 3] = u; d[(axis + 2) % 3] = v;
      const l = Math.hypot(...d), x = d[0] / l, y = d[1] / l, z = d[2] / l, r = part.at(x, y, z), P = part.world(x, y, z, r);
      // the way it faces, from the skin a little to each side
      const e = 0.6 / n, t = [0, 0, 0], q = [0, 0, 0];
      t[(axis + 1) % 3] = 1; q[(axis + 2) % 3] = 1;
      const at = (a, b) => { const g = [0, 1, 2].map((k) => d[k] / l + a * t[k] + b * q[k]), m = Math.hypot(...g); return part.world(g[0] / m, g[1] / m, g[2] / m, part.at(g[0] / m, g[1] / m, g[2] / m)); };
      const A = at(-e, 0), B = at(e, 0), C = at(0, -e), D = at(0, e), a = [0, 1, 2].map((k) => B[k] - A[k]), b = [0, 1, 2].map((k) => D[k] - C[k]);
      const N = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]], w = Math.hypot(...N) || 1;
      const f = (N[0] * (P[0] - part.mid[0]) + N[1] * (P[1] - part.mid[1]) + N[2] * (P[2] - part.mid[2]) < 0 ? -1 : 1) / w;
      out.pos.push(...P); out.nor.push(N[0] * f, N[1] * f, N[2] * f);
      out.stone?.push(...way, own);
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { // (the frame's x, y, z are left-handed in the world, so the cells wind the other way)
      const a = base + j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
      if (s > 0) out.idx.push(a, c, b, b, c, d); else out.idx.push(a, b, c, b, d, c);
    }
  }
}

const SNOW = 2; // (in the place of a rock's own number: this is snow, all of it; one more: lying on the ground, and like it)
function addSnow(crag, terrain, wind, out) {
  const n = { x: 0, y: 1, z: 0 }, normal = (x, z) => { terrain.normalAt(x, z, n); return [n.x, n.y, n.z]; };
  const bank = bankOf(crag, { ground: terrain.heightAt, normal, wind });
  const caps = crag.parts.map((p, i) => capOf(p, crag.parts.filter((o) => o !== p), { wind, seed: Math.abs(crag.rock.x * 0.37 + i * 0.29) % 1 }));
  for (const piece of [bank, ...caps]) {
    if (!piece) continue;
    const from = out.pos.length / 3, nor = normalsOf(piece.base.map((v, i) => v + piece.rise[i]), piece.idx);
    if (piece === bank) for (let i = 0; i < nor.length; i++) nor[i] = bank.nor[i] + (nor[i] - bank.nor[i]) * bank.own[Math.floor(i / 3)]; // (where it runs out it lies in the ground's own light)
    for (let i = 0; i < piece.base.length; i++) { out.snow.push(out.pos.length, piece.base[i], piece.rise[i]); out.pos.push(piece.base[i] + piece.rise[i]); out.nor.push(nor[i]); }
    for (let i = 0; i < piece.base.length; i += 3) out.stone.push(1, 0, piece === bank ? SNOW + 1 : SNOW);
    for (const i of piece.idx) out.near.push(from + i);
    for (const i of piece.few) out.far.push(from + i);
  }
}

export function createCrags({ rocks, look, terrain, stone = null, snow = true }) {
  const group = new THREE.Group();
  group.name = 'crags';
  const vertex = (v) => !stone ? v : v.replace('#include <common>', '#include <common>\nattribute vec3 stone;\nvarying vec3 vStone;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvStone = stone;');
  const material = terrain.snowLike({ key: 'crag', define: 'SNOW_CRAG', vertex, fragment: '' });
  const sections = new Map(), stats = { rocks: rocks.length, triangles: 0, afar: 0, meshes: 0 };
  for (const rock of rocks) {
    const key = Math.floor(rock.x / SECTION) + ',' + Math.floor(rock.z / SECTION);
    if (!sections.has(key)) sections.set(key, { pos: [], nor: [], idx: [], stone: stone && [], snow: [], near: [], far: [] });
    const crag = makeCrag(rock);
    crag.parts.forEach((part, i) => addPart(part, rock.kind === 'stone' ? 4 : Math.min(15, Math.max(6, Math.round(part.most * 1.6))), sections.get(key), (Math.abs(rock.x * 7.31 + rock.z * 3.17) + i * 0.381) % 1));
    if (stone && snow && rock.solid !== false) addSnow(crag, terrain, look.terrainUniforms.uWindDir.value.toArray(), sections.get(key)); // (not on the face of a cliff: it would stick up over the edge you jump from)
  }
  const lying = []; // { at, list }: a section's points, and those of its snow: [which number, without any, for a good day's]
  for (const { pos, nor, idx, stone: own, snow: list, near, far } of sections.values()) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    if (own) g.setAttribute('stone', new THREE.Float32BufferAttribute(own, 3));
    // the snow as it is close by, the rocks, the snow as it is from afar: what's drawn is always one stretch of them
    const all = near.length + idx.length, whole = () => g.setDrawRange(0, all), plain = () => g.setDrawRange(near.length, idx.length + far.length), bare = () => g.setDrawRange(near.length, idx.length);
    g.setIndex(near.concat(idx, far));
    g.computeBoundingBox(); whole();
    const m = new THREE.Mesh(g, material);
    m.castShadow = m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    // the wide shadow map is coarse: cast from the sunny side there, or a line of light shows along a block's foot
    m.onBeforeShadow = (r, o, camera, shadowCamera, geo, depth) => {
      const close = shadowCamera === look.sunNear?.shadow.camera;
      depth.side = close ? THREE.BackSide : THREE.FrontSide;
      if (close && g.boundingBox.distanceToPoint(camera.position) < FAR) plain(); else bare();
    };
    m.onAfterShadow = whole;
    m.onBeforeRender = (r, s, camera) => { if (g.boundingBox.distanceToPoint(camera.position) > FAR) plain(); else whole(); };
    group.add(m);
    stats.meshes++; stats.triangles += (near.length + idx.length) / 3; stats.afar += (idx.length + far.length) / 3;
    if (list.length) lying.push({ at: g.getAttribute('position'), list: new Float32Array(list) });
  }
  let now = 1;
  function setSnow(k) {
    if (k === now) return;
    now = k;
    for (const { at, list } of lying) { for (let i = 0; i < list.length; i += 3) at.array[list[i]] = list[i + 1] + k * list[i + 2]; at.needsUpdate = true; }
  }
  return { object3d: group, stats, setSnow };
}
