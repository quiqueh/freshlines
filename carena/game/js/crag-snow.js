// The snow on granite blocks (crag-shapes.js: the blocks; crags.js draws both): a cap with a round edge on whatever is flat,
// a bank of it against the foot. Only to look at: crag-hits.js knows nothing of it. Pure JS: runs in Node tests. Resort-agnostic.
//
// capOf(part, others, { wind, seed }) -> null | { base, rise, idx, few }     part, others: makeCrag's parts; null: nothing flat
// bankOf(crag, { ground, normal, wind }) -> null | { base, rise, idx, few, nor, own }   null: it stands on nothing level
//   few          the same with less in it, for afar
//   base, rise   a point is base + how much snow there is (1: a good day's) * rise: m, three numbers a point
//   wind         [x, z], one long: the way it blows; more snow lies behind a rock than before it
//   ground, normal   the snow's height at (x, z); which way it faces there: [x, y, z] (nor: the same at every point of the bank;
//                    own: how much each looks its own way instead: 0 where it runs out into the ground)
// normalsOf(pos, idx) -> which way each point faces

const FLAT = 0.74;        // how much of its way up a face must look to hold snow (1: level): some 42 degrees
const DEEP = 0.5;         // m, the thickest cap; on small ones less, by how wide they are
const RINGS = [0.38, 0.66, 0.84, 0.95, 1], LIP = [0.75, 0.05, -0.8]; // where its points lie: out to the edge, and round it (rad)
const FAR = [2, 4, 6, 8]; // (the ones it keeps from afar)

const wave = (a, s) => 0.6 * Math.sin(2 * a + 6.3 * s) + 0.5 * Math.sin(3 * a + 17.1 * s) + 0.35 * Math.sin(5 * a + 31.7 * s);
const bite = (a, s) => 0.5 * Math.sin(7 * a + 12.9 * s) + 0.35 * Math.sin(11 * a + 41.3 * s) + 0.3 * Math.sin(4 * a + 23.1 * s); // (its edge: ragged)

