// The new riders' joints: from where the body, hands and feet should be, to how every joint turns, the way a person's
// would. Pure JS, no imports: runs in Node tests. Units: metres, radians. Quaternions [x, y, z, w], points [x, y, z].
//
// The figure's own frame: +x where the chest faces, +y up, -z its left. (On a snowboard: +x toes, -z nose.)
//
// createJoints(rest) -> { names, q, p, solve(goal, dt), chain }
//   rest: { name: { parent, at: [x, y, z] } } the skeleton as it stands (pipeline/figure/skeleton.py, read from figure.glb).
//   q, p: Float64Arrays, every joint's turn from rest and its place, both in the figure's frame (4 and 3 numbers a joint)
//   solve(goal, dt): dt since the last one (0: jump there). goal: {
//     pelvis: { p, q }                          place and turn of the hips
//     spine: { bend, lean, twist }              the chest against the hips: forward (+), to its left (+), turned to its left (+)
//     head: { yaw, nod, tilt }                  against the chest: to its left (+), down (+), ear to the left shoulder (+)
//                                               or { look, up }: where the eyes point and which way is up for them, in the figure's frame
//     hands: [left, right] { p, q, elbow, on }  the wrist; the hand's turn from rest; elbow: a direction it would rather point.
//                                               aim: { along, back } in place of q: where the knuckles point, where the back of the hand faces.
//                                               wrist: { roll, bend, side } instead: the hand goes with the forearm, turned so much from easy.
//                                               on: 'shoulder': p and aim are [ahead, up, outwards] from the shoulder and q against the chest
//                                               down: 0..1, how much this hand goes for the snow, past the `over` below
//                                               hold: { p, along, back, by, much }: it has hold of something there: the wrist at p, the knuckles pointing along, the
//                                               back of the hand facing back, all in the figure's frame; much: 0 not yet .. 1 exactly so, whatever else is asked;
//                                               by: m it goes round on its way there and back, so not through a knee
//     shrug: [left, right] { up, fwd }          shoulder raised, brought forward, on top of what reaching does
//     feet: [left, right] { p, q, knee }        the ankle; the boot's turn from rest; knee: a direction it would rather point
//                                               (hands and feet) sure: how much it insists on that direction, 1 if not said (a body thrown about: fall-body.js)
//     fingers: [left, right] { curl: [thumb, index, middle, ring, little], spread }   0 as at rest, 1 a fist, -0.4 stretched; [a, b, c] in place of one: joint by joint, from the knuckle on
//     snow: { p, n, over }                      hands stay this far over the plane through p with normal n
//                                               slides: 0..1, how much of the sliding out over it (snow.slide) there is, 1 if not said (coming out of a fall: fall-body.js)
//     shell: { side, turn, foot(i, by) }        ski boots: the shin tips forward in them, but sideways only `side` degrees and turned under it only
//                                               `turn` [least, most]; past that the ski goes with the leg: foot(i, by) tips it `by` more (rad, to his right +)
//                                               and gives its { p, q }
//     legs: [least, most]                       m from hip joint to ankle: the hips come down (or up) to where both legs reach
//     balance: { over, up, share, side, set }   the hips moved so that the body's weight stands over this point, along up (0..1);
//                                               side: how much of that also sideways, if not all: 0, only ahead and back (x), across they stay where they were asked
//                                               set: 0..1, how much they stay just where they were asked after all; quick: 0..1, how much sooner they come down
//                                               again from where stiff boots held them up (a hand is on its way to something)
//   }
//   mass() -> where the body's weight is
//   chain: what came of it, for tests and for moving the body: { arms, legs: [{ bend, reach, ... }], spine, head }
//
// Elbows and knees: the limb's ends are fixed, so the joint between them can only go round a circle. Every place on that
// circle is priced: how near each joint is to the end of its range, how far from where the joint pointed last time, how
// far from where it was asked to point, whether the elbow is in the ribs. It takes the cheapest, and never moves faster
// round the circle than a person's would.

const D = Math.PI / 180;
// how far a healthy adult's joints go (the usual clinical ranges, degrees), a little in from the ends
export const LIMITS = {
  elbow: [4, 142], knee: [4, 138],
  hipBend: [-18, 122], hipOut: [-28, 48], hipTurn: [-42, 42],      // forward +, out to the side +, knee turned out +
  ankleBend: [-32, 26], ankleRoll: [-20, 20], ankleTurn: [-24, 24], // toes up +, sole tipped, foot turned under the shin
  shoulderOut: [-35, 165], shoulderTurn: [-85, 85],                 // the upper arm turning about itself
  forearmTurn: [-82, 82], wristBend: [-65, 68], wristSide: [-32, 22],
  spineBend: [-24, 72], spineLean: [-34, 34], spineTwist: [-44, 44],
  neckYaw: [-78, 78], neckNod: [-52, 46], neckTilt: [-36, 36],
};

