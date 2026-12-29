// A fall: the rider's body with weight, thrown about by what he hit, the slope and the snow, and getting up again.
// Pure JS: runs in Node tests. Resort-agnostic. The world's metres; +y up. Points [x, y, z], turns [x, y, z, w].
//
// createFallBody({ joints, feet, ground, normal, rocks, gravity, seed }) -> { start, step, rise, stop, goal, on, phase, ... }
//   joints   figure-joints.js: the body as it stands at the hit, and how long each part of it is
//   feet     where his boots are on the board, in the figure's frame: [{ p, q }, { p, q }] (figure-poses.js FEET, moved as the board's are)
//   skis     a skier, in place of feet: { ankle: [x, y, z] from the middle of a ski's base to his ankle, pole: m from the fist to the tip }
//   ground, normal   (x, z) -> the snow's height, { x, y, z }
//   rocks    (x, z) -> the blocks near there, each with inside(x, y, z) (crag-hits.js), or a tree's branches: soft, they give and throw him back (tree-push.js around)
//   gravity  the ride's own pull
//   start({ p, q, v, w, grabs, skis, poles, hard })   p, q: the figure's frame in the world at that moment, v: his speed; w: how fast he turns (a trick cut
//                        short), grabs: how much more the snow holds the board at first (landing across). A skier's: skis [{ p, q }], poles [{ dir }] in that
//                        frame, hard: they come off (if not said: faster than LOOSE)
//   step(dt)             any dt: slow motion is a small one
//   rise({ x, z })       he has come to rest (phase 'lie'): get up, there
//   frame { p, q }       the board, and the figure's frame with it; goal(): for figure-joints.js solve(), in that frame
//   phase    'thrown' -> 'lie' -> 'rise' -> 'up' (standing on the board: the ride has him again, stop() it)
//   nose     the way the board points;  rising: 0..1, how far he has got up
//   sow(n)   the next falls' small chances (none falls quite like another) from this number on
//   mid, v   the middle of his weight and how fast it goes;  puffs: where he struck the snow since you last emptied it (hoof-snow.js kick)
//
// Twelve parts with weight, joined as a person is: every joint only as far as a person's goes, and muscles that hold a little: what he
// would do with his arms and legs is only asked of them (HOLDS), they may lose against the ground. No poses: how he goes over comes from
// the speed, the side and the thing he hit. Getting up he is helped: his hips, chest, hands and board are drawn to where a rider gets up from
// his knees, through the same joints and over the same snow.
// Each step is cut in small ones; in each the parts fly free, then are put back where the joints, the snow and the rock let them be, and how
// far they got is their speed (extended position based dynamics).
import { Q, V, LIMITS, chestOf } from './figure-joints.js';

const D = Math.PI / 180, SMALL = 1 / 480;
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const NOT_FASTER = 12;      // m/s: thrown harder than this it is only faster, not better: the hit takes the rest
const HIGHER = 0.6;         // m/s: nor sky high, off the snow heaped against it
const GIVE = 0.04;          // m he presses into the snow
const HOLDS_HIM = [0.05, 0.40]; // s on the snow: from there it slows him more and more, till he lies still however steep it is
const BRANCH = 1500;        // N/m: how hard a tree's branches push each part of him back
const TORN = 0.09;          // m: a joint pulled apart by more than this, and the rock that holds a limb lets it by
const LEGS_UP = 0.7;       // m over the snow
const LAST = 1.7;           // s: longer than this he never goes on
const LOOSE = 7;            // m/s: thrown harder than this, skis and poles come off
const slid = (far) => Math.min(0.4, 0.1 * far) + 0.42 * Math.max(0, far - 1.5); // s more to get up that far away (m; from between two rocks: out, but not in a rush)
const RISE = [0.20, 0.26, 0.18, 0.21, 0.27, 0.17]; // s: over onto his front, more for a whole roll, more to come round feet down; onto his knees, hands on the snow; pushing up off them; standing up

// ---------- what he tries to do: where each part points against the one before ----------
// up: the upper arm, fo: the forearm, both against the chest [ahead, up, outwards]; th: the thigh, sh: the shin against the hips; bend, nod: back and neck, degrees
// k: how stiff (N m / rad), most: how strong (N m), of the hips; the other joints by their size
const HOLDS = {
  // the moment of the hit: hands out in front, knees giving
  brace: { up: [0.86, 0.20, 0.36], fo: [0.80, 0.52, -0.12], th: [0.74, -0.66, 0.22], sh: [-0.55, -0.82, 0.04], bend: 18, nod: -4, k: 240, most: 90 },
  // going over: small, chin in, the arms round his head
  ball: { up: [0.78, 0.42, 0.42], fo: [-0.42, 0.88, -0.16], th: [0.93, -0.28, 0.30], sh: [-0.52, -0.84, 0.05], bend: 44, nod: 30, k: 170, most: 55 },
  // sliding: long and loose, the arms out over the snow to stop himself
  long: { up: [0.34, 0.16, 0.90], fo: [0.72, 0.34, 0.42], th: [0.46, -0.86, 0.22], sh: [-0.34, -0.93, 0.04], bend: 12, nod: -8, k: 120, most: 70 },
  // getting up
  rise: { up: [0.72, -0.56, 0.40], fo: [0.86, -0.50, 0.02], th: [0.80, -0.56, 0.22], sh: [-0.76, -0.64, 0.05], bend: 22, nod: -14, k: 110, most: 60 },
  // lying
  limp: { up: [0.30, -0.35, 0.86], fo: [0.70, -0.10, 0.45], th: [0.42, -0.88, 0.22], sh: [-0.30, -0.94, 0.04], bend: 10, nod: 0, k: 26, most: 18 },
};

