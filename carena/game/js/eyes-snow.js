// Through his own eyes the front half of the board fills the middle of the picture, and there you see how it goes through the snow (Carena, eyes.js):
// the snow opens where the edge goes in, just behind the nose, is pushed up against it and over its rim, and crumbs and a little powder fly off it.
// From behind none of this can be seen, so it is only there in the Eyes view. The cut itself is dig.js; here is where it runs. No imports of three: tested.
//
// openings(edge, ground, way, [tip, tail]) -> [points as dig-place.js has them, from the board's middle to the foremost place where it is in the snow, and the end of the cut] or null: nowhere in it
//   edge(a, side): the rim of its base, a m ahead of its middle, side -1 left, 1 right of the way he goes -> { x, y, z }; ground(x, z): m; way: { x, z } he goes; tip, tail: m from the middle to its ends
//   The cut is what the board is in now and what it has just swept: sliding sideways it is wider than the board, open on the side it comes from.
// createEyesSnow({ ground, softAt, tracks, crumbs, outline }) -> { update(state, dt, rider, near), reset() }
//   crumbs: hoof-snow.js, for what flies; outline(s) -> { half, up }: half the board's width s m from its tip, and how high its base stands there over its middle's
//   near: how much nearer to the eye than it is his gear counts (eyes.js `raise`), and so must the snow round it
import { LIP_REACH, RAGGED } from './dig-place.js';
import { PRESS, bent } from './nose-turn.js';