// ---------- small vector and turn maths ----------
export const V = {
  add: (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], sub: (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]],
  mul: (a, k) => [a[0] * k, a[1] * k, a[2] * k], dot: (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2],
  cross: (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]],
  len: (a) => Math.hypot(a[0], a[1], a[2]), mix: (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t],
  unit: (a) => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; },
};
export const Q = {
  id: () => [0, 0, 0, 1],
  mul: (a, b) => [a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
    a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2]],
  inv: (a) => [-a[0], -a[1], -a[2], a[3]],
  axis: (n, a) => { const s = Math.sin(a / 2); return [n[0] * s, n[1] * s, n[2] * s, Math.cos(a / 2)]; },
  rot: (q, v) => {
    const x = 2 * (q[1] * v[2] - q[2] * v[1]), y = 2 * (q[2] * v[0] - q[0] * v[2]), z = 2 * (q[0] * v[1] - q[1] * v[0]);
    return [v[0] + q[3] * x + q[1] * z - q[2] * y, v[1] + q[3] * y + q[2] * x - q[0] * z, v[2] + q[3] * z + q[0] * y - q[1] * x];
  },
  // the smallest turn that brings direction a onto b
  between: (a, b) => {
    const d = V.dot(a, b);
    if (d < -0.99999) { const n = V.unit(V.cross(a, Math.abs(a[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0])); return [n[0], n[1], n[2], 0]; }
    const c = V.cross(a, b), q = [c[0], c[1], c[2], 1 + d], l = Math.hypot(...q); return q.map((x) => x / l);
  },
  mix: (a, b, t) => {
    const d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], s = d < 0 ? -1 : 1, w = Math.acos(Math.min(1, Math.abs(d)));
    const k = w < 1e-4 ? [1 - t, t] : [Math.sin((1 - t) * w) / Math.sin(w), Math.sin(t * w) / Math.sin(w)];
    const q = [0, 1, 2, 3].map((i) => a[i] * k[0] + b[i] * k[1] * s), l = Math.hypot(...q); return q.map((x) => x / l);
  },
  // how far q turns about the axis n, whatever else it does
  about: (q, n) => { const a = 2 * Math.atan2(q[0] * n[0] + q[1] * n[1] + q[2] * n[2], q[3]); return a > Math.PI ? a - 2 * Math.PI : a < -Math.PI ? a + 2 * Math.PI : a; },
  // the turn that takes the pair of directions (a, h) onto (b, k); each pair at right angles
  frame: (a, h, b, k) => { const s = Q.between(a, b), g = Q.rot(s, h); return Q.mul(Q.axis(b, Math.atan2(V.dot(V.cross(g, k), b), V.dot(g, k))), s); },
};
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
// inside its range a joint goes where it is asked; near the end it gives less and less, and never passes it
export function ease(x, [lo, hi], soft = 0.18) {
  const a = lo * D, b = hi * D, m = Math.min((b - a) / 2, soft);
  if (x > b - m) return b - m + m * Math.tanh((x - b + m) / m);
  if (x < a + m) return a + m - m * Math.tanh((a + m - x) / m);
  return x;
}
// the price of an angle: nothing in the middle of the range, rising towards its ends, steep beyond them
function price(x, [lo, hi]) {
  const u = Math.abs(x / D - (lo + hi) / 2) / ((hi - lo) / 2);
  return u <= 0.6 ? 0 : u <= 1 ? (u - 0.6) ** 2 * 2 : 0.32 + (u - 1) * 9;
}

// the small of the back bends most and turns least; the ribs turn most: [joint, share of bend, of lean, of twist]
const SPINE = [['spine1', 0.34, 0.30, 0.08], ['spine2', 0.30, 0.30, 0.14], ['chest1', 0.21, 0.24, 0.34], ['chest2', 0.15, 0.16, 0.44]];
const spineOf = (S = {}) => ({ bend: ease(S.bend || 0, LIMITS.spineBend), lean: ease(S.lean || 0, LIMITS.spineLean), twist: ease(S.twist || 0, LIMITS.spineTwist) });
const spineStep = (turn, S, [, b, l, w]) => Q.mul(turn, Q.mul(Q.axis([0, 1, 0], S.twist * w), Q.mul(Q.axis([1, 0, 0], -S.lean * l), Q.axis([0, 0, 1], -S.bend * b))));
// how the chest is turned, hips and spine given (what solve will do with them)
export const chestOf = (hips, spine) => { const S = spineOf(spine); return SPINE.reduce((t, x) => spineStep(t, S, x), hips); };