export function capOf(part, others, { wind, seed }) {
  const m = part.mid, own = [part.world(1, 0, 0, 1), part.world(0, 1, 0, 1), part.world(0, 0, 1, 1)].map((p) => p.map((v, i) => v - m[i]));
  const skin = (x, y, z) => { const l = Math.hypot(x, y, z), d = [x / l, y / l, z / l], r = part.at(...own.map((a) => a[0] * d[0] + a[1] * d[1] + a[2] * d[2])); return [m[0] + r * d[0], m[1] + r * d[1], m[2] + r * d[2]]; };
  const up = (x, y, z) => { // how much of its way up the skin looks there
    const e = 0.03, A = skin(x, y, z), l = Math.hypot(x, y, z), h = Math.hypot(x, z) || 1, ox = h > 1e-6 ? x / h : 1, oz = h > 1e-6 ? z / h : 0;
    const B = skin(x / l - oz * e, y / l, z / l + ox * e), C = skin(x / l + ox * e * y / l, y / l - e * h / l, z / l + oz * e * y / l);
    const a = B.map((v, i) => v - A[i]), b = C.map((v, i) => v - A[i]), n = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
    return Math.abs(n[1]) / (Math.hypot(...n) || 1);
  };
  if (up(1e-4, 1, 0) < FLAT) return null;
  const N = part.most > 2.5 ? 40 : part.most > 1.2 ? 24 : 14, way = [], edge = [];
  for (let i = 0; i < N; i++) {
    const a = i / N * 2 * Math.PI, x = Math.cos(a), z = Math.sin(a);
    let lo = 0, hi = 0;
    for (hi = 0.12; hi < 1.5 && up(x * Math.sin(hi), Math.cos(hi), z * Math.sin(hi)) >= FLAT; hi += 0.12) lo = hi;
    for (let k = 0; k < 4; k++) { const mid = (lo + hi) / 2; if (up(x * Math.sin(mid), Math.cos(mid), z * Math.sin(mid)) >= FLAT) lo = mid; else hi = mid; }
    way.push([x, z, a]); edge.push(Math.tan(Math.min(lo, 1.48)));
  }
  // a little rounder than the rock, and its edge ragged: further in where the wind takes it
  { const was = edge.slice(); for (let i = 0; i < N; i++) edge[i] = Math.min(was[i], 0.4 * was[i] + 0.3 * (was[(i + 1) % N] + was[(i + N - 1) % N])) * (0.94 - 0.05 * Math.max(0, -(way[i][0] * wind[0] + way[i][1] * wind[1])) + 0.05 * bite(way[i][2], seed)); }
  const at = way.map(([x, z], i) => RINGS.map((f) => skin(x * edge[i] * f, 1, z * edge[i] * f)));
  const wide = at.reduce((s, r) => s + Math.hypot(r[3][0] - m[0], r[3][2] - m[2]), 0) / N;
  if (wide < 0.15) return null;
  const deep = Math.min(DEEP, 0.36 * wide);
  // under another block there's less, or none
  const open = (p) => { let s = 0; for (const o of others) for (const h of [0.25, 0.8, 1.8, 3.2]) s = Math.max(s, 0.5 + o.inside(p[0], p[1] + h, p[2]) / 0.7); return 1 - Math.min(1, Math.max(0, s)); };
  const base = [], rise = [], idx = [], put = (p, r) => { base.push(...p); rise.push(...r); };
  const top = skin(0, 1, 0), clear = open(top);
  put([top[0], top[1] - 0.06 * (1 - clear), top[2]], [0, deep * clear, 0]);
  for (let i = 0; i < N; i++) {
    const [x, z, a] = way[i], lee = x * wind[0] + z * wind[1], w = wave(a, seed);
    const free = at[i].map(open), len = at[i].map((p, k) => Math.hypot(p[0] - (k ? at[i][k - 1][0] : m[0]), p[2] - (k ? at[i][k - 1][2] : m[2])));
    // a narrow shelf holds no more than a wedge
    const shelf = free.reduce((s, o, k) => s + o * len[k], 0), most = Math.min(deep, 0.3 * shelf);
    const rim = Math.min(1, Math.max(0.12, 0.62 + 0.38 * lee + 0.30 * w + 0.22 * bite(a, seed + 0.4))); // how thick it ends: thin where the wind comes from
    RINGS.forEach((f, k) => {
      const p = at[i][k], o = free[k], h = most * o * (1 + 0.22 * f * lee + 0.10 * f * w) * (1 - (1 - 0.72 * rim) * f ** 3);
      put([p[0], p[1] - 0.06 * (1 - o), p[2]], [0, h, 0]);
      if (k < RINGS.length - 1) return;
      const out = h * (0.24 + 0.16 * lee + 0.10 * w);
      for (const t of LIP) put([p[0], p[1] - 0.06 * (1 - o), p[2]], [x * out * Math.cos(t), h * (0.5 + 0.5 * Math.sin(t)), z * out * Math.cos(t)]);
      const l = Math.min(0.5, 0.22 * wide); // back under it, into the rock
      put([p[0] - x * l, p[1] - 0.5 * l, p[2] - z * l], [0, 0, 0]);
    });
  }
  const R = RINGS.length + LIP.length + 1, few = [];
  for (let i = 0; i < N; i++) {
    const a = 1 + i * R, b = 1 + ((i + 1) % N) * R;
    idx.push(0, b, a);
    for (let k = 0; k < R - 1; k++) idx.push(a + k, b + k, a + k + 1, b + k, b + k + 1, a + k + 1);
    if (i % 2) continue;
    const c = 1 + ((i + 2) % N) * R;
    few.push(0, c + FAR[0], a + FAR[0]);
    for (let k = 0; k < FAR.length - 1; k++) few.push(a + FAR[k], c + FAR[k], a + FAR[k + 1], c + FAR[k], c + FAR[k + 1], a + FAR[k + 1]);
  }
  return { base, rise, idx, few };
}