export const BOW = {
  rows: 7, step: 0.03,        // points along it (dig-place.js AHEAD: no more fit); m between the places looked at on the board
  out: 0.6, rim: 0.8,         // where in the cut (0 its middle, 1 its wall) the board comes out of the snow, and where a rim of it is that is down in it
  tight: [0.97, 0.18],        // where both are at its front end, close to the wall, or it would show as a crack beside the nose; m till it is as open as that
  floor: [1.65, 0.016],       // the cut is this much deeper than the rim: times, and m (its floor is uneven, dig.js: never over the board)
  opens: 0.015,               // m from its front end till it is as deep as that
  heap: [0.012, 0.24, 0.045], // m: how high the snow stands against it: at least, for every m it is down, at most
  grows: 0.28,                // m from the front end of the cut till it stands as high as that
  lip: [0.04, 0.8],           // m: how wide that is: at least, and for every m it is high
  rag: 1.15, end: 0.005,      // how ragged; m ahead of the board the cut ends
  crumbs: 9000, dust: 520,    // a second at the most
};
const clamp = (x, a, b) => Math.min(b, Math.max(a, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function openings(edge, ground, way, [tip, tail]) {
  const L0 = edge(0, -1), R0 = edge(0, 1), cx = (L0.x + R0.x) / 2, cz = (L0.z + R0.z) / 2, sx = -way.z, sz = way.x, in_ = []; // (in_: where the board is in the snow, m ahead and to the right of its middle, how deep, where in the cut)
  for (let a = tip - 0.004; a > -tail; a -= BOW.step) {
    const L = edge(a, -1), R = edge(a, 1), dL = ground(L.x, L.z) - L.y, dR = ground(R.x, R.z) - R.y, D = Math.max(dL, dR); if (D < 0.003) continue;
    const k = Math.min(dL, dR) < 0 ? D / Math.abs(dR - dL) : 1, deep = dR >= dL ? R : L, other = dR >= dL ? L : R; // (k: from its deeper rim, how much of the way across is down)
    for (const part of [0, 1 / 3, 2 / 3, 1]) { const f = k * part, down = k < 1 ? D * (1 - part) : D + (Math.min(dL, dR) - D) * part, where = k < 1 && part === 1 ? BOW.out : BOW.rim; // (across it too: sliding sideways that is the way it goes)
      const x = deep.x + (other.x - deep.x) * f - cx, z = deep.z + (other.z - deep.z) * f - cz; in_.push({ t: x * way.x + z * way.z, u: x * sx + z * sz, down, where, a, side: deep === R ? 1 : -1 }); }
  }
  if (!in_.length) return null;
  const front = Math.max(...in_.map((p) => p.t)); if (front < 0.06) return null;
  const out = [];
  for (let i = 0; i < BOW.rows; i++) {
    const t = front * (1 - (1 - i / (BOW.rows - 1)) ** 1.9), gone = in_.filter((p) => p.t >= t - 0.025), open = smooth(0, BOW.tight[1], front - t), where = (p) => BOW.tight[0] + (p.where - BOW.tight[0]) * open, here = gone.filter((p) => p.t < t + 0.03), now = here.length ? here : gone; // (what has been through here by now, and what is here)
    const by = (list, sign) => list.reduce((m, p) => (sign * p.u > sign * m.u ? p : m)), r = by(gone, 1), l = by(gone, -1), D = Math.max(...gone.map((p) => p.down)), half = Math.max(0.025, (r.u - l.u) / (where(r) + where(l))), u = r.u - where(r) * half;
    const nr = by(now, 1), nl = by(now, -1), swept = 1 - clamp((nr.u - nl.u) / Math.max(1e-3, r.u - l.u), 0, 1), most = Math.max(nr.down, nl.down, 1e-3), side = nr.down >= nl.down ? 1 : -1;
    const high = (p) => (p.where === BOW.out ? 0 : Math.min(BOW.heap[2], BOW.heap[0] + BOW.heap[1] * p.down)) * smooth(0.03, BOW.grows, front - t), left = high(l), right = high(r), lip = BOW.lip[0] + BOW.lip[1] * Math.max(left, right); // (none where the board comes out of the snow: it would stand up through it)
    out.push({ x: cx + way.x * t + sx * u, z: cz + way.z * t + sz * u, sx, sz, half, depth: (D * BOW.floor[0] + BOW.floor[1]) * smooth(-0.03, BOW.opens, front - t), left, right, tilt: side * (1 - Math.min(nr.down, nl.down) / most) * (1 - swept), rag: BOW.rag * (0.2 + 0.8 * open), lip, scrape: swept, apart: 0, reach: RAGGED * half + LIP_REACH * lip });
  }
  const z = out[out.length - 1]; // (the end, just ahead of it, at no depth)
  Object.assign(z, { x: z.x + way.x * BOW.end, z: z.z + way.z * BOW.end, depth: 0, left: 0, right: 0, half: Math.max(0.03, z.half) }); z.reach = RAGGED * z.half + LIP_REACH * z.lip;
  return Object.assign(out, { in_ });
}

export function createEyesSnow({ ground, softAt = () => 1, tracks, crumbs, outline, long: [tip, tail] }) {
  let owed = [0, 0], seed = 11; const r01 = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  function update(s, dt, rider, near) {
    crumbs.update(dt, s.velocity); crumbs.object3d.material.polygonOffsetUnits = -near * 2 ** 24;
    const board = rider.object3d.getObjectByName('board'), v = s.velocity, vh = Math.hypot(v.x, v.z);
    if (!board || rider.placeSkis || s.airborne || rider.thrown) return;
    board.updateWorldMatrix(true, false);
    const { on = 0, onEnd: end = 1 } = rider.ride?.now ?? {}; // (on its nose or tail, that end is bent back: nose-turn.js)
    const M = board.matrixWorld.elements, hx = Math.sin(s.heading), hz = -Math.cos(s.heading), ahead = hx * v.x + hz * v.z < 0 ? -1 : 1, way = vh > 0.5 ? { x: v.x / vh, z: v.z / vh } : { x: hx, z: hz }; // (backwards its tail goes first)
    const edge = (a, side) => { const { half, up: flat } = outline(tip - a * ahead), up = flat + (on > 0 && a * ahead * end > 0 ? on * PRESS.pitch * bent(Math.abs(a)) : 0), x = half * side * ahead, z = -a * ahead; return { x: M[0] * x + M[4] * up + M[8] * z + M[12], y: M[1] * x + M[5] * up + M[9] * z + M[13], z: M[2] * x + M[6] * up + M[10] * z + M[14] }; };
    const rows = openings(edge, ground, way, ahead > 0 ? [tip, tail] : [tail, tip]);
    if (!rows) return;
    tracks.ahead(rows, near);
    // what flies: off the rim that is down in it, most of it where it goes in; it goes along with the board for a moment and is left behind
    const rims = rows.in_.filter((p) => p.down > 0 && p.t > -0.25), D = Math.max(...rims.map((p) => p.down)), loose = 0.35 + 0.65 * Math.min(1, softAt(s.position.x, s.position.z)), force = smooth(2, 15, vh) * loose, much = 0.25 + 0.75 * smooth(0, 0.09, D);
    owed[0] += BOW.crumbs * force * much * dt; owed[1] += BOW.dust * force * much * dt;
    for (const kind of [0, 1]) for (; owed[kind] >= 1; owed[kind]--) {
      const p = rims[Math.floor((r01() < 0.45 ? 0.25 * r01() : r01()) * rims.length)], P = edge(p.a, p.side), Q = edge(p.a, -p.side), w = Math.hypot(P.x - Q.x, P.z - Q.z) || 1, ox = (P.x - Q.x) / w, oz = (P.z - Q.z) / w; // (rims: from its front end back; ox, oz: away from the board)
      const out = 0.01 + 0.03 * r01(), on = BOW.step * r01(), x = P.x + ox * out - way.x * on, z = P.z + oz * out - way.z * on, push = !kind && r01() < 0.35 ? -0.8 * r01() : 0.15 + 1.6 * r01() ** 1.6; // (a third of it comes in over the board)
      const up = (0.4 + 1.9 * r01() ** 1.5) * (0.5 + 0.5 * force) * (kind ? 0.6 : 1), carry = kind ? 0.72 + 0.16 * r01() : 0.76 + 0.22 * r01(), ago = r01() * dt;
      crumbs.bit(x - v.x * ago, ground(x, z) + 0.015, z - v.z * ago, v.x * carry + ox * push, v.y * carry + up, v.z * carry + oz * push, kind ? 0.25 + 0.3 * r01() : 0.14 + 0.32 * r01(), kind, kind ? 0.07 + 0.13 * r01() : 0.0035 + 0.005 * r01() + 0.011 * r01() ** 6, kind ? 0.3 + 0.25 * r01() : 1);
    }
  }
  return { update, reset() { owed = [0, 0]; crumbs.reset(); } };
}