export function createFallBody({ joints, feet, skis = null, ground, normal, rocks = () => [], gravity: G = 9.81, seed = 1 }) {
  const A = (n) => joints.at[joints.index[n]], { ARM, LEG } = joints, out = [-1, 1], S = ['L', 'R'];
  const lerp = (a, b, t) => V.mix(a, b, t), dirOf = ([x, y, z], o) => V.unit([x, y, z * o]);
  let rnd = 1; const sow = (n) => { rnd = 1 + (Math.abs(Math.round(n)) * 7919 + 13) % 2147483645; }, dice = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647); sow(seed);

  // ---------- the parts ----------
  // each a rod: heavy, long, thick; at: where its middle is in the standing skeleton (the board: in the figure's frame)
  const parts = [], P = {};
  const part = (name, m, at, axis, long, thick) => {
    const it = m * (long * long / 12 + thick * thick / 4), ia = Math.max(0.35 * it, m * thick * thick / 2);
    return parts.push(P[name] = { name, m, im: 1 / m, ia: 1 / ia, it: 1 / it, axis: V.unit(axis), at, p: [0, 0, 0], q: Q.id(), v: [0, 0, 0], w: [0, 0, 0], pp: null, pq: null }) && P[name];
  };
  const UNDER = skis && S.map((k) => V.sub(A('foot' + k), skis.ankle)); // the middle of each ski's base, as he stands
  if (skis) feet = S.map((k) => ({ p: A('foot' + k), q: Q.id() }));
  const set = (feet[0].p[0] + feet[1].p[0]) / 2 + 0.014, SPINE = [-0.037, 1.16, 0], NECK = A('neck');
  if (skis) S.forEach((k, i) => { part('ski' + k, 3, V.add(UNDER[i], [0.06, 0.012, 0]), [1, 0, 0], 1.72, 0.1); });
  else part('board', 6.5, [set, 0.03, 0], [0, 0, 1], 1.45, 0.14);
  part('hips', 14, [-0.02, 0.99, 0], [0, 0, 1], 0.32, 0.16); part('chest', 24, [-0.02, 1.33, 0], [0, 1, 0], 0.42, 0.17); part('head', 6, [0.045, 1.68, 0], [0, 1, 0], 0.26, 0.13);
  for (let i = 0; i < 2; i++) {
    const k = S[i];
    part('up' + k, 2.6, lerp(A('upper' + k), A('fore' + k), 0.44), ARM[i].t, 0.30, 0.055); part('fo' + k, 2.0, lerp(A('fore' + k), A('hand' + k), 0.62), ARM[i].s, 0.38, 0.045);
    part('th' + k, 8, lerp(A('thigh' + k), A('shin' + k), 0.43), LEG[i].t, 0.44, 0.08); part('sh' + k, 4.4, lerp(A('shin' + k), A('foot' + k), 0.45), LEG[i].s, 0.42, 0.06);
  }
  if (skis) for (const k of S) part('pole' + k, 0.35, [0, -0.5, 0], [0, 1, 0], 1.12, 0.03); // (in a frame of its own: the fist in the middle, the tip down)
  const gear = skis ? [P.skiL, P.skiR, P.poleL, P.poleR] : [], feels = skis ? [P.skiL, P.skiR] : [P.board]; for (const b of feels) b.runs = true; for (const b of [...feels, ...gear]) b.slim = true; // (gear off: 0..: s since it came off him)
  const him = parts.filter((b) => !gear.includes(b)), all = him.reduce((s, b) => s + b.m, 0);
  const local = (b, x) => V.sub(x, b.at), world = (b, r) => V.add(b.p, Q.rot(b.q, r));
  // a turning push n (world) on a part: how it turns for it
  const turned = (b, n) => { const a = Q.rot(b.q, b.axis), c = V.dot(n, a); return V.add(V.mul(a, c * b.ia), V.mul(V.sub(n, V.mul(a, c)), b.it)); };
  const spin = (b, r) => { const q = b.q, d = Q.mul([r[0], r[1], r[2], 0], q), n = [q[0] + 0.5 * d[0], q[1] + 0.5 * d[1], q[2] + 0.5 * d[2], q[3] + 0.5 * d[3]], l = 1 / Math.hypot(...n); b.q = [n[0] * l, n[1] * l, n[2] * l, n[3] * l]; };

  // ---------- the joints ----------
  // read: how one part is turned against the other -> its angles; make: back; only: each angle's range
  const euler = (r) => { const z = Q.rot(r, [0, 0, 1]), sx = clamp(-z[1], -1, 1); return [Math.atan2(-Q.rot(r, [1, 0, 0])[1], Q.rot(r, [0, 1, 0])[1]), -Math.asin(sx), Math.atan2(z[0], z[2])]; }; // [bend, lean, twist] as figure-joints.js spineStep
  const uneuler = ([b, l, w]) => Q.mul(Q.axis([0, 1, 0], w), Q.mul(Q.axis([1, 0, 0], -l), Q.axis([0, 0, 1], -b)));
  const within = (a, ranges, by = 0) => a.map((x, i) => clamp(x, (ranges[i][0] + by) * D, (ranges[i][1] - by) * D));
  const links = [];
  const link = (a, b, at, o) => { const l = { a: P[a], b: P[b], ra: local(P[a], o.from || at), rb: local(P[b], at), aim: Q.id(), ...o }; links.push(l); return l; };
  const back = link('hips', 'chest', SPINE, { size: 1.5, read: euler, make: uneuler, only: [LIMITS.spineBend, LIMITS.spineLean, LIMITS.spineTwist], by: 3 });
  const neck = link('chest', 'head', NECK, { size: 0.22, read: euler, make: uneuler, only: [[-40, 42], [-30, 30], [-60, 60]] });
  const A_FOOT = Object.fromEntries(S.map((k) => [k, local(P['sh' + k], A('foot' + k))]));
  const hip = [], knee = [], ankle = [], shoulder = [], elbow = [];
  // a limb hung from a trunk part: which way it points there and how far it is turned about itself
  const about = (r, t, o, sign) => { const d = Q.rot(r, t); return { d, own: sign * o * Q.about(Q.mul(Q.inv(Q.between(t, d)), r), t) }; };
  for (let i = 0; i < 2; i++) {
    const k = S[i], o = out[i], L = LEG[i], R = ARM[i];
    hip.push(link('hips', 'th' + k, A('thigh' + k), { size: 1,
      read: (r) => { const { d, own } = about(r, L.t, o, -1); let f = Math.atan2(d[0], -d[1]); if (f < -110 * D) f += 2 * Math.PI; return [f, Math.asin(clamp(d[2] * o, -1, 1)), own]; },
      make: ([f, s, own]) => Q.mul(Q.between(L.t, [Math.sin(f) * Math.cos(s), -Math.cos(f) * Math.cos(s), Math.sin(s) * o]), Q.axis(L.t, -own * o)), only: [LIMITS.hipBend, LIMITS.hipOut, LIMITS.hipTurn], by: 2 }));
    knee.push(link('th' + k, 'sh' + k, A('shin' + k), { size: 0.8, read: (r) => [L.bend + Q.about(r, L.hinge)], make: ([a]) => Q.axis(L.hinge, a - L.bend), only: [LIMITS.knee], by: 4 }));
    // (the boot is the board's: its turn there comes first)
    ankle.push(link(skis ? 'ski' + k : 'board', 'sh' + k, A('foot' + k), { size: 0.5, from: feet[i].p, still: true,
      read: (r) => { const f = Q.mul(Q.inv(feet[i].q), r), w = Q.about(f, L.s), s = Q.mul(f, Q.axis(L.s, -w)); return [Q.about(s, [0, 0, -1]), Q.about(s, [1, 0, 0]) * o, w * o]; },
      make: ([b, l, w]) => { const v = [l * o, 0, -b], n = V.len(v); return Q.mul(feet[i].q, Q.mul(n > 1e-6 ? Q.axis(V.mul(v, 1 / n), n) : Q.id(), Q.axis(L.s, w * o))); }, only: skis ? [[4, 30], [-4, 4], [-8, 8]] : [[-24, 24], [-14, 14], [-20, 20]] })); // (a ski boot is a stiff shell)
    shoulder.push(link('chest', 'up' + k, A('upper' + k), { size: 0.34,
      read: (r) => { const { d, own } = about(r, R.t, o, 1); return [d, own]; },
      make: ([d, own]) => Q.mul(Q.between(R.t, d), Q.axis(R.t, own * o)), cone: { mid: V.unit([0.62, -0.05, 0.62 * o]), most: 98 * D, own: 80 * D } }));
    elbow.push(link('up' + k, 'fo' + k, A('fore' + k), { size: 0.24, read: (r) => [R.bend + Q.about(r, R.hinge)], make: ([a]) => Q.axis(R.hinge, a - R.bend), only: [LIMITS.elbow], by: 6 }));
  }
  // the poles in his fists: the wrist lets them swing a little
  const fist = skis && S.map((k) => link('fo' + k, 'pole' + k, [0, 0, 0], { from: lerp(A('hand' + k), A('middle0' + k), 0.9), k: 7, most: 5, free: true }));
  const BOOT = skis && Q.inv(ankle[0].make([17 * D, 0, 0])); // the boot, from the shin in it
  // the nearest a person's joint comes to r
  function allowed(l, r) {
    if (l.free) return null;
    const a = l.read(r);
    if (l.cone) {
      const { mid, most, own } = l.cone, c = Math.acos(clamp(V.dot(a[0], mid), -1, 1)), w = clamp(a[1], -own, own);
      if (c <= most && w === a[1]) return null;
      return l.make([c > most ? V.unit(Q.rot(Q.axis(V.unit(V.cross(mid, a[0])), most), mid)) : a[0], w]);
    }
    const b = within(a, l.only, l.by || 0);
    if (l.only.length > 1 && !b.some((x, i) => x !== a[i])) return null;
    return l.make(b); // (a hinge always: it only goes one way)
  }

  // ---------- what touches the snow and the rock: balls ----------
  const balls = [], ball = (b, x, r, much) => { const c = { b: P[b], r, x: local(P[b], x), much, let: 0, was: null, on: 0, at: null }; balls.push(c); return c; }; // much: how much snow it throws
  if (skis) S.forEach((k, i) => {
    const at = (x, y, z = 0) => V.add(UNDER[i], [x, y, z]);
    ball('ski' + k, at(0.84, 0.07), 0.02, 0.5); ball('ski' + k, at(-0.77, 0.02), 0.02, 0.5); for (const z of [-1, 1]) { ball('ski' + k, at(0.5, -0.01, 0.045 * z), 0.02, 0.4); ball('ski' + k, at(-0.45, -0.01, 0.045 * z), 0.02, 0.4); }
    ball('pole' + k, [0, -skis.pole, 0], 0.015, 0.15); ball('pole' + k, [0, 0.04, 0], 0.02, 0.15);
    ball('sh' + k, at(0.13, 0.05), 0.045, 0.7).boot = P['ski' + k]; ball('sh' + k, at(-0.14, 0.05), 0.045, 0.7).boot = P['ski' + k]; // (his boots, without the skis)
  });
  else for (const z of [-1, 1]) { ball('board', [set, 0.045, 0.76 * z], 0.02, 1); for (const x of [-1, 1]) { ball('board', [set + 0.12 * x, -0.01, 0.52 * z], 0.02, 0.8); } }
  if (!skis) for (const x of [-1, 1]) ball('board', [set + 0.12 * x, -0.01, 0], 0.02, 0.6);
  const skull = ball('head', [0.05, 1.70, 0], 0.145, 1.2), belly = ball('hips', [-0.01, 1.05, 0], 0.15, 1), ribs = [-1, 1].map((o) => ball('chest', [-0.01, 1.36, 0.10 * o], 0.14, 1.5)); ball('chest', [0.0, 1.22, 0], 0.15, 1);
  for (const o of [-1, 1]) ball('hips', [-0.03, 0.93, 0.08 * o], 0.145, 1.4);
  const caps = [], tips = [], wrists = [];
  S.forEach((k) => { ball('up' + k, A('upper' + k), 0.075, 0.8); ball('up' + k, A('fore' + k), 0.055, 0.7); wrists.push(ball('fo' + k, A('hand' + k), 0.05, 0.7)); tips.push(ball('fo' + k, lerp(A('hand' + k), A('middle2' + k), 0.8), 0.035, 0.5)); caps.push(ball('th' + k, A('shin' + k), 0.075, 1)); ball('sh' + k, lerp(A('shin' + k), A('foot' + k), 0.45), 0.07, 0.8); });
  // ...and each other: never nearer than their two sizes (a little of the cloth gives)
  const pairs = [[caps[0], caps[1]], ...[0, 1].flatMap((i) => [[caps[i], skull], [caps[i], ribs[0]], [caps[i], ribs[1]], [caps[i], belly], [wrists[i], skull], [wrists[i], ribs[0]], [wrists[i], ribs[1]], [wrists[i], belly], [wrists[i], caps[0]], [wrists[i], caps[1]]])];

  // ---------- pushing them about ----------
  // a part moved by a push f (world, kg m) at r from its middle (world)
  const shove = (b, r, f) => { b.p = V.add(b.p, V.mul(f, b.im)); spin(b, turned(b, V.cross(r, f))); };
  const ease_ = (b, r, n) => { const c = V.cross(r, n); return b.im + V.dot(c, turned(b, c)); }; // how easily it moves along n there
  // two parts (or one and the world) drawn together by d at their points; soft: m a N; most: N
  function join(a, ra, b, rb, d, h, soft = 0, most = Infinity) {
    const far = V.len(d); if (far < 1e-7) return; const n = V.mul(d, 1 / far), w = (a ? ease_(a, ra, n) : 0) + (b ? ease_(b, rb, n) : 0), f = Math.min(far / (w + soft / (h * h)), most * h * h);
    if (a) shove(a, ra, V.mul(n, -f)); if (b) shove(b, rb, V.mul(n, f));
  }
  // ...or turned towards each other by the turning d; soft: rad a N m; most: N m
  function twist(a, b, d, h, soft = 0, most = Infinity) {
    const far = V.len(d); if (far < 1e-7) return; const n = V.mul(d, 1 / far), wa = a ? turned(a, n) : null, wb = b ? turned(b, n) : null, w = (wa ? V.dot(wa, n) : 0) + (wb ? V.dot(wb, n) : 0), f = Math.min(far / (w + soft / (h * h)), most * h * h);
    if (a) spin(a, V.mul(wa, -f)); if (b) spin(b, V.mul(wb, f));
  }
  const turning = (from, to) => { const r = Q.mul(to, Q.inv(from)), s = r[3] < 0 ? -1 : 1, l = Math.hypot(r[0], r[1], r[2]), a = 2 * Math.atan2(l, r[3] * s); return l < 1e-9 ? [0, 0, 0] : V.mul([r[0], r[1], r[2]], a * s / l); }; // from one turn to the other, as an axis as long as the angle

  // ---------- now ----------
  const me = { on: false, phase: 'up', t: 0, puffs: [], frame: { p: [0, 0, 0], q: Q.id() }, mid: [0, 0, 0], v: [0, 0, 0], sow, start, step, rise, stop, goal, parts: P, links, balls };
  let near = [], woods = [], drops = [], hold = null, still = 0, quiet = 0, since = 0, shift = [[0, 0, 0], [0, 0, 0]], air = 0, down = 0, plan = null, odd = [], roll = 0, holds = 0, loose = [];

  function start({ p, q, v, w = null, grabs = 0, skis: under, poles, hard = V.len(v) > LOOSE }) {
    const to = (x) => V.add(p, Q.rot(q, x)), turn = (n) => Q.mul(q, joints.turnOf(n)), place = (n) => to(joints.placeOf(n));
    const speed = V.len(v), take = speed > 1e-3 ? NOT_FASTER * Math.tanh(speed / NOT_FASTER) / speed : 1, g0 = normal(p[0], p[2]), gn = [g0.x, g0.y, g0.z], off = V.dot(v, gn), go = V.mul(V.sub(v, V.mul(gn, off > 0 ? off * 0.65 : 0)), take); go[1] = Math.min(go[1], HIGHER); // (up a heap of snow against it: not thrown sky high)
    const lay = (b, turn, x, at) => { b.q = turn; b.p = V.sub(x, Q.rot(turn, local(b, at))); };
    if (skis) S.forEach((k, i) => lay(P['ski' + k], Q.mul(q, under[i].q), to(under[i].p), UNDER[i])); else { const B = P.board; B.q = q; B.p = to(B.at); }
    lay(P.hips, turn('pelvis'), place('pelvis'), A('pelvis')); lay(P.chest, turn('chest2'), world(P.hips, back.ra), SPINE); lay(P.head, turn('head'), world(P.chest, neck.ra), NECK);
    for (let i = 0; i < 2; i++) {
      const k = S[i], limb = (R, a, b, c) => { const t = V.unit(V.sub(b, a)), s = V.unit(V.sub(c, b)), x = V.cross(t, s), n = V.len(x) > 0.02 ? V.unit(x) : null; return n && [Q.frame(R.t, R.hinge, t, n), Q.frame(R.s, R.hinge, s, n)]; };
      const a = limb(ARM[i], place('upper' + k), place('fore' + k), place('hand' + k)) ?? [turn('upTwist' + k), turn('fore' + k)], l = limb(LEG[i], place('thigh' + k), place('shin' + k), place('foot' + k)) ?? [turn('thighTwist' + k), turn('shin' + k)];
      lay(P['up' + k], a[0], world(P.chest, shoulder[i].ra), A('upper' + k)); lay(P['fo' + k], a[1], world(P['up' + k], elbow[i].ra), A('fore' + k));
      lay(P['th' + k], l[0], world(P.hips, hip[i].ra), A('thigh' + k)); lay(P['sh' + k], l[1], place('shin' + k), A('shin' + k));
      shift[i] = V.sub(Q.rot(Q.inv(turn('chest2')), V.sub(place('hand' + k), V.add(place('chest2'), Q.rot(turn('chest2'), V.sub(A('upper' + k), A('chest2')))))), Q.rot(Q.inv(P.chest.q), V.sub(world(P['fo' + k], local(P['fo' + k], A('hand' + k))), world(P.chest, shoulder[i].ra)))); // (the shoulder goes with the hand)
    }
    for (const b of gear) b.off = undefined; for (const l of links) l.off = false;
    if (skis) S.forEach((k, i) => { const b = P['pole' + k], f = P['fo' + k]; lay(b, Q.between([0, -1, 0], V.unit(Q.rot(q, poles[i].dir))), world(f, fist[i].ra), [0, 0, 0]); fist[i].aim = Q.mul(Q.inv(f.q), b.q); });
    for (const b of parts) { b.v = go.slice(); b.w = [0, 0, 0]; }
    if (!w && speed < 4) w = V.mul(V.unit(V.cross([0, 1, 0], v)), 1.1); // (hardly any speed: he tips over what stopped him)
    if (w) { seen(); const m = me.mid; for (const b of parts) { b.w = w.slice(); b.v = V.add(b.v, V.cross(w, V.sub(b.p, m))); } }
    Object.assign(me, { on: true, phase: 'thrown', t: 0 }); me.puffs.length = 0; still = quiet = since = air = down = roll = 0; plan = null; seen();
    drops = []; look_(); for (const t of woods) t.shaken = false; odd = Array.from({ length: 12 }, () => dice() * 2 - 1); holds = grabs;
    loose = skis && hard ? (() => { const first = dice() < 0.5 ? 0 : 1; return [[ankle[first], 0.04 * dice()], [ankle[1 - first], 0.05 + 0.16 * dice()], [fist[0], 0.10 + 0.3 * dice()], [fist[1], 0.10 + 0.3 * dice()]]; })() : [];
    for (const c of balls) { const x = world(c.b, c.x); c.let = Math.max(0, inRock(x) + c.r, ...woods.map((t) => t.inside(...x) + c.r)); c.under = Math.max(0, ground(x[0], x[2]) - GIVE - x[1] + c.r); c.on = 0; c.quiet = 0; } // (what was in the rock or the snow already comes out of it gently)
    hold = HOLDS.brace;
  }
  Object.defineProperties(me, { nose: { get: () => (skis ? Q.rot(me.frame.q, [1, 0, 0]) : Q.rot(P.board.q, [0, 0, -1])) }, rising: { get: () => (me.phase === 'up' ? 1 : me.phase === 'rise' ? smooth(0, plan.end, me.t) : 0) } });
  function stop() { me.on = false; me.phase = 'up'; }
  function seen() {
    let m = [0, 0, 0], v = [0, 0, 0]; for (const b of him) { m = V.add(m, V.mul(b.p, b.m)); v = V.add(v, V.mul(b.v, b.m)); }
    me.mid = V.mul(m, 1 / all); me.v = V.mul(v, 1 / all);
    if (!skis) { me.frame.q = P.board.q; me.frame.p = world(P.board, V.mul(P.board.at, -1)); return; }
    // (a skier's: his hips', as if he stood under them; getting up, more and more the snow's where he will stand)
    const k = me.phase === 'up' && plan ? 1 : me.phase === 'rise' ? smooth(0, 0.8 * plan.end, me.t) : 0, h = P.hips, on = plan && plan.stands; me.frame.q = k ? round(h.q, on.q, k) : h.q; me.frame.p = lerp(world(h, V.mul(h.at, -1)), on ? on.p : h.p, k);
  }
  // from one way round to another, always on by the side it began: lying the opposite way round, the shorter side changes under him
  let side = null;
  function round(a, b, k) {
    let r = Q.mul(Q.inv(a), b); if (side ? r[0] * side[0] + r[1] * side[1] + r[2] * side[2] + r[3] * side[3] < 0 : r[3] < 0) r = r.map((x) => -x);
    side = r; const v = [r[0], r[1], r[2]], n = V.len(v); return n < 1e-6 ? a : Q.mul(a, Q.axis(V.mul(v, 1 / n), 2 * Math.atan2(n, r[3]) * k));
  }
  const inRock = (x) => { let d = -9; for (const c of near) d = Math.max(d, c.inside(x[0], x[1], x[2])); return d; };
  const offRock = (x) => { const e = 0.04, f = (a, b, c) => inRock([x[0] + a, x[1] + b, x[2] + c]); return V.unit([f(-e, 0, 0) - f(e, 0, 0), f(0, -e, 0) - f(0, e, 0), f(0, 0, -e) - f(0, 0, e)]); };

  // what the muscles are asked for, from how he is moving
  function ask() {
    const w = V.len(P.chest.w), t = me.t, small = me.phase === 'thrown' ? smooth(2.2, 5.5, w + 5 * smooth(0.15, 0.35, air)) * (1 - smooth(0.5, 1.1, down)) : 0, first = me.phase === 'thrown' ? 1 - smooth(0.10, 0.28, t) : 0, limp = me.phase === 'lie' ? 1 : me.phase === 'thrown' ? smooth(0.7, 1.4, down) * 0.7 : 0, up = me.phase === 'rise' ? smooth(0, 0.25, t) : 0;
    const mixed = (f) => { let x = f(HOLDS.long); const by = (y, k) => { x = Array.isArray(x) ? V.mix(x, y, k) : x + (y - x) * k; }; by(f(HOLDS.ball), small); by(f(HOLDS.brace), first); by(f(HOLDS.limp), limp); by(f(HOLDS.rise), up); return x; };
    const k = mixed((h) => h.k), most = mixed((h) => h.most), off = (i, much) => odd[i] * much * (1 - 0.7 * first), hinged = (R, a, b) => { const x = V.cross(a, b), l = V.len(x); return l > 0.03 ? V.mul(x, 1 / l) : null; };
    back.aim = uneuler([(mixed((h) => h.bend) + off(0, 8)) * D, off(1, 10) * D, off(2, 14) * D]); neck.aim = uneuler([mixed((h) => h.nod) * D, off(3, 8) * D, off(4, 14) * D]);
    for (let i = 0; i < 2; i++) {
      const o = out[i], late = off(5 + i, 0.22), limb = (R, a, b) => { const n = hinged(R, a, b); return n && [Q.frame(R.t, R.hinge, a, n), Q.frame(R.s, R.hinge, b, n)]; };
      const u = mixed((h) => h.up), f = mixed((h) => h.fo), th = mixed((h) => h.th), sh = mixed((h) => h.sh);
      const a = limb(ARM[i], dirOf([u[0] - late, u[1] + late, u[2]], o), dirOf([f[0], f[1] + late, f[2]], o)), l = limb(LEG[i], dirOf([th[0] + off(7 + i, 0.18), th[1], th[2]], o), dirOf(sh, o));
      if (a) { shoulder[i].aim = a[0]; elbow[i].aim = Q.mul(Q.inv(a[0]), a[1]); } if (l) { hip[i].aim = l[0]; knee[i].aim = Q.mul(Q.inv(l[0]), l[1]); } ankle[i].aim = ankle[i].make([4 * D, 0, 0]);
    }
    hold = { k, most };
  }

  // ---------- one small step ----------
  function small(h) {
    const helped = me.phase === 'rise', gripped = me.phase === 'thrown' ? smooth(...HOLDS_HIM, down) : 1;
    for (const b of parts) {
      b.pp = b.p; b.pq = b.q; b.v[1] -= G * h; b.p = V.add(b.p, V.mul(b.v, h)); spin(b, V.mul(b.w, h));
    }
    if (helped) (skis ? leadSkier : lead)(h);
    // the board runs, his jacket and arms drag: so he slides round till his feet are below him
    else if (down > 0.1 && !air) { const g = P.hips, n = belly.n, l = Math.hypot(n[0], n[2]); if (l > 0.08) { const run = 13 * smooth(0.1, 0.5, down) * smooth(0.08, 0.3, l) * h, d = [n[0] / l, 0, n[2] / l], a = V.mul(V.unit(V.sub(d, V.mul(n, V.dot(d, n)))), run); const low = feels.filter((b) => b.off === undefined); for (const b of [...low, P.shL, P.shR]) b.p = V.add(b.p, V.mul(a, h)); const m = (skis ? 3 * low.length : P.board.m) + 2 * P.shL.m; for (const b of [P.chest, P.head]) b.p = V.sub(b.p, V.mul(a, h * m / (P.chest.m + P.head.m))); } }
    for (const l of links) {
      if (l.off) continue;
      const r = Q.mul(Q.inv(l.a.q), l.b.q), k = l.k ?? hold.k * l.size * (l.still ? 2 : 1);
      twist(l.a, l.b, Q.rot(l.a.q, turning(r, l.aim)), h, 1 / k, l.most ?? hold.most * l.size * (l.still ? 2 : 1));
      const s = Q.mul(Q.inv(l.a.q), l.b.q), ok = allowed(l, s); if (ok) twist(l.a, l.b, Q.rot(l.a.q, turning(s, ok)), h, 2e-5);
    }
    for (const l of links) { if (l.off) continue; const ra = Q.rot(l.a.q, l.ra), rb = Q.rot(l.b.q, l.rb); join(l.a, ra, l.b, rb, V.sub(V.add(l.a.p, ra), V.add(l.b.p, rb)), h); }
    for (const [c, d] of pairs) { const rc = Q.rot(c.b.q, c.x), rd = Q.rot(d.b.q, d.x), x = V.sub(V.add(d.b.p, rd), V.add(c.b.p, rc)), far = V.len(x), short = 0.9 * (c.r + d.r) - far; if (short > 0 && far > 1e-3) join(c.b, rc, d.b, rd, V.mul(x, short / far), h, 1e-5); }
    const loose = Math.exp(-h / 0.2); if (near.length) { for (const b of parts) b.torn = 0; for (const l of links) if (!l.off) { const g = V.len(V.sub(world(l.a, l.ra), world(l.b, l.rb))); l.a.torn = Math.max(l.a.torn, g); l.b.torn = Math.max(l.b.torn, g); } }
    for (const c of balls) {
      if (c.boot && c.boot.off === undefined) { c.on = 0; continue; }
      const r = Q.rot(c.b.q, c.x), x = V.add(c.b.p, r), n0 = c.n; c.let *= loose; c.under *= loose; c.on = 0;
      let deep = (ground(x[0], x[2]) - (c.b.off >= 0 ? 0.012 : GIVE) - x[1]) * n0[1] + c.r - c.under, n = n0, mu = c.b.off >= 0 ? 0.3 + 0.6 * smooth(0.3, 1.1, c.b.off) : (c.b.runs ? helped ? 0.05 : 0.5 - 0.38 * smooth(0.12, 0.4, down) + holds : 0.34) + (helped ? (c.b.runs && me.t < plan.keys[1].t ? 0 : 0.3) : 0.7 * gripped), rock = false;
      if (near.length) { const in_ = inRock(x) + c.r; if (c.b.torn > TORN) c.let = Math.max(c.let, in_); const d = Math.min(0.03, in_ - c.let); if (d > 0 && d > deep) { deep = d; n = offRock(x); mu = 0.45; rock = true; } }
      if (woods.length && !c.b.slim) for (const t of woods) { // branches: the further in the harder they push, and give back less than they took
        const d = t.inside(x[0], x[1], x[2]) + c.r - c.let; if (d <= 0) continue; const o = t.out(x[0], x[2]), back = V.dot(V.sub(x, V.add(c.b.pp, Q.rot(c.b.pq, c.x))), o) > 0;
        shove(c.b, r, V.mul(o, (back ? 0.4 : 1) * d * (1 + 4 * d * d) * BRANCH * h * h)); if (!t.shaken) { t.shaken = true; snowOff(t, o); }
      }
      if (deep <= 0) continue;
      const w = ease_(c.b, r, n), f = deep / (w + (rock ? 0 : 2e-6) / (h * h)), old = V.add(c.b.pp, Q.rot(c.b.pq, c.x)), gone = V.sub(x, old), slip = V.sub(gone, V.mul(n, V.dot(gone, n))), far = V.len(slip); // (gone: since the small step before)
      c.on = -V.dot(gone, n) / h; c.slip = far / h; c.at = x; c.rock = rock; c.push = f / (h * h);
      shove(c.b, r, V.mul(n, f));
      if (far > 1e-7) { const e = V.mul(slip, -1 / far), wt = ease_(c.b, r, e); shove(c.b, r, V.mul(e, Math.min(far / wt, mu * f))); }
    }
    for (const b of parts) { b.v = V.mul(V.sub(b.p, b.pp), 1 / h); b.w = V.mul(turning(b.pq, b.q), 1 / h); }
    // joints lose speed; so does whatever ploughs through the snow, and the air takes a little
    for (const l of links) { if (l.off) continue; const d = V.sub(l.b.w, l.a.w), far = V.len(d); if (far < 1e-4) continue; const n = V.mul(d, 1 / far), wa = turned(l.a, n), wb = turned(l.b, n), f = far * Math.min(1, (l.still ? 40 : 9) * h) / (V.dot(wa, n) + V.dot(wb, n)); l.a.w = V.add(l.a.w, V.mul(wa, f)); l.b.w = V.sub(l.b.w, V.mul(wb, f)); }
    const lag = helped ? 7 : me.phase === 'lie' ? 5 : 0.12 + 1.6 * gripped, whirl = air ? 0.9 : 0.7; for (const b of parts) { const drag = b.off >= 0 ? Math.min(lag, 0.6) : lag; b.v = V.mul(b.v, 1 - drag * h); const w = V.len(b.w), k = (1 - (whirl + drag) * h) * (w > 16 ? 16 / w : 1); b.w = V.mul(b.w, k); }
  }

  function step(dt) {
    if (!me.on || !(dt > 0)) return;
    const n = Math.max(1, Math.ceil(dt / SMALL - 1e-6)), h = dt / n;
    look_(); if (drops.length) drops = drops.filter((d) => { if (me.phase !== 'thrown' || since < d.at) return me.phase === 'thrown'; me.puffs.push(d.puff); return false; });
    for (const b of gear) if (b.off >= 0) { b.off += dt; for (const c of rocks(b.p[0], b.p[2])) if (!c.soft && !near.includes(c)) near.push(c); }
    if (loose.length) loose = loose.filter(([l, t]) => me.t < t || comesOff(l)); if (me.t > 0.14) holds = 0;
    for (const c of balls) { const x = world(c.b, c.x), g = normal(x[0], x[2]); c.n = [g.x, g.y, g.z]; c.quiet -= dt; }
    ask(); const speeds = balls.map((c) => pointSpeed(c)); let touched = false;
    for (let i = 0; i < n; i++) { small(h); if (me.phase === 'rise') me.t += h; for (const [j, c] of balls.entries()) if (c.on && !c.rock) { if (!(c.b.off >= 0)) touched = true; if (c.quiet <= 0) puff(c, speeds[j]); } }
    if (me.phase === 'rise' && plan.wear !== undefined && me.t >= plan.wear) putOn(); if (me.phase !== 'rise') me.t += dt; since += dt; air = touched ? 0 : air + dt; if (touched) down += dt; for (let i = 0; i < 2; i++) shift[i] = V.mul(shift[i], Math.exp(-dt / 0.15));
    seen();
    if (me.phase === 'thrown') {
      still = V.len(me.v) < 1.9 && V.len(P.hips.w) < 3 && !air ? still + dt : 0; quiet = V.len(me.v) < 0.4 ? quiet + dt : 0; // (quiet: on top of a block, say; in the air nobody is, for so long)
      const legs = Math.max(...S.map((k) => { const p = world(P['sh' + k], A_FOOT[k]); return p[1] - ground(p[0], p[2]); })), up = legs > LEGS_UP && me.t < LAST + 0.3; // (feet still in the air: they come down first)
      if (me.t > 0.7 && (quiet > 0.3 || (!up && (still > 0.1 || (me.t > LAST && !air) || me.t > 2 * LAST)))) { me.phase = 'lie'; me.t = 0; }
    } else if (me.phase === 'rise' && me.t >= plan.end) me.phase = 'up';
  }
  const pointSpeed = (c) => V.add(c.b.v, V.cross(c.b.w, Q.rot(c.b.q, c.x)));
  const look_ = () => { const all = rocks(me.mid[0], me.mid[2]); near = all.filter((c) => !c.soft); woods = all.filter((c) => c.soft); };
  // the snow on a tree's branches comes down on his side of it, high up a little later
  function snowOff(t, o) {
    const a = Math.atan2(o[2], o[0]);
    for (let i = 0; i < 40; i++) { const up = 0.7 + 4 * dice(), p = t.branch(a + 1.5 * (dice() * 2 - 1), up); drops.push({ at: since + 0.02 + 0.13 * up * (0.4 + dice()), puff: { x: p[0], y: p[1], z: p[2], hard: 0.2 + 0.5 * dice(), vx: 2 * o[0], vz: 2 * o[2], big: 0.5 + 0.8 * dice(), cloud: 0.8 } }); }
  }
  // snow flies from where he strikes it or ploughs through it
  function puff(c, v) {
    const into = -V.dot(v, c.n), along = V.len(V.add(v, V.mul(c.n, into))), hard = clamp(Math.max(0, into - 0.7) / 4.5 + Math.max(0, along - 1.6) / 11); if (hard < 0.05) return;
    c.quiet = 0.07 + 0.05 * dice(); me.puffs.push({ x: c.at[0], y: c.at[1] - c.r * 0.6, z: c.at[2], hard: Math.min(1, 0.25 + hard), vx: v[0], vz: v[2], big: c.much * (0.4 + 0.8 * hard), cloud: 0.25 }); // (little cloud: the board's own snow hangs already (powder.js), and he is to be seen)
  }

  // ---------- getting up ----------
  // from his knees, the toe edge in the snow behind him, both hands on it in front: then the hips up over the board, the hands let go, he stands
  function rise(there) { return skis ? riseSkier(there) : riseBoarder(there); }
  function riseBoarder({ x, z } = {}) {
    const n0 = normal(me.mid[0], me.mid[2]), n = [n0.x, n0.y, n0.z], hips = P.hips.p, there = x === undefined ? hips : [x, 0, z];
    // he kneels to the slope; on the flat the way he is turned already. The way he faces now draws him some of the way
    const steep = Math.hypot(n[0], n[2]), f0 = Q.rot(P.hips.q, [1, 0, 0]), flat = (a) => V.unit(V.sub(a, V.mul(n, V.dot(a, n)))), up = steep > 0.05 ? flat([-n[0], 0, -n[2]]) : flat(f0), u = up;
    const w = V.cross(u, n), key = (tilt) => { const c = Math.cos(tilt), s = Math.sin(tilt), X = V.sub(V.mul(u, c), V.mul(n, s)), Y = V.add(V.mul(n, c), V.mul(u, s)); return frameOf(X, Y, w); };
    // how he lies: how far round from feet down the slope (yaw), how far over from his front (roll): he comes round and over by those, not by the shortest way
    const lies = (part, to, like) => {
      const y = Q.rot(part.q, [0, 1, 0]), l = V.sub(y, V.mul(n, V.dot(y, n))), near_ = (x, c) => (c === undefined ? x : x - 2 * Math.PI * Math.round((x - c) / (2 * Math.PI)));
      const yaw = near_(V.len(l) > 0.25 ? Math.atan2(V.dot(V.cross(u, l), n), V.dot(l, u)) : like?.yaw ?? 0, like?.yaw), q1 = Q.mul(Q.axis(n, -yaw), Q.mul(part.q, Q.inv(to))), over = near_(Q.about(q1, u), like?.over);
      return { yaw, over, rest: Q.mul(Q.axis(u, -over), q1), to };
    };
    const HIP = lies(P.hips, key(80 * D)), from = { hips: HIP, chest: lies(P.chest, key(84 * D), HIP), board: lies(P.board, key(74 * D), HIP), hp: hips, bp: P.board.p };
    const far = Math.hypot(there[0] - hips[0], there[2] - hips[2]), T0 = RISE[0] + RISE[1] * Math.abs(HIP.over) / Math.PI + RISE[2] * Math.abs(HIP.yaw) / Math.PI + slid(far), T1 = T0 + RISE[3], T2 = T1 + RISE[4];
    // tilt: degrees the board stands on its toe edge; hip: [towards the slope from the board, over the snow]; lean: how far over the hips are tipped, and the chest; hand: how far in front of the board, over the snow, and how much it is held there
    const keys = [
      { t: T0, tilt: 74, hip: [0.52, 0.20], lean: [80, 84], hand: [1.16, 0.02], on: 0.5 },
      { t: T1, tilt: 50, hip: [0.38, 0.48], lean: [34, 66], hand: [0.90, 0.02], on: 1 },
      { t: T1 + RISE[4] * 0.4, tilt: 42, hip: [0.30, 0.58], lean: [40, 68], hand: [0.84, 0.02], on: 1 },
      { t: T2, tilt: 24, hip: [0.14, 0.66], lean: [34, 58], hand: [0.64, 0.16], on: 0.7 },
      { t: T2 + RISE[5], tilt: 4, hip: [-0.02, 0.78], lean: [18, 38], hand: [0.36, 0.55], on: 0 },
    ].map((k) => ({ ...k, board: key(k.tilt * D), hips: key(k.lean[0] * D), chest: key(k.lean[1] * D) }));
    plan = { n, u, w, keys, end: keys.at(-1).t, from, there: V.sub([there[0], 0, there[2]], V.mul(u, 0.52)), over: Math.abs(HIP.over) / Math.PI };
    me.phase = 'rise'; me.t = 0;
  }
  // ---------- a skier: his things come off, and back on; getting up ----------
  function comesOff(l) { const b = gear.includes(l.a) ? l.a : l.b; l.off = true; b.off = 0; const j = gear.indexOf(b); b.w = V.add(b.w, [2.5 * odd[j], 2 * odd[j + 4], 2.5 * odd[j + 8]]); return false; }
  // back on, inside the snow that flies up as he stands: from where they lay to under his boots and into his fists
  function putOn() {
    plan.wear = undefined; const burst = (p, big, cloud) => me.puffs.push({ x: p[0], y: ground(p[0], p[2]) + 0.05, z: p[2], hard: 0.8, vx: 0, vz: 0, big, cloud });
    for (const b of gear) if (b.off >= 0) burst(b.p, 0.5, 0.4);
    S.forEach((k, i) => {
      const b = P['ski' + k], sh = P['sh' + k], p = P['pole' + k], f = P['fo' + k];
      if (b.off >= 0) { b.q = plan.stands.q; b.p = V.sub(world(sh, ankle[i].rb), Q.rot(b.q, ankle[i].ra)); b.v = sh.v.slice(); b.w = [0, 0, 0]; b.off = undefined; ankle[i].off = false; for (const x of [-0.6, 0, 0.7]) burst(V.add(b.p, V.mul(plan.u, x)), 1.1, 1); }
      if (p.off >= 0) { p.q = Q.between([0, -1, 0], V.unit(V.add(V.add(V.mul(plan.u, -0.72), V.mul(plan.n, -0.62)), V.mul(plan.w, 0.2 * out[i])))); p.p = V.sub(world(f, fist[i].ra), Q.rot(p.q, fist[i].rb)); p.v = f.v.slice(); p.w = [0, 0, 0]; p.off = undefined; fist[i].off = false; fist[i].aim = Q.mul(Q.inv(f.q), p.q); burst(world(f, fist[i].ra), 0.8, 0.8); }
    });
    for (const c of balls) if (gear.includes(c.b)) { const x = world(c.b, c.x); c.let = Math.max(0, inRock(x) + c.r); c.under = Math.max(0, ground(x[0], x[2]) - GIVE - x[1] + c.r); c.quiet = 0.5; }
  }
  // across the slope, whichever way he faces more. Without skis: onto his hands and knees, one boot forward, the other beside it, up. With them
  // on: on his side above them, the skis side by side below him, both hands on the snow, the hips over the skis, up
  function riseSkier({ x, z } = {}) {
    side = null;
    const n0 = normal(me.mid[0], me.mid[2]), n = [n0.x, n0.y, n0.z], hips = P.hips.p, there = x === undefined ? hips : [x, 0, z], flat = (a) => V.unit(V.sub(a, V.mul(n, V.dot(a, n)))), f0 = Q.rot(P.hips.q, [1, 0, 0]);
    let u = Math.hypot(n[0], n[2]) > 0.05 ? flat(V.cross(n, [0, 1, 0])) : flat(f0); if (V.dot(u, f0) < 0) u = V.mul(u, -1);
    const w = V.cross(u, n), hill = w[1] >= 0 ? 1 : -1, key = (tilt, over = 0) => { const c = Math.cos(tilt * D), s = Math.sin(tilt * D); return Q.mul(Q.axis(u, over * hill * D), frameOf(V.sub(V.mul(u, c), V.mul(n, s)), V.add(V.mul(n, c), V.mul(u, s)), w)); };
    const round = (x, c) => (c === undefined ? x : x - 2 * Math.PI * Math.round((x - c) / (2 * Math.PI))), yawOf = (q, or) => { const y = Q.rot(q, [0, 1, 0]), l = V.sub(y, V.mul(n, V.dot(y, n))); return V.len(l) > 0.25 ? Math.atan2(V.dot(V.cross(u, l), n), V.dot(l, u)) : or; };
    const lies = (part, to, like) => { const to0 = yawOf(to, 0), yaw = round(yawOf(part.q, (like?.yaw ?? 0) + to0) - to0, like ? like.yaw : 0), q1 = Q.mul(Q.axis(n, -yaw), Q.mul(part.q, Q.inv(to))), over = round(Q.about(q1, u), like?.over); return { yaw, over, rest: Q.mul(Q.axis(u, -over), q1), to }; };
    const off = P.skiL.off >= 0, first = odd[9] > 0 ? 0 : 1, HIP = lies(P.hips, off ? key(80) : key(30, 55)), far = Math.hypot(there[0] - hips[0], there[2] - hips[2]);
    const T0 = 0.28 + RISE[1] * Math.abs(HIP.over) / Math.PI + RISE[2] * Math.abs(HIP.yaw) / Math.PI + slid(far), after = (list) => { let t = T0; return list.map((d) => (t += d)); };
    let keys, stand;
    if (off) { // feet: [along, over the snow, degrees the sole stands up on its toe], the one that goes first, then the other
      const [a, b, c, d] = after([0.18, 0.26, 0.28, 0.20]); stand = 0.66;
      keys = [
        { t: T0, feet: [[0, 0, 72], [0, 0, 72]], hip: [0.52, 0.20], lean: [80, 84], hand: [1.16, 0.02], on: 0.5 },
        { t: a, feet: [[0, 0, 62], [0, 0, 66]], hip: [0.40, 0.48], lean: [36, 68], hand: [0.98, 0.02], on: 1 },
        { t: b, feet: [[stand, 0, 0], [0.04, 0, 56]], hip: [0.40, 0.58], lean: [46, 74], hand: [1.02, 0.04], on: 1 },
        { t: c, feet: [[stand, 0, 0], [stand, 0, 0]], hip: [0.44, 0.76], lean: [44, 66], hand: [1.02, 0.34], on: 0.4 },
        { t: d, feet: [[stand, 0, 0], [stand, 0, 0]], hip: [0.62, 0.84], lean: [18, 36], hand: [0.98, 0.6], on: 0 },
      ].map((k) => ({ ...k, hips: key(k.lean[0]), chest: key(k.lean[1]) }));
    } else { // side: towards the hill from the skis
      const [a, b, c, d] = after([0.20, 0.20, 0.24, 0.20]); stand = 0;
      keys = [
        { t: T0, edge: 24, hip: [-0.12, 0.20], side: 0.50, lean: [30, 40], over: [55, 42], hand: [[0.42, 0.62], [0.02, 0.86]], up: 0.02, on: 0.5 },
        { t: a, edge: 20, hip: [-0.14, 0.38], side: 0.38, lean: [38, 56], over: [34, 26], hand: [[0.44, 0.56], [0.06, 0.74]], up: 0.02, on: 1 },
        { t: b, edge: 14, hip: [-0.20, 0.56], side: 0.22, lean: [44, 64], over: [18, 14], hand: [[0.46, 0.44], [0.16, 0.60]], up: 0.04, on: 1 },
        { t: c, edge: 7, hip: [-0.18, 0.74], side: 0.06, lean: [42, 60], over: [6, 5], hand: [[0.42, 0.20], [0.26, 0.40]], up: 0.34, on: 0.4 },
        { t: d, edge: 0, hip: [-0.04, 0.84], side: 0, lean: [18, 36], over: [0, 0], hand: [[0.32, -0.25], [0.32, 0.25]], up: 0.6, on: 0 },
      ].map((k) => ({ ...k, hips: key(k.lean[0], k.over[0]), chest: key(k.lean[1], k.over[1]), ski: key(0, k.edge) }));
    }
    const foot = (i) => (i === first ? 0 : 1), at0 = V.sub([there[0], 0, there[2]], off ? V.mul(u, 0.52) : V.mul(w, 0.4 * hill)), end = V.add(at0, V.mul(u, stand));
    const from = { hips: HIP, chest: lies(P.chest, keys[0].chest, HIP), hp: hips, feet: S.map((k, i) => { const b = P[(off ? 'sh' : 'ski') + k]; return { ...lies(b, off ? key(keys[0].feet[foot(i)][2] + 17) : keys[0].ski, HIP), p: off ? world(b, ankle[i].rb) : world(b, local(b, UNDER[i])) }; }) };
    plan = { n, u, w, hill, key, keys, end: keys.at(-1).t, from, there: at0, off, foot, over: Math.min(1, Math.abs(HIP.over) / Math.PI), wear: off ? keys[3].t : undefined, stands: { q: frameOf(u, n, w), p: [end[0], ground(end[0], end[2]), end[2]] } };
    me.phase = 'rise'; me.t = 0;
  }
  const flow = (x) => x * x * (3 - 2 * x);
  function leadSkier(h) {
    const { n, u, w, hill, key, keys, from, there, over, off, foot } = plan, t = me.t; let i = 0; while (i < keys.length - 1 && t >= keys[i].t) i++;
    const b = keys[i], a = i ? keys[i - 1] : null, t0 = a ? a.t : 0, x = clamp((t - t0) / (b.t - t0)), e = flow(x), num = (f) => (a ? f(a) + (f(b) - f(a)) * e : f(b));
    const sure = i ? 1 : smooth(0, 0.3, x), high = i ? 0 : over * Math.sin(Math.PI * x) ** 2, base = [there[0], ground(there[0], there[2]), there[2]];
    const at = (along, side, d) => { const y = V.add(V.add(base, V.mul(u, along)), V.mul(w, side)); return V.add([y[0], ground(y[0], y[2]), y[2]], V.mul(n, d)); };
    const turned_ = (f, late) => { const k = 1 - flow(clamp((x - late) / (1 - 0.16))); return Q.mul(Q.axis(n, f.yaw * k), Q.mul(Q.axis(u, f.over * k), Q.mul(Q.mix(Q.id(), f.rest, k), f.to))); }, to = (part, late) => (a ? Q.mix(a[part], b[part], e) : turned_(from[part], late));
    twist(null, P.hips, turning(P.hips.q, to('hips', 0.08)), h, 2e-4, 380 * sure + 30); twist(null, P.chest, turning(P.chest.q, to('chest', 0)), h, 3e-4, 280 * sure + 30);
    const hp = at(num((k) => k.hip[0]), num((k) => (k.side || 0) * hill), num((k) => k.hip[1]) + 0.10 * high); join(null, null, P.hips, [0, 0, 0], V.sub(a ? hp : lerp(from.hp, hp, e), P.hips.p), h, 2e-5, 2600 * sure + 150);
    for (let j = 0; j < 2; j++) {
      const k = S[j], F = from.feet[j], o = out[j];
      if (off) {
        const swings = a ? Math.abs(a.feet[foot(j)][0] - b.feet[foot(j)][0]) > 0.3 : false, z = swings ? clamp(x / 0.85) : x, ez = flow(z), of = (q, m) => q.feet[foot(j)][m], g = (m) => (a ? of(a, m) + (of(b, m) - of(a, m)) * ez : of(b, m)); // (a step is down before the next thing begins)
        const T = g(2) * D, c = Math.cos(T), s = Math.sin(T), sh = P['sh' + k], lift = swings ? 0.10 * Math.sin(Math.PI * z) : 0;
        const y = at(g(0) + 0.14 - 0.21 * c + 0.11 * s, o * (0.12 + 0.4 * lift), 0.21 * s + 0.11 * c - GIVE + lift + 0.4 * high), r = Q.rot(sh.q, ankle[j].rb);
        twist(null, sh, turning(sh.q, a ? key(T / D + 17) : turned_(F, 0.12)), h, 3e-4, (a ? 170 : 70) * sure + 10); join(null, null, sh, r, V.sub(a ? y : V.add(lerp(F.p, y, e), V.mul(n, 0.3 * high)), V.add(sh.p, r)), h, 5e-5, (a ? 900 : 260) * sure + 40);
      } else {
        const b_ = P['ski' + k], y = at(0, o * 0.11, 0.01 + 0.4 * high), r = Q.rot(b_.q, local(b_, UNDER[j])); twist(null, b_, turning(b_.q, a ? Q.mix(a.ski, b.ski, e) : turned_(F, 0.12)), h, 1.5e-4, 260 * sure + 30); join(null, null, b_, r, V.sub(a ? y : V.add(lerp(F.p, y, e), V.mul(n, 0.3 * high)), V.add(b_.p, r)), h, 5e-5, 900 * sure + 60);
      }
    }
    const held = a ? a.on + (b.on - a.on) * e : smooth(0.55, 1, x) * b.on;
    if (held > 0.01) for (let j = 0; j < 2; j++) { // (with the skis on: the hand nearer the hill behind, the other ahead)
      const c = wrists[j], r = Q.rot(c.b.q, c.x), o = out[j], which = o === hill ? 1 : 0, y = off ? at(num((k) => k.hand[0]), o * 0.25, num((k) => k.hand[1]) + 0.09) : at(num((k) => k.hand[which][0]), num((k) => k.hand[which][1]) * hill, num((k) => k.up) + 0.09);
      join(null, null, c.b, r, V.sub(y, V.add(c.b.p, r)), h, 1e-4, 260 * held);
    }
  }
  const frameOf = (X, Y, Z) => { // the turn that brings x, y, z onto these
    const t = X[0] + Y[1] + Z[2]; let q;
    if (t > 0) { const s = 2 * Math.sqrt(t + 1); q = [(Y[2] - Z[1]) / s, (Z[0] - X[2]) / s, (X[1] - Y[0]) / s, s / 4]; }
    else if (X[0] > Y[1] && X[0] > Z[2]) { const s = 2 * Math.sqrt(1 + X[0] - Y[1] - Z[2]); q = [s / 4, (Y[0] + X[1]) / s, (Z[0] + X[2]) / s, (Y[2] - Z[1]) / s]; }
    else if (Y[1] > Z[2]) { const s = 2 * Math.sqrt(1 + Y[1] - X[0] - Z[2]); q = [(Y[0] + X[1]) / s, s / 4, (Z[1] + Y[2]) / s, (Z[0] - X[2]) / s]; }
    else { const s = 2 * Math.sqrt(1 + Z[2] - X[0] - Y[1]); q = [(Z[0] + X[2]) / s, (Z[1] + Y[2]) / s, s / 4, (X[1] - Y[0]) / s]; }
    return q;
  };
  function lead(h) {
    const { n, u, w, keys, from, there, over } = plan, t = me.t; let i = 0; while (i < keys.length - 1 && t >= keys[i].t) i++;
    const b = keys[i], a = i ? keys[i - 1] : null, t0 = a ? a.t : 0, x = clamp((t - t0) / (b.t - t0)), flow = (x) => x * x * (3 - 2 * x), e = flow(x), mixed = (k, j) => (a ? a[k][j] + (b[k][j] - a[k][j]) * e : b[k][j]);
    const sure = i ? 1 : smooth(0, 0.3, x), high = i ? 0 : over * Math.sin(Math.PI * x) ** 2; // (high: rolling over he draws the board up, and comes up on a shoulder)
    const low = (y) => [y[0], ground(y[0], y[2]), y[2]], base = low(there), up = (y, d) => V.add(low(y), V.mul(n, d));
    // on his way over: the shoulders first, then the hips, the board last
    const to = (part, late) => { if (a) return Q.mix(a[part], b[part], e); const f = from[part], k = 1 - flow(clamp((x - late) / (1 - 0.16))); return Q.mul(Q.axis(n, f.yaw * k), Q.mul(Q.axis(u, f.over * k), Q.mul(Q.mix(Q.id(), f.rest, k), f.to))); };
    for (const [part, late, soft, most] of [['board', 0.12, 1.5e-4, 420], ['hips', 0.08, 2e-4, 380], ['chest', 0, 3e-4, 280]]) twist(null, P[part], turning(P[part].q, to(part, late)), h, soft, most * sure + 30);
    const hp = up(V.add(base, V.mul(u, mixed('hip', 0))), mixed('hip', 1) + 0.10 * high), bp = up(base, 0.07 + 0.12 * Math.sin((a ? a.tilt + (b.tilt - a.tilt) * e : b.tilt) * D) + 0.62 * high);
    join(null, null, P.hips, [0, 0, 0], V.sub(a ? hp : lerp(from.hp, hp, e), P.hips.p), h, 2e-5, 2600 * sure + 150);
    join(null, null, P.board, [0, 0, 0], V.sub(a ? bp : V.add(lerp(from.bp, bp, e), V.mul(n, 0.52 * high)), P.board.p), h, 3e-5, 1500 * sure + 80);
    const held = a ? a.on + (b.on - a.on) * e : smooth(0.55, 1, x) * b.on;
    if (held > 0.01) for (let k = 0; k < 2; k++) { const c = wrists[k], r = Q.rot(c.b.q, c.x), y = up(V.add(V.add(base, V.mul(u, mixed('hand', 0))), V.mul(w, out[k] * 0.25)), mixed('hand', 1) + 0.09); join(null, null, c.b, r, V.sub(y, V.add(c.b.p, r)), h, 1e-4, 260 * held); }
  }

  // ---------- for the figure ----------
  function goal() {
    const F = me.frame, inv = Q.inv(F.q), here = (x) => Q.rot(inv, V.sub(x, F.p)), hq = Q.mul(inv, P.hips.q), cq = Q.mul(inv, P.chest.q), hips = world(P.hips, local(P.hips, A('pelvis')));
    // the back: the angles that bring the chest there (its four joints bend together)
    let s = euler(Q.mul(Q.inv(hq), cq)); for (let i = 0; i < 4; i++) { const e = turning(chestOf(hq, { bend: s[0], lean: s[1], twist: s[2] }), cq), l = Q.rot(Q.inv(hq), e); s = [clamp(s[0] - l[2], -0.6, 1.5), clamp(s[1] - l[0], -0.8, 0.8), clamp(s[2] + l[1], -0.9, 0.9)]; }
    const face = Q.mul(inv, P.head.q), g = normal(P.chest.p[0], P.chest.p[2]), under = [P.chest.p[0], ground(P.chest.p[0], P.chest.p[2]) - GIVE * 0.5, P.chest.p[2]], sn = Q.rot(inv, [g.x, g.y, g.z]);
    return {
      pelvis: { p: here(hips), q: hq }, spine: { bend: s[0], lean: s[1], twist: s[2] }, head: { look: Q.rot(face, [1, 0, 0]), up: Q.rot(face, [0, 1, 0]) },
      hands: S.map((k, i) => {
        const c = P.chest, home = world(c, shoulder[i].ra), hand = world(P['fo' + k], local(P['fo' + k], A('hand' + k))), el = world(P['up' + k], elbow[i].ra), r = V.add(Q.rot(Q.inv(c.q), V.sub(hand, home)), shift[i]), line = V.unit(V.sub(hand, home)), e = V.sub(el, home);
        return { on: 'shoulder', p: [r[0], r[1], r[2] * out[i]], elbow: V.unit(Q.rot(inv, V.sub(e, V.mul(line, V.dot(e, line))))), sure: 6, wrist: { roll: 8 * D, bend: (me.phase === 'rise' ? -38 * lean() : -6) * D, side: 0 } };
      }),
      shrug: [0, 1].map(() => ({ up: 0 })),
      ...(skis && skiing(inv, here)),
      feet: feet.map((f, i) => { const a = skis ? world(ankle[i].b, ankle[i].rb) : world(P.board, ankle[i].ra), h = world(P['th' + S[i]], local(P['th' + S[i]], A('thigh' + S[i]))), k = world(P['th' + S[i]], knee[i].ra), line = V.unit(V.sub(a, h)), e = V.sub(k, h); return { ...(skis ? now_[i] : f), knee: V.unit(Q.rot(inv, V.sub(e, V.mul(line, V.dot(e, line))))), sure: 6 }; }),
      fingers: [0, 1].map((i) => (skis && gear[2 + i].off === undefined ? { curl: [0.75, 0.85, 0.9, 0.9, 0.9], spread: 0 } : { curl: [0.05, 0.16, 0.22, 0.28, 0.32].map((a, j) => a + 0.12 * odd[(i * 3 + j) % 12]), spread: 0.45 })),
      snow: { p: here(under), n: sn, over: 0.05, soft: 0.03, hand: [0.09, 0.17] },
    };
  }
  // the skier's boots, on his skis or off them; skis and poles wherever they are. The boot is stiff: what the shin leans the boot (and a ski on it) goes too
  let now_ = null;
  function skiing(inv, here) {
    const on = S.map((k) => P['ski' + k].off === undefined), under = S.map((k, i) => { const b = P['ski' + k]; return { p: here(world(b, local(b, UNDER[i]))), q: Q.mul(inv, b.q) }; });
    now_ = S.map((k, i) => (on[i] ? { p: V.add(under[i].p, Q.rot(under[i].q, skis.ankle)), q: under[i].q } : { p: here(world(P['sh' + k], ankle[i].rb)), q: Q.mul(Q.mul(inv, P['sh' + k].q), BOOT) })); const foot = now_;
    return { skis: under, worn: on, poles: S.map((k) => { const b = P['pole' + k]; return { held: b.off === undefined, at: here(world(b, local(b, [0, 0, 0]))), dir: Q.rot(inv, Q.rot(b.q, [0, -1, 0])) }; }),
      shell: { side: 4, turn: [-19, -2], foot(i, by) { const q = Q.mul(foot[i].q, Q.axis([1, 0, 0], by)); if (on[i]) { under[i].q = q; under[i].p = V.sub(foot[i].p, Q.rot(q, skis.ankle)); } return { p: foot[i].p, q }; } } };
  }
  const lean = () => { const k = plan.keys, t = me.t; return smooth(0.5 * k[0].t, k[1].t, t) * (1 - smooth(k[2].t, k[4].t, t)); }; // how much of his weight is on his hands
  return me;
}

