// Granite blocks as big as houses, and the stones round them (crag-shapes.js: their shapes), in the terrain's own snow and
// rock: bare on the sides, snow where they're flat. Resort-agnostic: where they stand comes with the package.
//
// createCrags({ rocks, look, terrain }) -> { object3d, stats }
import * as THREE from 'three';
import { makeCrag } from './crag-shapes.js';

const SECTION = 110; // m: one mesh for all the rocks of a square this big, so what's behind you isn't drawn

// the six sides of a cube, n x n cells each, blown up to the skin of the solid
function addPart(part, n, out) {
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
    }
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) { // (the frame's x, y, z are left-handed in the world, so the cells wind the other way)
      const a = base + j * (n + 1) + i, b = a + 1, c = a + n + 1, d = c + 1;
      if (s > 0) out.idx.push(a, c, b, b, c, d); else out.idx.push(a, b, c, b, d, c);
    }
  }
}

export function createCrags({ rocks, look, terrain }) {
  const group = new THREE.Group();
  group.name = 'crags';
  const material = terrain.snowLike({ key: 'crag', define: 'SNOW_CRAG', vertex: (v) => v, fragment: '' });
  const sections = new Map(), stats = { rocks: rocks.length, triangles: 0, meshes: 0 };
  for (const rock of rocks) {
    const key = Math.floor(rock.x / SECTION) + ',' + Math.floor(rock.z / SECTION);
    if (!sections.has(key)) sections.set(key, { pos: [], nor: [], idx: [] });
    const crag = makeCrag(rock);
    for (const part of crag.parts) addPart(part, rock.kind === 'stone' ? 4 : Math.min(15, Math.max(6, Math.round(part.most * 1.6))), sections.get(key));
  }
  for (const { pos, nor, idx } of sections.values()) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setIndex(idx);
    const m = new THREE.Mesh(g, material);
    m.castShadow = m.receiveShadow = true;
    m.matrixAutoUpdate = false;
    // the wide shadow map is coarse: cast from the sunny side there, or a line of light shows along a block's foot
    m.onBeforeShadow = (r, o, c, shadowCamera, geo, depth) => { depth.side = shadowCamera === look.sunNear?.shadow.camera ? THREE.BackSide : THREE.FrontSide; };
    group.add(m);
    stats.meshes++; stats.triangles += idx.length / 3;
  }
  return { object3d: group, stats };
}
