// Forest: where the ground is wooded, and where individual trees stand.
// Pure JS (only imports noise.js, also import-free): runs in Node tests. Resort-agnostic.
//
// createForestField({ heightAt, normalAt, mask, nearBounds, nearRect, blendWidth, noise, wholeMask })
//   noise: makeNoiseField(256, 32) from noise.js, the same field the shader samples as tNoise.
//   -> { at(x, z) }  forest / piste / rock cover 0..1 plus elevation and slope at (x, z).
//   This is an exact JS mirror of the cover the terrain shader paints (shaders/snow.glsl.js,
//   "masks" block): near OSM mask blended into the altitude/slope/aspect rule over a noisy
//   band, ragged clumps and clearings, nothing on pistes. Keep the two in step: trees stand
//   where the ground is painted as forest.
// placeTrees(field, area, options) -> trees (struct of arrays, see below)
//   Deterministic: a world-aligned jittered grid hashed by cell, so the same area always
//   gives the same trees whatever the query rectangle.

import { sampleNoise } from './noise.js';

export const TREE_DEFAULTS = {
  spacing: 5.5,          // m, grid cell: at most one tree per ~30 m² (a dense subalpine stand)
  jitter: 0.85,          // fraction of a cell a tree may move off its cell centre
  coverLo: 0.2,          // forest cover below this: no trees...
  coverHi: 0.8,          // ...above this: full density
  pisteClear: 5,         // m, no tree within this distance of piste cover
  pisteMax: 0.02,        // piste cover that counts as piste
  rockMax: 0.4,          // no trees on rock cover above this...
  slopeMaxDeg: 40,       // ...or on slopes steeper than this
  treelineLo: 2100,      // m, density and size start dropping here...
  treelineHi: 2380,      // ...and are at their minimum here (a few stunted pines)
  treelineKeep: 0.25,    // density kept at treelineHi
  pineLo: 1800,          // m, below this mostly fir (Abies alba)...
  pineHi: 2050,          // ...above this mountain pine (Pinus uncinata)
  taller: 1,             // x every tree's height; the crown grows half as much: a taller tree is a narrower one
};

const smoothstep = (e0, e1, x) => { const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0))); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a + (b - a) * t;

// 32-bit integer hash (same pcg as the shader's), for per-cell randoms.
function pcg(v) {
  const state = (Math.imul(v >>> 0, 747796405) + 2891336453) >>> 0;
  const word = Math.imul(((state >>> ((state >>> 28) + 4)) ^ state) >>> 0, 277803737) >>> 0;
  return ((word >>> 22) ^ word) >>> 0;
}
const U = 1 / 4294967296;

export function createForestField({ heightAt, normalAt, mask, nearBounds, nearRect, blendWidth, noise, wholeMask = false }) {
  const tv = (x, y) => sampleNoise(noise, x, y);
  const W = mask.width, H = mask.height, md = mask.data;
  const nb = nearBounds, rect = nearRect;

  // bilinear mask lookup like the shader's texture() (LinearFilter, clamp to edge, texel centres)
  function maskAt(x, z, ch) {
    let fc = (x - nb.xmin) / (nb.xmax - nb.xmin) * W - 0.5;
    let fr = (z - nb.zmin) / (nb.zmax - nb.zmin) * H - 0.5;
    fc = Math.min(W - 1, Math.max(0, fc)); fr = Math.min(H - 1, Math.max(0, fr));
    const c = Math.min(W - 2, Math.floor(fc)), r = Math.min(H - 2, Math.floor(fr));
    const tx = fc - c, tz = fr - r, i = (r * W + c) * 4 + ch, s = W * 4;
    const a = md[i], b = md[i + 4], cc = md[i + s], e = md[i + s + 4];
    return ((a + (b - a) * tx) * (1 - tz) + (cc + (e - cc) * tx) * tz) / 255;
  }
  function edgeDist(x, z) {
    return Math.min(x - rect.xmin, rect.xmax - x, z - rect.zmin, rect.zmax - z);
  }

  const n = { x: 0, y: 1, z: 0 };
  function at(x, z) {
    const y = heightAt(x, z);
    normalAt(x, z, n);
    const nLarge = tv(x / 140, z / 140) + 0.5 * tv(x / 47 + 3.1, z / 47 + 3.1);
    const nHuge = tv(x / 900 + 5.7, z / 900 + 5.7);
    const d = edgeDist(x, z);
    const wNear = d <= 0 ? 0 : smoothstep(0, blendWidth, d);
    const wMask = Math.max(smoothstep(0.15, 0.85, Math.min(1, Math.max(0, d / 420)) + 0.45 * nLarge), wholeMask ? wNear : 0);
    const inNear = wNear > 0 || wMask > 0;
    const mP = inNear ? maskAt(x, z, 0) : 0, mF = inNear ? maskAt(x, z, 1) : 0, mR = inNear ? maskAt(x, z, 2) : 0;
    const rockRule = smoothstep(0.83, 0.73, n.y + 0.04 * nLarge + 0.035 * tv(x / 23 + 1.3, z / 23 + 1.3));
    const aspectN = -n.z / Math.max(Math.hypot(n.x, n.z), 1e-3);
    const fElev = 1 - smoothstep(1980, 2200, y + 90 * nLarge);
    const fSlope = smoothstep(0.995, 0.965, n.y) * (1 - smoothstep(0.78, 0.69, n.y));
    const fLow = 1 - smoothstep(1650, 1950, y);
    const fProb = fElev * fSlope * (0.55 + 0.45 * aspectN + 0.35 * fLow) + 0.35 * nHuge + 0.15 * nLarge;
    const forestRule = smoothstep(0.38, 0.62, fProb);
    const piste = mP * wNear;
    let forest = mix(forestRule, mF, wMask);
    const rock = mix(rockRule, mR, wMask);
    let clump = 0;
    if (forest > 0.01) clump = tv(x / 19, z / 19) * 0.7 + tv(x / 6.3 + 9, z / 6.3 + 9) * 0.3;
    forest = smoothstep(0.30, 0.70, forest + 0.55 * clump) * smoothstep(0.02, 0.2, forest);
    forest *= 1 - piste;
    return { forest, piste, rock, clump, y, slopeCos: n.y, pisteRaw: mP, nLarge };
  }

  // outside the mask there are no pistes (the clamped lookup would smear edge texels outwards)
  const inBounds = (x, z) => x >= nb.xmin && x <= nb.xmax && z >= nb.zmin && z <= nb.zmax;
  return { at, pisteRawAt: (x, z) => (inBounds(x, z) ? maskAt(x, z, 0) : 0) };
}

