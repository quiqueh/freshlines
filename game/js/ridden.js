// Pistes that look ridden (?ridden=0 off): the people on the pistes leave their lines in the snow,
// and unless the snow is fresh, the pistes already carry the lines of the morning's riders. Resort-agnostic.
//
// createRidden({ terrain, pistes }) -> { object3d, prefill({ fresh, near }), update(people), reset(), stats }
//   people: piste-people.js's crowd.people ({ id, kind, x, z, plough }), every frame
//   prefill: lays the morning's lines on the pistes within `near` = { x, z, r } (none with fresh snow: fresh = 1)
//
// Drawn like the rider's track (tracks.js) but lighter and simpler: thin grooves multiplied over the snow
// (a board one cut, skis two thin lines), fading with distance. One mesh of separate quads in a ring buffer:
// the oldest lines give way to new ones.
import * as THREE from 'three';
import { createRoute } from './route.js';

const MAX = 60000;        // quads
const LIFT = 0.03;        // m above the snow
const STEP = 1.0;         // m between points of a live line
const OLD_STEP = 1.5;     // m between points of a morning line
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export function createRidden({ terrain, pistes = [] }) {
  const pos = new Float32Array(MAX * 4 * 3), att = new Float32Array(MAX * 4 * 2); // u across, strength
  const index = new Uint32Array(MAX * 6);
  for (let q = 0; q < MAX; q++) {
    const v = q * 4, o = q * 6;
    index[o] = v; index[o + 1] = v + 2; index[o + 2] = v + 1; index[o + 3] = v + 1; index[o + 4] = v + 2; index[o + 5] = v + 3;
  }
  const geo = new THREE.BufferGeometry();
  const posA = new THREE.BufferAttribute(pos, 3).setUsage(THREE.DynamicDrawUsage);
  const attA = new THREE.BufferAttribute(att, 2).setUsage(THREE.DynamicDrawUsage);
  geo.setAttribute('position', posA);
  geo.setAttribute('aT', attA);
  geo.setIndex(new THREE.BufferAttribute(index, 1));
  geo.setDrawRange(0, 0);
  const mat = new THREE.ShaderMaterial({
    vertexShader: /* glsl */`
      attribute vec2 aT; varying vec2 vT; varying float vDist;
      void main() {
        vT = aT;
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vDist = distance(wp.xyz, cameraPosition);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: /* glsl */`
      varying vec2 vT; varying float vDist;
      void main() {
        float c = vT.x * 2.0 - 1.0;
        // a narrow groove: soft walls, a faint line at the bottom
        float shade = (1.0 - abs(c)) * 0.045 + exp(-c * c * 30.0) * 0.025;
        shade *= (1.0 - smoothstep(0.75, 1.0, abs(c))) * vT.y;
        shade *= 1.0 - smoothstep(150.0, 450.0, vDist);
        gl_FragColor = vec4(vec3(1.0) - clamp(shade, 0.0, 0.15) * vec3(1.0, 0.82, 0.55), 1.0);
      }`,
    transparent: true, depthWrite: false, blending: THREE.MultiplyBlending, premultipliedAlpha: true,
    side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  mesh.name = 'ridden';

  let n = 0; // quads written (ring)
  let bulk = false; // prefilling: upload the whole buffers once at the end, not piece by piece
  function quad(ax, az, bx, bz, w, strength) {
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz);
    if (l < 1e-3) return;
    const sx = -dz / l * w / 2, sz = dx / l * w / 2;
    const q = n % MAX, v = q * 4;
    const pts = [[ax - sx, az - sz, 0], [ax + sx, az + sz, 1], [bx - sx, bz - sz, 0], [bx + sx, bz + sz, 1]];
    for (let k = 0; k < 4; k++) {
      const [x, z, u] = pts[k], y = terrain.heightAt(x, z) + LIFT;
      pos[(v + k) * 3] = x; pos[(v + k) * 3 + 1] = y; pos[(v + k) * 3 + 2] = z;
      att[(v + k) * 2] = u; att[(v + k) * 2 + 1] = strength;
    }
    if (!bulk) { posA.addUpdateRange(v * 3, 12); attA.addUpdateRange(v * 2, 8); }
    posA.needsUpdate = attA.needsUpdate = true;
    n++;
    geo.setDrawRange(0, Math.min(n, MAX) * 6);
  }
  // a line's piece from a to b: a board one groove, skis two
  function piece(ax, az, bx, bz, skis, strength) {
    if (!skis) { quad(ax, az, bx, bz, 0.11, strength); return; }
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1, ox = -dz / l * 0.15, oz = dx / l * 0.15;
    quad(ax + ox, az + oz, bx + ox, bz + oz, 0.06, strength);
    quad(ax - ox, az - oz, bx - ox, bz - oz, 0.06, strength);
  }

  // ---- live: each person's line as they ride ----
  const last = new Map(); // id -> { x, z }
  function update(people) {
    if (!people) return;
    const seen = new Set();
    for (const p of people) {
      seen.add(p.id);
      const L = last.get(p.id);
      if (!L) { last.set(p.id, { x: p.x, z: p.z }); continue; }
      const d = Math.hypot(p.x - L.x, p.z - L.z);
      if (d > 6) { L.x = p.x; L.z = p.z; continue; } // appeared somewhere new
      if (d < STEP) continue;
      piece(L.x, L.z, p.x, p.z, p.kind === 'ski', 1);
      L.x = p.x; L.z = p.z;
    }
    for (const id of last.keys()) if (!seen.has(id)) last.delete(id);
  }

  // ---- the morning's riders: lines weaving down the pistes near you (none on fresh snow) ----
  let rnd = 99;
  const r01 = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  function prefill({ fresh = 0, near = null } = {}) {
    reset();
    const share = 1 - fresh;
    if (share <= 0.01) return;
    rnd = 99;
    bulk = true;
    for (const pi of pistes) {
      if (!pi.points || pi.points.length < 2) continue;
      if (near && !pi.points.some(([x, , z]) => Math.hypot(x - near.x, z - near.z) < near.r)) continue;
      const route = createRoute(pi.points);
      const perKm = (pi.difficulty === 'novice' || pi.difficulty === 'easy' ? 34 : pi.difficulty === 'intermediate' ? 26 : 16) * share;
      const lines = Math.round(perKm * route.length / 1000);
      for (let k = 0; k < lines && n < MAX * 0.85; k++) {
        const skis = r01() < 0.65;
        const len = 120 + 400 * r01(), d0 = r01() * Math.max(1, route.length - 60);
        const centre = (r01() - 0.5) * 14, amp = 2 + 5 * r01(), wave = 22 + 40 * r01(), ph = r01() * 6.28;
        const strength = 0.55 + 0.35 * r01(); // older lines are softer
        let prev = null;
        for (let d = d0; d < Math.min(route.length, d0 + len); d += OLD_STEP) {
          const p = route.pointAt(d), q = route.pointAt(Math.min(route.length, d + 1));
          const tx = q.x - p.x, tz = q.z - p.z, tl = Math.hypot(tx, tz) || 1;
          const off = centre + amp * Math.sin((2 * Math.PI * d) / wave + ph);
          const x = p.x - tz / tl * off, z = p.z + tx / tl * off;
          if (terrain.maskAt(x, z).piste < 0.5) { prev = null; continue; } // off the piste: the line breaks
          if (prev) piece(prev.x, prev.z, x, z, skis, strength * smooth(0, 30, d - d0) * smooth(0, 30, d0 + len - d));
          prev = { x, z };
        }
      }
    }
    bulk = false;
    posA.clearUpdateRanges(); attA.clearUpdateRanges();
    posA.needsUpdate = attA.needsUpdate = true;
  }

  function reset() { n = 0; last.clear(); geo.setDrawRange(0, 0); }

  return { object3d: mesh, update, prefill, reset, stats: () => ({ quads: Math.min(n, MAX) }) };
}