// from one goal to another, t 0..1: out of a fall and into the ride's own
export function mixGoals(a, b, t) {
  if (b.skis) return mixSkiing(a, b, t);
  const m = (x, y) => (x ?? 0) + ((y ?? 0) - (x ?? 0)) * t, v = (x, y) => V.mix(x, y, t), u = (x, y) => V.unit(V.mix(x, y, t));
  return {
    ...b, pelvis: { p: v(a.pelvis.p, b.pelvis.p), q: Q.mix(a.pelvis.q, b.pelvis.q, t) }, spine: { bend: m(a.spine.bend, b.spine.bend), lean: m(a.spine.lean, b.spine.lean), twist: m(a.spine.twist, b.spine.twist) },
    head: { look: u(a.head.look, b.head.look), up: u(a.head.up, b.head.up) },
    hands: b.hands.map((h, i) => { const o = a.hands[i]; return { ...h, p: v(o.p, h.p), elbow: u(o.elbow, h.elbow), sure: m(o.sure ?? 1, h.sure ?? 1), wrist: { ...h.wrist, roll: m(o.wrist.roll, h.wrist.roll), bend: m(o.wrist.bend, h.wrist.bend), side: m(o.wrist.side, h.wrist.side), much: (h.wrist.much ?? 1) * t } }; }),
    shrug: b.shrug.map((s, i) => ({ up: m(a.shrug[i].up, s.up) })), feet: b.feet.map((f, i) => ({ ...f, knee: u(a.feet[i].knee, f.knee), sure: m(a.feet[i].sure ?? 1, f.sure ?? 1) })),
    fingers: b.fingers.map((f, i) => ({ curl: f.curl.map((c, j) => m(a.fingers[i].curl[j], c)), spread: m(a.fingers[i].spread, f.spread) })),
    snow: { p: v(a.snow.p, b.snow.p), n: u(a.snow.n, b.snow.n), over: m(a.snow.over, b.snow.over), soft: m(a.snow.soft, b.snow.soft ?? 0.13), hand: b.snow.hand, slide: b.snow.slide, deep: b.snow.deep, slides: t }, boots: b.boots?.map((d) => d + 40 * (1 - t)), balance: b.balance && { ...b.balance, share: (b.balance.share ?? 1) * t },
  };
}