const OUT = [-0.45, 0, 0.12, 0.3, 0.55, 0.8, 1]; // where the bank's points lie, from inside the rock out to its end
export function bankOf(crag, { ground, normal, wind }) {
  const { x: cx, z: cz } = crag.rock, small = crag.reach < 1.6, N = small ? 18 : 36, foot = [];
  const deep = (x, z) => crag.inside(x, ground(x, z) + 0.05, z);
  const stands = Math.max(...crag.parts.map((p) => p.world(0, 1, 0, p.at(0, 1, 0))[1])) - ground(cx, cz); // m of it out of the snow
  if (stands < 0.25) return null;
  let any = 0;
  for (let i = 0; i < N; i++) {
    const a = i / N * 2 * Math.PI, x = Math.cos(a), z = Math.sin(a), step = crag.reach / 9;
    let r = crag.reach;
    while (r > 0 && deep(cx + x * r, cz + z * r) <= 0) r -= step;
    if (r > 0) { let hi = r + step; for (let k = 0; k < 5; k++) { const mid = (r + hi) / 2; if (deep(cx + x * mid, cz + z * mid) > 0) r = mid; else hi = mid; } any++; }
    foot.push(Math.max(0, r));
  }
  if (any < N / 3) return null; // (up in the air, or all of it in the slope)
  const soft = foot.map((r, i) => 0.4 * r + 0.3 * (foot[(i + 1) % N] + foot[(i + N - 1) % N]));
  const size = Math.min(1, stands / 5), base = [], rise = [], idx = [], nor = [], holds = [], own = [];
  for (let i = 0; i < N; i++) {
    const a = i / N * 2 * Math.PI, x = Math.cos(a), z = Math.sin(a), lee = 0.5 + 0.5 * (x * wind[0] + z * wind[1]), w = wave(a, crag.rock.x * 0.137);
    const high = Math.min(0.3 * stands, 0.16 + 0.42 * size) * (0.55 + 0.45 * lee) * (1 + 0.2 * w), far = Math.min(1.4 * stands, 0.45 + 1.35 * size) * (0.6 + 0.4 * lee) * (1 + 0.15 * w);
    for (const o of OUT) {
      const r = Math.max(0, (o < 0.3 ? foot[i] : Math.max(foot[i], soft[i])) + o * far), px = cx + x * r, pz = cz + z * r, y = ground(px, pz), n = normal(px, pz);
      const d = Math.max(0, -deep(px, pz)), k = Math.max(0, Math.min(1 - d / far, 1 - o)), level = Math.min(1, Math.max(0, (n[1] - 0.7) / 0.16)); // (none on a slope too steep to hold it)
      base.push(px, y - 0.05 * Math.min(1, Math.max(0, (o - 0.55) / 0.45)) - 0.1 * (1 - level), pz); rise.push(0, high * level * k * k, 0); nor.push(...n); holds.push(level > 0); own.push(Math.min(1, k * k * level / 0.45));
    }
  }
  const R = OUT.length, few = [], tri = (a, b, c, to = idx) => { if (holds[a] && holds[b] && holds[c]) to.push(a, b, c); };
  for (let i = 0; i < N; i++) { const a = i * R, b = ((i + 1) % N) * R; for (let k = 0; k < R - 1; k++) { tri(a + k, b + k, a + k + 1); tri(b + k, b + k + 1, a + k + 1); } }
  for (let i = 0; i < N; i += 2) { const a = i * R, b = ((i + 2) % N) * R; for (const [k, l] of [[0, 3], [3, 6]]) { tri(a + k, b + k, a + l, few); tri(b + k, b + l, a + l, few); } }
  return idx.length < 2.4 * N * R ? null : { base, rise, idx, few, nor, own }; // (less than half the way round: a scrap)
}

export function normalsOf(pos, idx) {
  const n = new Float32Array(pos.length);
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t] * 3, idx[t + 1] * 3, idx[t + 2] * 3];
    const ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], vx = pos[c] - pos[a], vy = pos[c + 1] - pos[a + 1], vz = pos[c + 2] - pos[a + 2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx;
    for (const i of [a, b, c]) { n[i] += x; n[i + 1] += y; n[i + 2] += z; }
  }
  for (let i = 0; i < n.length; i += 3) { const l = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1; n[i] /= l; n[i + 1] /= l; n[i + 2] /= l; }
  return n;
}