/**
 * Trees in area { xmin, xmax, zmin, zmax }.
 * Returns { count, x, y, z, height, width, rot, leanX, leanZ, species, variant, tint }:
 * Float32Array / Uint8Array of length count. species 0 = fir, 1 = mountain pine.
 * height/width in metres (crown width at the base), rot (rad, about y), lean (rad, tilt
 * towards +x / +z), variant 0..255 (pick a mesh), tint -1..1 (colour variation).
 */
export function placeTrees(field, area, options = {}) {
  const o = { ...TREE_DEFAULTS, ...options };
  const s = o.spacing;
  const i0 = Math.floor(area.xmin / s), i1 = Math.ceil(area.xmax / s);
  const j0 = Math.floor(area.zmin / s), j1 = Math.ceil(area.zmax / s);
  const slopeCosMin = Math.cos(o.slopeMaxDeg * Math.PI / 180);
  const ring = [];
  // two rings (half and full clearance) so a thin piste edge can't slip between samples
  for (const [n, rr] of [[8, 0.5], [16, 1]]) for (let k = 0; k < n; k++) {
    const a = (k + 0.5) * 2 * Math.PI / n;
    ring.push([Math.cos(a) * o.pisteClear * rr, Math.sin(a) * o.pisteClear * rr]);
  }

  const out = { x: [], y: [], z: [], height: [], width: [], rot: [], leanX: [], leanZ: [], species: [], variant: [], tint: [] };
  for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) {
    let h = pcg((i + 4194304) ^ pcg(j + 4194304));
    const r = () => { h = pcg(h); return h * U; };
    const x = (i + 0.5 + (r() - 0.5) * o.jitter) * s;
    const z = (j + 0.5 + (r() - 0.5) * o.jitter) * s;
    if (x < area.xmin || x >= area.xmax || z < area.zmin || z >= area.zmax) continue;
    const accept = r();
    const c = field.at(x, z);
    if (c.forest <= o.coverLo || c.rock > o.rockMax || c.slopeCos < slopeCosMin) continue;
    const treeline = smoothstep(o.treelineLo, o.treelineHi, c.y);
    const p = smoothstep(o.coverLo, o.coverHi, c.forest) * mix(1, o.treelineKeep, treeline);
    if (accept >= p) continue;
    // a cleared margin along every piste (the mask edge is soft and 5 m coarse)
    if (c.pisteRaw > o.pisteMax) continue;
    let nearPiste = false;
    for (const [dx, dz] of ring) if (field.pisteRawAt(x + dx, z + dz) > o.pisteMax) { nearPiste = true; break; }
    if (nearPiste) continue;

    const pine = r() < smoothstep(o.pineLo, o.pineHi, c.y + 80 * c.nLarge) ? 1 : 0;
    const shrink = mix(1, 0.4, smoothstep(o.treelineLo - 50, o.treelineHi, c.y));
    const height = (pine ? mix(6, 14, r()) : mix(12, 22, r())) * shrink * o.taller;
    const width = height * (pine ? mix(0.42, 0.58, r()) : mix(0.30, 0.40, r())) * (0.5 + 0.5 / o.taller);
    const leanA = r() * Math.PI * 2, lean = r() * r() * 0.07; // mostly upright, a few up to ~4°
    out.x.push(x); out.z.push(z); out.y.push(c.y);
    out.height.push(height); out.width.push(width);
    out.rot.push(r() * Math.PI * 2);
    out.leanX.push(Math.cos(leanA) * lean); out.leanZ.push(Math.sin(leanA) * lean);
    out.species.push(pine); out.variant.push(Math.floor(r() * 256)); out.tint.push(r() * 2 - 1);
  }
  const f32 = (a) => Float32Array.from(a);
  return {
    count: out.x.length,
    x: f32(out.x), y: f32(out.y), z: f32(out.z), height: f32(out.height), width: f32(out.width),
    rot: f32(out.rot), leanX: f32(out.leanX), leanZ: f32(out.leanZ),
    species: Uint8Array.from(out.species), variant: Uint8Array.from(out.variant), tint: f32(out.tint),
  };
}