export function createJoints(rest) {
  const names = Object.keys(rest), N = Object.fromEntries(names.map((n, i) => [n, i])), at = names.map((n) => rest[n].at);
  const q = new Float64Array(names.length * 4), p = new Float64Array(names.length * 3);
  const A = (n) => at[N[n]], off = (a, b) => V.sub(A(b), A(a));
  const put = (n, turn, place) => { const i = N[n]; q.set(turn, i * 4); p.set(place, i * 3); };
  const turnOf = (n) => Array.from(q.subarray(N[n] * 4, N[n] * 4 + 4)), placeOf = (n) => Array.from(p.subarray(N[n] * 3, N[n] * 3 + 3));
  // hung from its parent, turned by `turn` (in the figure's frame)
  const hang = (n, turn) => { const par = rest[n].parent, place = V.add(placeOf(par), Q.rot(turnOf(par), off(par, n))); put(n, turn, place); return place; };

  // ---------- what the limbs are like at rest ----------
  const SIDES = ['L', 'R'], out = [-1, 1]; // out: the sign of z on that side
  const limb = (a, b, c) => {
    const u = off(a, b), l = off(b, c), L1 = V.len(u), L2 = V.len(l), t = V.unit(u), s = V.unit(l), hinge = V.unit(V.cross(t, s));
    const line = V.unit(V.add(u, l)), pole = V.unit(V.sub(u, V.mul(line, V.dot(u, line)))); // where the middle joint points
    return { L1, L2, t, s, hinge, pole, bend: Math.acos(clamp(V.dot(t, s), -1, 1)) };
  };
  const ARM = SIDES.map((k) => limb('upper' + k, 'fore' + k, 'hand' + k)), LEG = SIDES.map((k) => limb('thigh' + k, 'shin' + k, 'foot' + k));
  const FINGER = ['thumb', 'index', 'middle', 'ring', 'little'];
  const HAND = SIDES.map((k, i) => {
    const along = V.unit(off('hand' + k, 'middle0' + k)), across = V.unit(off('little0' + k, 'index0' + k)), back = V.unit(V.mul(V.cross(along, across), out[i])); // where the back of the hand faces (outwards, arms hanging)
    const side = V.unit(V.cross(back, along));
    return { along, back, side, hinge: FINGER.map((f) => {
      const d = V.unit(off(f + '0' + k, f + '2' + k)), into = f === 'thumb' ? V.unit(V.add(V.mul(back, -0.6), V.sub(off('hand' + k, 'ring0' + k), off('hand' + k, 'thumb0' + k)).map((x) => x * 8))) : V.mul(back, -1);
      return V.unit(V.cross(d, into)); // turning about it brings the finger into the palm
    }) };
  });
  // the lap at one place across it, on a thigh or on the cloth stretched between the two: how far over it the point h is
  // (d, towards the front of the thigh: up, sitting) and which way that is (n)
  const lap = (h, hips, knees, across) => {
    const u = clamp((V.dot(h, across) - V.dot(hips[0], across)) / (V.dot(hips[1], across) - V.dot(hips[0], across)), 0, 1), a = V.mix(hips[0], hips[1], u), k = V.sub(V.mix(knees[0], knees[1], u), a);
    const n = V.unit(V.cross(across, k)); return { n, d: V.dot(V.sub(h, a), n) };
  };
  const HEM = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => {
    const h = A('hem' + i), l = lap(h, [A('thighL'), A('thighR')], [A('shinL'), A('shinR')], [0, 0, 1]);
    // the front three lie on the lap, as far over it as at rest; the ones at the sides follow halfway; the back hangs
    return { rest: h, from: [A('pelvis')[0] + (h[0] - A('pelvis')[0]) * 0.86, A('pelvis')[1] + 0.09, h[2] * 0.86], over: l.d, share: [1, 1, 0.3, 0, 0, 0, 0.3, 1][i] };
  });

  // where round its circle each elbow and knee was, and how fast it was going there
  const was = { arm: [null, null], leg: [null, null], push: [null, null], slid: [null, null], shift: [null, null] }, swing = { arm: [{ v: 0 }, { v: 0 }], leg: [{ v: 0 }, { v: 0 }] };
  const chain = { arms: [{}, {}], legs: [{}, {}], spine: {}, head: {} };

  // a wrist asked to be inside the trunk goes to its surface: an oval round the spine, from the hips to the collar
  function outside(w, chest) {
    const c = placeOf('chest1'), d = Q.rot(Q.inv(chest), V.sub(w, c)); if (d[1] > 0.26 || d[1] < -0.45) return w;
    const x = d[0] - 0.02, far = Math.hypot(x / 0.19, d[2] / 0.24); if (far >= 1) return w;
    const k = 1 / Math.max(far, 0.05), end = far < 0.05 ? [0.21, d[1], 0] : [0.02 + x * k, d[1], d[2] * k];
    const fade = Math.min(1, (0.26 - d[1]) / 0.08, (d[1] + 0.45) / 0.1); return V.add(c, Q.rot(chest, V.mix(d, end, fade)));
  }

  // nor inside a thigh or a shin: a hand asked there rests on it, on the side of its own shoulder, where the arm reaches
  function offLegs(w, shoulder) {
    for (let pass = 0; pass < 3; pass++) for (const l of chain.legs) for (const [a, b] of [[l.hip, l.knee], [l.knee, l.foot]]) {
      const u = V.sub(b, a), c = V.add(a, V.mul(u, clamp(V.dot(V.sub(w, a), u) / V.dot(u, u), 0, 1))), d = V.sub(w, c), far = V.len(d);
      if (far < 0.15) w = V.add(c, V.mul(V.unit(V.add(V.mul(d, 1 / 0.15), V.mul(V.unit(V.sub(shoulder, c)), 1.2 * (1 - far / 0.15)))), 0.15));
    }
    return w;
  }

  // the fingers of a hand beside a leg: turned out along it at the wrist, not through it. hand: as in skim
  const aside = (q, [arm, L], at, fore, h) => {
    const dir = Q.rot(q, h.along), tip = V.add(V.add(at, V.mul(fore, arm)), V.mul(dir, 0.85 * L)); let near = 9, d = null;
    for (const l of chain.legs) for (const [a, b] of [[l.hip, l.knee], [l.knee, l.foot]]) { const u = V.sub(b, a), e = V.sub(tip, V.add(a, V.mul(u, clamp(V.dot(V.sub(tip, a), u) / V.dot(u, u), 0, 1)))), far = V.len(e); if (far < near) { near = far; d = e; } }
    const k = 0.015, in_ = k * Math.log1p(Math.exp((0.14 - near) / k)), x = V.cross(dir, V.mul(d, 1 / Math.max(near, 1e-3))), much = V.len(x); if (in_ < 1e-4 || much < 1e-3) return q;
    return Q.mul(Q.axis(V.mul(x, 1 / much), 0.6 * Math.tanh(in_ * much / (0.85 * L) / 0.6)), q);
  };
  // a hand that comes down to the snow bends back at the wrist and lies along it, its fingers never in it. snow.hand: [from the joint to the wrist, from there to the finger tips], m
  const skim = (bend, s, at, fore, q, h) => {
    const [arm, L] = s.hand, c = V.dot(V.sub(V.add(at, V.mul(fore, arm)), s.p), s.n), A = L * V.dot(Q.rot(q, h.along), s.n), B = -L * V.dot(Q.rot(q, h.back), s.n), far = Math.hypot(A, B), top = Math.atan2(B, A), k = 0.03, over = 0.035; // its tips are c + A cos(bend) + B sin(bend) over it
    const tip = c + A * Math.cos(bend) + B * Math.sin(bend), up = over + k * Math.log1p(Math.exp((tip - over) / k)); if (up - tip < 1e-4 || far < 1e-4) return bend;
    const best = top > 1.05 ? top - 2 * Math.PI : top, to = best + Math.min(Math.max(0, bend - best), Math.acos(clamp((up - c) / far, -1, 1))); // back, as a wrist does over snow, not under
    const flat = clamp((far / L - 0.2) / 0.4, 0, 1) * clamp(Math.abs(top - 1.05) / 0.5, 0, 1); // (a hand on edge to the snow, or palm up: bending it wouldn't lift it)
    return bend + (to - bend) * flat * flat * (3 - 2 * flat);
  };
  // a hand the snow or a leg holds back keeps its arm long: it slides out over the snow (that way: snow.slide, each hand's own) instead of folding the elbow. L: how far from the shoulder it was asked
  const slide = (w, home, L, n, way, all) => { const v = V.sub(w, home), h = V.dot(v, n), flat = V.sub(v, V.mul(n, h)), want = L * L - h * h - V.dot(flat, flat), b = V.dot(flat, way); return want > 0 ? V.mul(way, want / (Math.sqrt(b * b + want) + Math.abs(b) + (b - Math.abs(b)) * all + 1e-6)) : [0, 0, 0]; }; // (all: from under his body, out the whole way)
  // ...and never locks it: the last of an arm's length is given out ever more slowly, down to a bend of 16 degrees
  const round = (w, { by, much, over }, s, { L1, L2 }) => { const r = V.add(w, V.mul(by, 4 * much * (1 - much) + 4 * Math.min(0.3, Math.max(0, V.len(V.sub(w, s)) - 0.98 * (L1 + L2))))); return over ? V.add(r, V.mul(over, 4 * much * (1 - much))) : r; }; // (and while he isn't down to it yet, the arm straight; over: more of it, only on the way)
  const soft = (w, s, { L1, L2 }) => { const at = (deg) => Math.sqrt(L1 * L1 + L2 * L2 + 2 * L1 * L2 * Math.cos(deg * D)), a = at(42), b = at(16), v = V.sub(w, s), far = V.len(v); return far <= a ? w : V.add(s, V.mul(v, (a + (b - a) * Math.tanh((far - a) / (b - a))) / far)); };
  // a hand that goes for the snow (hands[i].down, 0..1): straight down till the fist is on it, or as far as a nearly straight arm gets
  const WRIST = 0.12; // m: the wrist over the snow with the knuckles on it
  const toSnow = (w, from, s, much, { L1, L2 }) => {
    const most = 0.985 * (L1 + L2), v = V.sub(w, from), y = V.dot(v, s.n), flat = V.sub(v, V.mul(s.n, y)), far = V.len(flat), low = Math.max(-0.97 * most, Math.min(y, WRIST - V.dot(V.sub(from, s.p), s.n)));
    const to = y + (low - y) * much, room = Math.sqrt(Math.max(1e-4, most * most - to * to)); return V.add(from, V.add(V.mul(s.n, to), far > room ? V.mul(flat, room / far) : flat));
  };
  const offSnow = (w, s) => { if (!s) return w; const d = s.over - V.dot(V.sub(w, s.p), s.n), k = s.soft ?? 0.13; return d < -k ? w : V.add(w, V.mul(s.n, d > k ? d : (d + k) ** 2 / (4 * k))); };

  // ends a and c, lengths known: the middle joint at angle g round the line between them, from direction r0
  function circle(a, c, L1, L2, lim) {
    let d = V.sub(c, a), far = V.len(d); const u = V.unit(d);
    const reach = (deg) => Math.sqrt(L1 * L1 + L2 * L2 + 2 * L1 * L2 * Math.cos(deg * D)), l = clamp(far, reach(lim[1]), reach(lim[0]));
    const x = (L1 * L1 - L2 * L2 + l * l) / (2 * l), h = Math.sqrt(Math.max(1e-9, L1 * L1 - x * x));
    const n = Math.abs(u[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], e1 = V.unit(V.sub(n, V.mul(u, V.dot(n, u)))), e2 = V.cross(u, e1);
    const end = V.add(a, V.mul(u, l));
    return { u, l, h, end, short: far - l, bend: Math.PI - Math.acos(clamp((L1 * L1 + L2 * L2 - l * l) / (2 * L1 * L2), -1, 1)),
      dir: (g) => V.add(V.mul(e1, Math.cos(g)), V.mul(e2, Math.sin(g))), mid: (dir) => V.add(a, V.add(V.mul(u, x), V.mul(dir, h))) };
  }
  // the cheapest place on the circle: a look all the way round, then closer at the best
  function cheapest(C, cost, last, dt, speed, turn) {
    let best = Infinity, g = 0; const n = last && dt > 0 ? 18 : 32, st = 2 * Math.PI / n, from = last ? Math.atan2(V.dot(last, C.dir(Math.PI / 2)), V.dot(last, C.dir(0))) : 0;
    const total = (a) => { const dir = C.dir(a); let c = cost(dir); if (last && dt > 0) c += 0.35 * (1 - V.dot(dir, last)); return c; };
    for (let i = 0; i < n; i++) { const c = total(from + i * st); if (c < best) { best = c; g = from + i * st; } }
    for (let w = st / 2; w > 0.004; w /= 2) for (const s of [-1, 1]) { const c = total(g + s * w); if (c < best) { best = c; g += s * w; break; } }
    if (last && dt > 0) { // it has weight: gathers way and loses it, and swings round no faster than a person's elbow
      let d = from - g; d -= 2 * Math.PI * Math.round(d / (2 * Math.PI)); const w = 26, e = Math.exp(-w * dt), b = turn.v + w * d, to = (d + b * dt) * e - d;
      turn.v = clamp((turn.v - w * b * dt) * e, -speed, speed); g = from + clamp(to, -speed * dt, speed * dt);
    } else turn.v = 0;
    return C.dir(g);
  }

  // what each part of a body weighs, of the whole, and where along it that weight sits (Winter's tables)
  const PARTS = [['pelvis', 'chest1', 0.497, 0.5], ['neck', 'head', 0.081, 1.4], ...SIDES.flatMap((k) => [['upper' + k, 'fore' + k, 0.028, 0.44], ['fore' + k, 'hand' + k, 0.022, 0.68],
    ['thigh' + k, 'shin' + k, 0.1, 0.43], ['shin' + k, 'foot' + k, 0.0465, 0.43], ['foot' + k, 'toe' + k, 0.0145, 0.4]])];
  function mass() {
    let m = [0, 0, 0], all = 0;
    for (const [a, b, w, t] of PARTS) { m = V.add(m, V.mul(V.mix(placeOf(a), placeOf(b), t), w)); all += w; }
    return V.mul(m, 1 / all);
  }
  // the hips go where the weight needs them; how far, kept from one frame to the next, so it takes one step a frame
  // and where a boot lets the shin come no further forward (goal.boots, degrees for each foot), the hips come up instead
  let shift = [0, 0, 0], lift = 0;
  // the hips held where both legs reach (goal.legs: the least and the most from hip joint to ankle, m): brought down to the longer one, up off the shorter
  function within(at, { legs, feet, pelvis }) {
    if (!legs) return at;
    let top = Infinity, floor = -Infinity;
    SIDES.forEach((k, i) => {
      const o = Q.rot(pelvis.q || Q.id(), off('pelvis', 'thigh' + k)), h = V.add(at, o), f = feet[i].p, across = (h[0] - f[0]) ** 2 + (h[2] - f[2]) ** 2;
      top = Math.min(top, f[1] + Math.sqrt(Math.max(0.01, legs[1] ** 2 - across)) - o[1]); if (across < legs[0] ** 2) floor = Math.max(floor, f[1] + Math.sqrt(legs[0] ** 2 - across) - o[1]);
    });
    const k = 0.03, d = at[1] - top, y = d > k ? top : d < -k ? at[1] : at[1] - (d + k) ** 2 / (4 * k); // (eased into, over 3 cm)
    return [at[0], Math.max(Math.min(y, top), Math.min(floor, top)), at[2]];
  }
  function solve(goal, dt = 0) {
    const b = goal.balance, soon = 1 - Math.exp(-dt * 14 * (1 + (b?.quick || 0))); if (!b) { shift = [0, 0, 0]; lift = 0; return body(goal, dt); }
    const moved = () => ({ ...goal, pelvis: { ...goal.pelvis, p: within(V.add(V.add(goal.pelvis.p, shift), [0, lift, 0]), goal) } }), up = V.unit(b.up || [0, 1, 0]);
    if (!(dt > 0)) shift = [0, 0, 0], lift = 0;
    for (let i = dt > 0 ? 1 : 8; i > 0; i--) {
      body(moved(), i > 1 ? 0 : dt);
      let d = V.sub(b.over, mass()); d = V.mul(V.sub(d, V.mul(up, V.dot(d, up))), (b.share ?? 1) * (dt > 0 ? soon : 1)); // only across, never up or down
      if (b.set) d = V.mix(d, V.mul(shift, -(dt > 0 ? soon : 1)), b.set);
      if (b.side !== undefined) for (const i of [1, 2]) d[i] = b.side * d[i] - (1 - b.side) * shift[i] * (dt > 0 ? 1 - Math.exp(-dt * 14) : 1);
      shift = V.add(shift, d); const l = V.len(shift); if (l > 0.3) shift = V.mul(shift, 0.3 / l);
      if (goal.boots) { const over = Math.max(0, ...chain.legs.map((g, i) => g.ankle.bend / D - goal.boots[i])); lift = clamp(lift + (over - 40 * lift) / 200 * (1 + 4 * (b.quick || 0)) * (dt > 0 ? 1 - Math.exp(-dt * 14) : 0.8), 0, 0.16); }
    }
    if (!(dt > 0)) body(moved(), 0);
  }

  // eyes along `look`, their up as near `up` as can be: the neck's three angles against the chest
  function gaze({ look, up }, chest) {
    const x = Q.rot(Q.inv(chest), V.unit(look)), u = Q.rot(Q.inv(chest), up), y = V.unit(V.sub(u, V.mul(x, V.dot(u, x)))), z = V.cross(x, y);
    return { tilt: Math.asin(clamp(z[1], -1, 1)), yaw: Math.atan2(z[0], z[2]), nod: Math.atan2(-x[1], y[1]) };
  }

  // the hand's turn when the knuckles point along and the back of the hand faces back
  function aimed({ along, back }, i, inside) {
    const o = inside ? out[i] : 1, a = V.unit([along[0], along[1], along[2] * o]), b = [back[0], back[1], back[2] * o], h = HAND[i];
    const q = Q.frame(h.along, h.back, a, V.unit(V.sub(b, V.mul(a, V.dot(a, b))))); return inside ? Q.mul(inside, q) : q;
  }
  function body(goal, dt) {
    if (!(dt > 0)) was.arm = [null, null], was.leg = [null, null], was.push = [null, null], was.slid = [null, null];
    // ---------- hips and spine ----------
    const hips = goal.pelvis.q || Q.id(); put('pelvis', hips, goal.pelvis.p);
    const S = chain.spine = spineOf(goal.spine); let chest = hips;
    for (const x of SPINE) hang(x[0], chest = spineStep(chest, S, x));
    // ---------- neck and head ----------
    const H = goal.head?.look ? gaze(goal.head, chest) : goal.head || {}, yaw = ease(H.yaw || 0, LIMITS.neckYaw), nod = ease(H.nod || 0, LIMITS.neckNod), tilt = ease(H.tilt || 0, LIMITS.neckTilt);
    chain.head = { yaw, nod, tilt };
    const headTurn = (k, kn) => Q.mul(Q.axis([0, 1, 0], yaw * k), Q.mul(Q.axis([1, 0, 0], -tilt * k), Q.axis([0, 0, 1], -nod * kn)));
    hang('neck', Q.mul(chest, headTurn(0.42, 0.5))); hang('head', Q.mul(chest, headTurn(1, 1)));
    // the collar and hood go a little way with the head
    hang('hood', Q.mul(chest, headTurn(0.12, 0.2))); hang('cordL', chest); hang('cordR', chest);

    // ---------- legs ----------
    for (let i = 0; i < 2; i++) {
      const k = SIDES[i], o = out[i], R = LEG[i], want = goal.feet[i], shell = goal.shell, inH = Q.inv(hips);
      const h = V.add(goal.pelvis.p, Q.rot(hips, off('pelvis', 'thigh' + k))); let fq = want.q || Q.id(), C = circle(h, want.p, R.L1, R.L2, LIMITS.knee), by = 0;
      const wish = V.unit(want.knee || Q.rot(fq, [1, 0, 0.22 * o]));
      const parts = (dir) => {
        const n = C.mid(dir), t = V.unit(V.sub(n, h)), s = V.unit(V.sub(C.end, n)), hinge = V.unit(V.cross(t, s));
        const tq = Q.frame(R.t, R.hinge, t, hinge), sq = Q.frame(R.s, R.hinge, s, hinge), swing = Q.mul(hips, Q.between(R.t, Q.rot(inH, t)));
        return { n, t, s, tq, sq, swing, own: -Q.about(Q.mul(Q.inv(swing), tq), R.t) * o };
      };
      const ankle = (a) => { // the boot against the shin
        const rel = Q.mul(Q.inv(fq), a.sq), tw = Q.about(rel, R.s), r = Q.mul(rel, Q.axis(R.s, -tw));
        return { turn: tw * o, bend: Q.about(r, [0, 0, -1]), roll: Q.about(r, [1, 0, 0]) * o };
      };
      // a ski boot: what the shin leans out of it sideways, past a few degrees, the ski takes up (upright: the shin square to the sole)
      const upright = Math.atan2(R.s[2], -R.s[1]), aside = (dir) => ankle(parts(dir)).roll * o - upright, stiff = (dir) => {
        for (let n = 0; n < 3; n++) { const all = aside(dir) + by, most = shell.side * D; by = all - most * Math.tanh(all / most); const f = shell.foot(i, by); fq = f.q; C = circle(h, f.p, R.L1, R.L2, LIMITS.knee); }
      };
      if (shell && was.leg[i]) stiff(was.leg[i]);
      const cost = (dir) => {
        const a = parts(dir), t = Q.rot(inH, a.t), an = ankle(a); if (shell) an.roll += by * o;
        return price(Math.asin(clamp(t[2] * o, -1, 1)), LIMITS.hipOut) + price(Math.atan2(t[0], -t[1]), LIMITS.hipBend) + price(a.own, LIMITS.hipTurn)
          + price(an.turn, shell ? shell.turn : LIMITS.ankleTurn) + 0.7 * price(an.roll, LIMITS.ankleRoll) + 0.9 * (want.sure ?? 1) * (1 - V.dot(dir, wish));
      };
      const dir = cheapest(C, cost, was.leg[i], dt, 9, swing.leg[i]); if (shell) stiff(dir); const a = parts(dir), an = ankle(a); was.leg[i] = dir;
      put('thigh' + k, a.swing, h); put('thighTwist' + k, Q.mix(a.swing, a.tq, 0.6), V.mix(h, a.n, 0.5));
      put('knee' + k, Q.mix(a.tq, a.sq, 0.5), a.n); put('shin' + k, a.sq, a.n);
      put('shinTwist' + k, Q.mul(a.sq, Q.axis(R.s, -an.turn * o * 0.5)), V.mix(a.n, C.end, 0.5)); put('foot' + k, fq, C.end); hang('toe' + k, fq);
      const t = Q.rot(inH, a.t);
      chain.legs[i] = { bend: C.bend, short: C.short, hip: h, knee: a.n, foot: C.end, own: a.own, hipBend: Math.atan2(t[0], -t[1]), hipOut: Math.asin(clamp(t[2] * o, -1, 1)), ankle: an };
      for (let n = 0; n < 4; n++) hang(`cuff${k}${n}`, Q.mix(a.sq, fq, 0.25));
    }
    // ---------- arms ----------
    for (let i = 0; i < 2; i++) {
      const k = SIDES[i], o = out[i], R = ARM[i], want = goal.hands[i], own = want.on === 'shoulder', hq0 = want.aim ? aimed(want.aim, i, own ? chest : null) : own ? Q.mul(chest, want.q || Q.id()) : want.q || chest, inC = Q.inv(chest);
      // the shoulder goes with the arm: up as the hand rises past it, forward as it reaches across or ahead
      const sh = goal.shrug?.[i] || {}, home = V.add(placeOf('chest2'), Q.rot(chest, off('chest2', 'upper' + k)));
      const asked = own ? V.add(home, Q.rot(chest, [want.p[0], want.p[1], want.p[2] * o])) : want.p, push = V.sub(offLegs(outside(asked, chest), home), asked);
      was.push[i] = was.push[i] && own ? V.mix(push, was.push[i], Math.exp(-13 * dt)) : push; // it slides over a knee, it doesn't hop
      const near = want.down > 0 ? toSnow(offSnow(V.add(asked, was.push[i]), { ...goal.snow, over: goal.snow.over * (1 - want.down) + WRIST * want.down, soft: 0.13 - 0.10 * want.down }), home, goal.snow, want.down, R) : offSnow(V.add(asked, was.push[i]), goal.snow), held = V.len(V.sub(near, asked)), from = V.add(home, was.shift[i] || [0, 0, 0]), far = own && goal.snow?.slide ? V.mul(slide(near, from, V.len(V.sub(asked, home)) + 0.13 * Math.tanh(held / 0.05), goal.snow.n, goal.snow.slide[i], 0.97 * goal.snow.deep[i] ** 6 * Math.tanh(held / 0.05)), goal.snow.slides ?? 1) : null; was.slid[i] = far && was.slid[i] ? V.mix(far, was.slid[i], Math.exp(-(9 + 24 * goal.snow.deep[i] ** 6) * dt)) : far; // (deep in a turn at once: the ground can come up at him in a tenth of a second)
      const hold = want.hold?.much > 0 ? want.hold : null, loose = far ? V.add(near, was.slid[i]) : near, wp = hold ? round(V.mix(loose, hold.p, hold.much), hold, from, R) : loose, to = V.mul(Q.rot(inC, V.sub(wp, home)), 1 / (R.L1 + R.L2));
      const lift = clamp(0.42 * Math.max(0, to[1] + 0.35) + (sh.up || 0), -0.12, 0.62), fwd = clamp(0.30 * (to[0] - 0.2) + 0.22 * Math.max(0, -to[2] * o) + (sh.fwd || 0), -0.35, 0.5);
      const cq = Q.mul(chest, Q.mul(Q.axis([1, 0, 0], lift * -o), Q.axis([0, 1, 0], fwd * o)));
      hang('clav' + k, cq);
      const s = V.add(placeOf('clav' + k), Q.rot(cq, off('clav' + k, 'upper' + k)));
      was.shift[i] = V.sub(s, home); // (the shoulder goes some way with the hand: the arm is measured from there)
      const easy = own && goal.snow?.slide ? V.mix(wp, soft(wp, s, R), goal.snow.slides ?? 1) : wp, C = circle(s, hold ? V.mix(easy, wp, hold.much) : easy, R.L1, R.L2, LIMITS.elbow), ribs = placeOf('chest1'), up = Q.rot(chest, [0, 1, 0]);
      const wish = want.elbow ? V.unit(want.elbow) : null, down = V.unit(V.add(Q.rot(chest, R.pole), [0, -0.3, 0]));
      const parts = (dir) => {
        const e = C.mid(dir), t = V.unit(V.sub(e, s)), f = V.unit(V.sub(C.end, e)), hinge = V.unit(V.cross(t, f));
        const uq = Q.frame(R.t, R.hinge, t, hinge), fq = Q.frame(R.s, R.hinge, f, hinge);
        const swing = Q.mul(chest, Q.between(R.t, Q.rot(inC, t))); // pointed there with no turn of its own
        return { e, t, f, uq, fq, swing, own: Q.about(Q.mul(Q.inv(swing), uq), R.t) * o };
      };
      const gripped = hold && aimed(hold, i, null), against = (a, hq) => { const rel = Q.mul(Q.inv(a.fq), hq), h = HAND[i], roll = Q.about(rel, R.s), w = Q.mul(Q.axis(R.s, -roll), rel); return { roll, bend: Q.about(w, h.side), side: Q.about(w, h.back) * o, h }; };
      const free = want.wrist, h0 = HAND[i];
      const hung = free ? (a) => { let r = (free.roll || 0) * o;
        if (free.palm) { // the forearm turned till the palm looks there, as far as one turns with ease
          const x = Q.rot(a.fq, R.s), p = V.mul(Q.rot(a.fq, h0.back), -1), t = V.sub(free.palm, V.mul(x, V.dot(free.palm, x))), far = V.len(t), q = V.sub(p, V.mul(x, V.dot(p, x))), g = Math.atan2(V.dot(V.cross(q, t), x), V.dot(q, t)), sure = clamp((far - 0.15) / 0.5, 0, 1) * clamp((Math.PI - Math.abs(g)) / 0.7, 0, 1);
          r += (1.2 * Math.tanh(g / 1.2) - r) * sure * (free.much ?? 1); }
        return { roll: r, bend: free.bend || 0, side: free.side || 0, h: h0 }; } : (a) => { // the hand against the forearm: turned about it, bent at the wrist, tipped to a side
        return against(a, hq0);
      };
      const wrist = hold ? (a) => { const x = hung(a), y = against(a, gripped), k = hold.much; return { roll: x.roll + (y.roll - x.roll) * k, bend: x.bend + (y.bend - x.bend) * k, side: x.side + (y.side - x.side) * k, h: h0 }; } : hung;
      const cost = (dir) => {
        const a = parts(dir), w = wrist(a), side = Q.rot(inC, a.t);
        // (a hand turned as no wrist could: given up below, so not worth an elbow in the ribs)
        let c = price(a.own, LIMITS.shoulderTurn) + Math.min(1.5, 0.8 * price(w.roll * o, LIMITS.forearmTurn) + 0.7 * price(w.bend, LIMITS.wristBend) + 0.7 * price(w.side, LIMITS.wristSide));
        c += price(Math.asin(clamp(side[2] * o, -1, 1)), [-42, 100]) * 0.8;               // the upper arm across the chest
        c += Math.max(0, -side[0] - 0.55) * 4;                                               // or straight back
        const d = V.sub(a.e, ribs), h = clamp(V.dot(d, up), -0.2, 0.2), r = V.len(V.sub(d, V.mul(up, h))); c += Math.max(0, 0.22 - r) * 60; // the elbow in the ribs
        c += (wish ? 0.55 * (want.sure ?? 1) * (1 - V.dot(dir, wish)) : 0) + 0.22 * (1 - V.dot(dir, down));   // asked for, and hanging as arms do
        return c;
      };
      const dir = cheapest(C, cost, was.arm[i], dt, 11, swing.arm[i]), a = parts(dir); was.arm[i] = dir;
      put('upper' + k, a.swing, s); put('upTwist' + k, Q.mix(a.swing, a.uq, 0.6), V.mix(s, a.e, 0.5));
      put('elbow' + k, Q.mix(a.uq, a.fq, 0.5), a.e); put('fore' + k, a.fq, a.e);
      const w = wrist(a), roll = ease(w.roll * o, LIMITS.forearmTurn) * o, ws = ease(w.side, LIMITS.wristSide) * o;
      const over = goal.snow?.hand ? skim(w.bend, goal.snow, C.end, a.f, Q.mul(Q.mul(a.fq, Q.axis(R.s, roll)), Q.axis(w.h.back, ws)), w.h) : w.bend, wb = ease(hold ? over + (w.bend - over) * hold.much : over, LIMITS.wristBend); // (what has hold of something doesn't mind the snow, nor his legs)
      const rolled = Q.mul(a.fq, Q.axis(R.s, roll)), bent = Q.mul(rolled, Q.mul(Q.axis(w.h.back, ws), Q.axis(w.h.side, wb))), beside = goal.snow?.hand ? aside(bent, goal.snow.hand, C.end, a.f, w.h) : bent, hq = hold ? Q.mix(beside, bent, hold.much) : beside;
      put('foreTwist' + k, Q.mul(a.fq, Q.axis(R.s, roll * 0.6)), V.mix(a.e, C.end, 0.55)); put('hand' + k, hq, C.end);
      chain.arms[i] = { bend: C.bend, short: C.short, own: a.own, roll: roll * o, wristBend: wb, wristSide: ws * o, elbow: a.e, shoulder: s, hand: C.end };
      const F = goal.fingers?.[i] || {}, curl = F.curl || [0, 0, 0, 0, 0], open = F.spread || 0;
      FINGER.forEach((f, j) => {
        const c = curl[j], full = f === 'thumb' ? [0.35, 0.55, 0.7] : [1.15, 1.45, 0.95]; let fq = hq;
        if (f !== 'thumb') fq = Q.mul(fq, Q.axis(w.h.back, open * 0.16 * (2.2 - j) * o));
        for (let n = 0; n < 3; n++) { fq = Q.mul(fq, Q.axis(w.h.hinge[j], clamp(c.length ? c[n] : c, -0.45, 1.1) * full[n])); hang(f + n + k, fq); }
      });
    }

    // ---------- the jacket's edge: hangs from the hips, and lies on the lap as the thighs come up ----------
    const hp = chain.legs.map((l) => l.hip), kn = chain.legs.map((l) => l.knee), across = Q.rot(hips, [0, 0, 1]);
    const puff = 0.03 * clamp(((chain.legs[0].hipBend + chain.legs[1].hipBend) / 2 - 0.45) / 0.5, 0, 1); // folded, trousers and lining take more room
    for (let i = 0; i < 8; i++) {
      const from = V.add(placeOf('pelvis'), Q.rot(hips, V.sub(HEM[i].from, A('pelvis')))), r = V.sub(HEM[i].rest, HEM[i].from), L = V.len(r);
      let h = V.add(from, Q.rot(hips, r));
      const hung = h; for (let pass = 0; pass < 8; pass++) {
        const l = lap(h, hp, kn, across), short = HEM[i].over + puff - l.d; if (short < 1e-3) break;
        h = V.add(from, V.mul(V.unit(V.sub(V.add(h, V.mul(l.n, short)), from)), L));
      }
      h = V.add(from, V.mul(V.unit(V.sub(V.mix(hung, h, HEM[i].share), from)), L));
      put('hem' + i, Q.mul(Q.between(Q.rot(hips, V.unit(r)), V.unit(V.sub(h, from))), hips), h);
    }
  }
  return { names, index: N, at, q, p, solve, mass, chain, turnOf, placeOf, LEG, ARM };
}