// ...a skier's: the skis from where they are to where they run, the boots with them, the fists round the poles again
// (a.hands need `aim`: how the hands were, aimOf)
function mixSkiing(a, b, t) {
  const m = (x, y) => (x ?? 0) + ((y ?? 0) - (x ?? 0)) * t, v = (x, y) => V.mix(x, y, t), u = (x, y) => V.unit(V.mix(x, y, t));
  const ankle = b.skis.map((k, i) => Q.rot(Q.inv(k.q), V.sub(b.feet[i].p, k.p))), skis = b.skis.map((k, i) => { const f = a.skis[i], at = (by) => { const to = k.at(by); return { p: v(f.p, to.p), q: Q.mix(Q.mul(f.q, Q.axis([1, 0, 0], by)), to.q, t) }; }; return { ...at(0), at }; }), foot = (i) => V.add(skis[i].p, Q.rot(skis[i].q, ankle[i]));
  return {
    ...b, skis, pelvis: { p: v(a.pelvis.p, b.pelvis.p), q: Q.mix(a.pelvis.q, b.pelvis.q, t) }, spine: { bend: m(a.spine.bend, b.spine.bend), lean: m(a.spine.lean, b.spine.lean), twist: m(a.spine.twist, b.spine.twist) },
    head: { look: u(a.head.look, b.head.look), up: u(a.head.up, b.head.up) },
    hands: b.hands.map((h, i) => { const o = a.hands[i]; return { ...h, p: v(o.p, h.p), elbow: u(o.elbow, h.elbow), sure: m(o.sure ?? 1, h.sure ?? 1), ...(h.down && { down: h.down * t }), ...(o.aim && { aim: { along: u(o.aim.along, h.aim.along), back: u(o.aim.back, h.aim.back) } }) }; }),
    feet: b.feet.map((f, i) => ({ p: foot(i), q: skis[i].q, knee: u(a.feet[i].knee, f.knee), sure: m(a.feet[i].sure ?? 1, f.sure ?? 1) })),
    fingers: b.fingers.map((f, i) => ({ curl: f.curl.map((c, j) => m(a.fingers[i].curl[j], c)), spread: m(a.fingers[i].spread, f.spread) })),
    snow: { p: v(a.snow.p, b.snow.p), n: u(a.snow.n, b.snow.n), over: m(a.snow.over, b.snow.over), soft: m(a.snow.soft, b.snow.soft ?? 0.13) }, boots: b.boots?.map((d) => d + 40 * (1 - t)), legs: b.legs && [m(0.2, b.legs[0]), m(0.9, b.legs[1])],
    balance: b.balance && { ...b.balance, share: (b.balance.share ?? 1) * t }, shell: b.shell && { ...b.shell, foot(i, by) { Object.assign(skis[i], skis[i].at(by)); return { p: foot(i), q: skis[i].q }; } },
  };
}
// how a hand is held just now, as figure-joints.js takes it (hands' aim): its knuckles and its back against the chest, outwards on its own side
export function aimOf(joints, i) {
  const k = 'LR'[i], o = i ? 1 : -1, A = (n) => joints.at[joints.index[n + k]], along = V.unit(V.sub(A('middle0'), A('hand'))), back = V.unit(V.mul(V.cross(along, V.unit(V.sub(A('index0'), A('little0')))), o)), turn = Q.mul(Q.inv(joints.turnOf('chest2')), joints.turnOf('hand' + k));
  const [p, q] = [along, back].map((x) => { const r = Q.rot(turn, x); return [r[0], r[1], r[2] * o]; }); return { along: p, back: q };
}

// the short slow motion at the hit: update(dt, thrown) -> how fast time goes. dt: real seconds; thrown: the body, while there is one in the air
export function createPace({ slow = 0.3, lasts = 0.5 } = {}) {
  let t = 9, was = false;
  return {
    update(dt, on) { if (on && !was) t = 0; else t += dt; was = on; return t > lasts ? 1 : 1 - (1 - slow) * smooth(-0.01, 0.05, t) * (1 - smooth(0.62 * lasts, lasts, t)); },
    reset() { t = 9; was = false; },
  };
}
