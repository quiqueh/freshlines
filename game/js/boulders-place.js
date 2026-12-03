// Where boulders lie: around rock outcrops (their edges most), on steeper and wind-scoured ground, near
// the runs, in clusters; many small, a few big. Never on a piste, not in the forest. Pure JS, no imports:
// runs in Node tests. Resort-agnostic (works from the masks and the terrain).
//
// placeBoulders({ bounds, maskAt, exposureAt, slopeAt, step, seed, keepOut }) -> [{ x, z, size, yaw, tilt, kind }]
//   bounds: { xmin, zmin, xmax, zmax } (the near terrain); maskAt(x, z) -> { piste, forest, rock };
//   exposureAt(x, z) -> 0..1; slopeAt(x, z) -> 0 flat .. 1 vertical (1 - normal.y);
//   step: m between candidate spots; size: m across; kind: 0..KINDS-1 (shape variant)
//   keepOut (optional): { towers: [{ x, z, r }], stations: [{ x, z, len, wid, dx, dz }] } (markers-place.js
//   liftSolids): no stone within KEEP m of a lift tower or station (the others lie where they would anyway)

export const KINDS = 5;
export const KEEP = 1.5; // m of clear snow between a stone and a lift tower or station

// does a stone `size` across at (x, z) come within KEEP of a tower or a station box?
function blocked(keepOut, x, z, size) {
  const m = size / 2 + KEEP;
  for (const t of keepOut.towers || []) if (Math.hypot(x - t.x, z - t.z) < t.r + m) return true;
  for (const s of keepOut.stations || []) {
    const ex = x - s.x, ez = z - s.z;
    if (Math.abs(ex * s.dx + ez * s.dz) < s.len / 2 + m && Math.abs(ex * s.dz - ez * s.dx) < s.wid / 2 + m) return true;
  }
  return false;
}

function rng32(a) {
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
// smooth value noise for clustering (hash lattice, cell size in m)
function cluster(x, z, cell, seed) {
  const h = (i, j) => { let n = Math.imul(i, 374761393) ^ Math.imul(j, 668265263) ^ seed; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967296; };
  const fx = x / cell, fz = z / cell, i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
  const s = (t) => t * t * (3 - 2 * t);
  const a = h(i, j), b = h(i + 1, j), c = h(i, j + 1), d = h(i + 1, j + 1);
  return a + (b - a) * s(u) + (c - a) * s(v) + (a - b - c + d) * s(u) * s(v);
}

export function placeBoulders({ bounds, maskAt, exposureAt = () => 0, slopeAt = () => 0, step = 6, seed = 7, nearRun = 200, keepOut = null }) {
  const rnd = rng32(seed);
  const out = [];
  const pisteNear = (x, z) => {
    for (const r of [nearRun / 3, nearRun * 2 / 3, nearRun]) for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      if (maskAt(x + Math.cos(a) * r, z + Math.sin(a) * r).piste > 0.5) return 1 - r / (nearRun * 1.5);
    }
    return 0;
  };
  for (let z = bounds.zmin + step / 2; z < bounds.zmax; z += step) {
    for (let x = bounds.xmin + step / 2; x < bounds.xmax; x += step) {
      const jx = x + (rnd() - 0.5) * step, jz = z + (rnd() - 0.5) * step;
      const m = maskAt(jx, jz);
      if (m.piste > 0.02 || m.forest > 0.35) { rnd(); continue; }
      const sl = slopeAt(jx, jz);
      if (sl > 0.3) { rnd(); continue; } // too steep (> ~45°): a stone wouldn't stay there
      // rock outcrop edges most (a ring round the rock), then steep and exposed ground
      const edge = m.rock * (1 - m.rock) * 4;
      const want = 0.5 * edge + 0.25 * m.rock + 0.6 * Math.max(0, sl - 0.08) + 0.15 * exposureAt(jx, jz);
      const clump = Math.max(0, cluster(jx, jz, 35, seed) - 0.45) * 2.2;
      // (the near-a-run test is the costly one: only for spots that pass the rest)
      const r = rnd(), p0 = want * clump * 2.0;
      if (r >= p0 || r >= p0 * pisteNear(jx, jz)) continue;
      // sizes: many small, a few big (0.35..2.6 m)
      const size = 0.35 + 2.25 * Math.pow(rnd(), 3);
      // the stone itself must not reach onto a piste
      let clear = true;
      for (let k = 0; k < 4 && clear; k++) { const a = (k / 4) * Math.PI * 2 + 0.4; if (maskAt(jx + Math.cos(a) * size, jz + Math.sin(a) * size).piste > 0.02) clear = false; }
      if (!clear) continue;
      const b = { x: jx, z: jz, size, yaw: rnd() * Math.PI * 2, tilt: (rnd() - 0.5) * 0.5, kind: Math.floor(rnd() * KINDS) };
      if (keepOut && blocked(keepOut, jx, jz, size)) continue; // (after the draws: the stones elsewhere stay put)
      out.push(b);
    }
  }
  return out;
}
