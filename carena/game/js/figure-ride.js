// How the new snowboarder rides: from what the board is doing to where the body wants to be, sixty times a second or six.
// Pure JS: runs in Node tests. Everything here is in the figure's own frame, tipped with the board: +x toes, +y up, -z the nose.
//
// createRide({ seed, gravity, ground }) -> { update(s, dt) -> goal, now }
//   ground: (x, z) -> the snow's height: he then rides the big way (BIG below, tasks/plan-rider-real.md) and sees his landings coming
//   gravity: the board's own pull (board.js g), m/s2: with less than that he would lean too far in every turn
//   s: the board's state (board.js). dt: since the last one (0: stand there at once). update(s, dt, sunk): m the board is down in loose snow,
//   which so stands higher round him: his hands and hips keep off its top
//   goal: for figure-joints.js solve(). now: what it is feeling and doing, for tests. now.raise, now.rear, now.flat, now.behind: in a grab, m the board comes up to him, rad the end that goes first lifts, how much less it is on its edge, rad it goes up behind him; now.middle, now.flies: where his weight is in that hold, and where it stays (rider.js)
//
// 1. What the body feels: gravity and the pull of the turn, as a direction to stand along. The body's weight goes over the edge
//    along that, not along the board: the board is rolled under the body, and the body follows.
// 2. Where it would settle: a handful of ways of standing (POSES), mixed by how far over it is and how long the turn has held.
// 3. How it gets there: every part on a spring of its own, quick for the eyes, slow and loose for the arms, so a movement
//    starts in the head, goes down through the chest and hips, and the hands come last.
// 4. What makes it a person: no two turns the same (a new throw of the dice each turn), and it is never quite still.
import { Q, V, chestOf } from './figure-joints.js';
import { FEET, CENTRED } from './figure-poses.js';
import { HOLDS, createGrabs } from './figure-grabs.js';
import { PRESS, tipped, bent } from './nose-turn.js';

const D = Math.PI / 180, G = 9.81, STEP = 1 / 120;
const STRIDE = 0.8; // s from one skating push to the next (board.js pushPeriod)
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, t) => a + (b - a) * t;
const rise = (x, a, b) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };

// ---------- the ways of standing ----------
// down: m the hips are under standing tall. hips, twist: degrees turned to the nose, the hips against the board and the chest against the hips.
// tip: degrees the hips' bowl tips forward. bend, lean: the spine forward, and to the nose. knees: apart (+) or driven in (-).
// L (front), R (rear): the hand from its shoulder [ahead, up, outwards], m. shrug: shoulders up. curl: fingers, 0 open to 1 a fist
export const POSES = {
  // going straight: soft in the knees, folded a little forward, open to the nose, arms hanging easy
  glide: { down: 0.2, hips: 25, tip: 13, bend: 24, lean: 3, twist: 16, knees: 0.25, L: [0.27, -0.34, 0.20], R: [0.08, -0.36, 0.25], shrug: 0, curl: 0.12 },
  // ...and two more he drifts into and out of on a long straight: lower, hands ahead, feeling for the next turn; taller, one arm loose behind
  low: { down: 0.29, hips: 29, tip: 17, bend: 32, lean: 6, twist: 17, knees: 0.32, L: [0.33, -0.29, 0.20], R: [0.10, -0.35, 0.29], shrug: 0, curl: 0.18 },
  tall: { down: 0.11, hips: 34, tip: 8, bend: 14, lean: -3, twist: 22, knees: 0.15, L: [0.19, -0.40, 0.19], R: [-0.10, -0.40, 0.23], shrug: 0, curl: 0.05 },
  // between two turns: up tall and light
  light: { down: -0.04, hips: 20, tip: 6, bend: 9, lean: 0, twist: 13, knees: 0.15, L: [0.20, -0.38, 0.24], R: [0.04, -0.40, 0.26], shrug: 0.06, curl: 0.05 },
  // Over an edge the arms are never a pair: one reaches, the other is folded or trails. Two ways of doing each, mixed anew every turn.
  // over the toes: almost kneeling, the chest folded over the knees, the front hand down to the snow, the back arm bent behind him, elbow high
  toe: { down: 0.21, hips: 20, tip: 12, bend: 24, lean: 10, twist: 22, knees: 0, L: [0.30, -0.26, 0.30], R: [-0.12, -0.20, 0.33], shrug: 0.03, curl: 0.1 },
  // ...or folded further, turned to the nose, the back hand down to the snow in front of the knee
  toe2: { down: 0.18, hips: 14, tip: 14, bend: 26, lean: 4, twist: 30, knees: 0.05, L: [0.34, -0.24, 0.26], R: [0.12, -0.26, 0.36], shrug: 0.03, curl: 0.15 },
  // over the heels: hips far out over the snow on long legs, folded forward against it, the front arm stretched to where it goes, the back one left trailing behind the hip
  heel: { down: 0.13, hips: 30, tip: 18, bend: 32, lean: -8, twist: 32, knees: 0.25, L: [0.16, -0.17, 0.44], R: [-0.22, -0.24, 0.26], shrug: 0.02, curl: 0.1 },
  // ...or sat down low over the board, the front hand ahead of him, the back one carried out over the tail
  heel2: { down: 0.23, hips: 38, tip: 14, bend: 23, lean: 3, twist: 25, knees: 0.38, L: [0.30, -0.25, 0.28], R: [-0.12, -0.16, 0.36], shrug: 0.02, curl: 0.15 },
  // the bottom of a hard turn, on top of either: pressed down small
  press: { down: 0.12, hips: 0, tip: 5, bend: 10, lean: 2, twist: 3, knees: 0.05, L: [0, -0.03, 0], R: [0, 0, 0.03], shrug: 0, curl: 0.1 },
  // a jump. Held: right down over the board, arms swung back. Let go: long, arms thrown up. In the air: the board pulled up under him
  load: { down: 0.41, hips: 24, tip: 24, bend: 36, lean: -2, twist: 12, knees: 0.3, L: [0.06, -0.47, 0.15], R: [-0.22, -0.42, 0.16], shrug: 0, curl: 0.35 },
  push: { down: 0.02, hips: 22, tip: 0, bend: 3, lean: 3, twist: 14, knees: 0.1, L: [0.36, -0.08, 0.20], R: [0.22, -0.05, 0.26], shrug: 0.1, curl: 0.05 },
  // standing about: tall, the weight sunk into one leg or the other. hip: the front hand resting on the hip
  stand: { down: -0.035, hips: 17, tip: 4, bend: 8, lean: 0, twist: 14, knees: 0.12, L: [0.09, -0.45, 0.16], R: [0.05, -0.46, 0.16], shrug: 0, curl: 0.18 },
  hip: { down: -0.03, hips: 22, tip: 2, bend: 6, lean: -4, twist: 10, knees: 0.1, L: [0.03, -0.33, 0.10], R: [0.07, -0.46, 0.15], shrug: 0.02, curl: 0.3 },
  // skating: over the front foot, turned to where he goes, the back foot out on the snow
  skate: { down: 0.14, hips: 50, tip: 14, bend: 20, lean: 0, twist: 14, knees: 0.05, L: [0.12, -0.45, 0.09], R: [0.12, -0.45, 0.09], shrug: 0, curl: 0.25 },
  // stopping, the board across. On the heels: sat right back against it, both hands ahead. On the toes: hips over the edge, looking back over the front shoulder
  stopHeel: { down: 0.31, hips: 6, tip: 20, bend: 30, lean: 0, twist: 3, knees: 0.35, L: [0.36, -0.22, 0.20], R: [0.31, -0.26, 0.22], shrug: 0.02, curl: 0.1 },
  stopToe: { down: 0.19, hips: 12, tip: 2, bend: 15, lean: 3, twist: 26, knees: 0.1, L: [0.17, -0.36, 0.24], R: [0.14, -0.36, 0.26], shrug: 0.02, curl: 0.1 },
  // turning in the air: a spin with the arms drawn in, a flip rolled up small, hands to the knees
  spin: { down: 0.27, hips: 20, tip: 12, bend: 22, lean: 0, twist: 10, knees: 0.3, L: [0.27, -0.30, 0.05], R: [0.22, -0.32, 0.07], shrug: 0.02, curl: 0.5 },
  ball: { down: 0.46, hips: 14, tip: 28, bend: 46, lean: 0, twist: 6, knees: 0.4, L: [0.36, -0.34, 0.10], R: [0.32, -0.36, 0.12], shrug: 0.03, curl: 0.4 },
  // down after a fall: stiff and straight, arms a little out (your call: a posed sprawl never looked like a person). up: small over the board, then he stands
  flat: { down: -0.05, hips: 10, tip: 0, bend: 3, lean: 0, twist: 4, knees: 0.1, L: [0.06, -0.38, 0.28], R: [0.06, -0.38, 0.28], shrug: 0.03, curl: 0.3 },
  up: { down: 0.40, hips: 16, tip: 24, bend: 36, lean: 0, twist: 8, knees: 0.35, L: [0.34, -0.36, 0.14], R: [0.28, -0.38, 0.16], shrug: 0, curl: 0.3 },
  tuck: { down: 0.33, hips: 26, tip: 16, bend: 26, lean: 2, twist: 16, knees: 0.35, L: [0.28, -0.30, 0.22], R: [0.00, -0.24, 0.32], shrug: 0.02, curl: 0.15 },
};
// The same, seen from far behind on the mountain, for a rider in real clothes: nearly standing, the knees half bent and the hips well over them,
// the arms long and clear of the body, never folded behind it. Down deep only for a moment: in a hard turn, on landing, before a jump.
export const BIG = {
  glide: { down: 0.03, hips: 28, tip: 19, bend: 19, lean: 3, twist: 22, knees: 0.4, L: [0.20, -0.42, 0.20], R: [0.14, -0.35, 0.36], shrug: 0, curl: 0.12 },
  low: { down: 0.10, hips: 30, tip: 24, bend: 26, lean: 5, twist: 22, knees: 0.45, L: [0.28, -0.38, 0.18], R: [0.16, -0.34, 0.37], shrug: 0, curl: 0.18 },
  tall: { down: 0.01, hips: 34, tip: 12, bend: 14, lean: -3, twist: 26, knees: 0.3, L: [0.14, -0.45, 0.18], R: [0.06, -0.40, 0.32], shrug: 0, curl: 0.05 },
  light: { down: 0.02, hips: 20, tip: 9, bend: 11, lean: 0, twist: 13, knees: 0.2, L: [0.20, -0.40, 0.22], R: [0.08, -0.38, 0.32], shrug: 0.04, curl: 0.05 }, // up between two turns, the knees never locked
  // Over an edge the arms are a tightrope walker's pole, long and wide: the one on the inside down to the snow, the other up and out over the other side.
  // kneeling into it: the hips stay long, the back folds; the back hand down to the snow, the front arm out behind him
  toe: { down: 0.285, hips: 20, tip: 5, bend: 32, lean: 9, twist: 22, knees: 0, L: [-0.08, -0.24, 0.46], R: [0.34, -0.12, 0.36], shrug: 0.03, curl: 0.1 },
  toe2: { down: 0.265, hips: 16, tip: 7, bend: 32, lean: 4, twist: 28, knees: 0.05, L: [0.06, -0.22, 0.46], R: [0.30, -0.18, 0.36], shrug: 0.03, curl: 0.15 },
  // sat out over the snow, chest up: the front hand down to it behind him, the back arm out over the toes, above the shoulder
  heel: { down: 0.05, hips: 30, tip: 33, bend: 33, lean: -6, twist: 32, knees: 0.32, L: [0.00, -0.22, 0.46], R: [0.08, 0.24, 0.48], shrug: 0.02, curl: 0.1 },
  heel2: { down: 0.09, hips: 34, tip: 30, bend: 30, lean: 1, twist: 28, knees: 0.45, L: [0.06, -0.26, 0.42], R: [0.16, 0.18, 0.47], shrug: 0.02, curl: 0.15 },
  // braking on the heels: the arms stay the pole they are in the turn, the front one long and low behind him, the back one out over the toes; not both hands gathered in front
  stopHeel: { ...POSES.stopHeel, L: [0.06, -0.26, 0.44], R: [0.20, 0.02, 0.46] },
  press: { down: 0.07, hips: 0, tip: 3, bend: 8, lean: 2, twist: 3, knees: 0.05, L: [0, 0, 0], R: [0, 0, 0], shrug: 0, curl: 0.1 },
  pressHeel: { down: 0.02, hips: 0, tip: 4, bend: 4, lean: 3, twist: 3, knees: 0.05, L: [0, 0, 0], R: [0, 0, 0], shrug: 0, curl: 0.1 }, // stretched against the pull, not sat down by it
  tuck: { down: 0.20, hips: 28, tip: 18, bend: 24, lean: 2, twist: 20, knees: 0.5, L: [0.24, -0.34, 0.28], R: [0.06, -0.32, 0.38], shrug: 0.03, curl: 0.15 },
  spin: { ...POSES.spin, L: [0.28, -0.30, 0.30], R: [0.16, -0.26, 0.42] }, ball: { ...POSES.ball, L: [0.26, -0.26, 0.36], R: [0.20, -0.26, 0.40] }, // (turning in the air: the arms round him, not folded in front)
  // Holding the board, after the clip they picked (tasks/plan-tricks.md, Indy A): folded flat over his toes, the hips high out behind the heels, the back hand straight
  // down to the edge, the chest turned open and the front arm thrown up over his back. (R: only on its way there and back, ahead of his knees; the hand itself goes to HOLDS)
  indy: { down: 0.14, hips: 8, tip: 59, bend: 56, lean: 4, twist: 28, knees: 0.6, L: [-0.40, 0.16, 0.26], R: [0.38, 0.28, 0.10], shrug: 0.02, curl: 0.05 },
  reach: { down: 0.03, hips: 26, tip: 10, bend: 16, lean: 0, twist: 20, knees: 0.4, L: [0.22, -0.34, 0.30], R: [0.04, -0.34, 0.36], shrug: 0.03, curl: 0.1 },
  land: { down: 0.22, hips: 30, tip: 24, bend: 32, lean: 5, twist: 18, knees: 0.5, L: [0.28, -0.30, 0.32], R: [0.06, -0.26, 0.45], shrug: 0, curl: 0.2 },
  // standing and skating: the hands clear of wide trousers
  stand: { ...POSES.stand, L: [0.10, -0.44, 0.22], R: [0.07, -0.44, 0.24] }, hip: { ...POSES.hip, R: [0.08, -0.44, 0.24] },
  skate: { ...POSES.skate, L: [0.14, -0.43, 0.18], R: [0.14, -0.43, 0.18] },
};
// The mountain rider's hands. Never a fist, there is nothing to hold: the fingers hang open and easy, and open wide when a hand is used: over the snow,
// out to where he goes, for balance up in the air, to catch himself. curl of thumb, index .. little; wrist: degrees, + towards the palm
const EASY = [-0.08, 0.07, 0.13, 0.19, 0.25], WIDE = [-0.24, -0.06, -0.03, 0, 0.04];
export { HOLDS };
const GO = [0.21, 0.2], HOME = 0.3; // s: down to it, and open again
const towards = (P, to, w) => { if (w > 0) { for (const k of KEYS) P[k] += (to[k] - P[k]) * w; for (const h of 'LR') for (let i = 0; i < 3; i++) P[h][i] += (to[h][i] - P[h][i]) * w; } };
const KEYS = ['down', 'hips', 'tip', 'bend', 'lean', 'twist', 'knees', 'shrug', 'curl'];
const blend = (W, w) => {
  const o = { L: [0, 0, 0], R: [0, 0, 0] }; for (const k of KEYS) o[k] = 0;
  for (const [n, a] of Object.entries(w)) if (a) { const P = W[n]; for (const k of KEYS) o[k] += P[k] * a; for (const h of 'LR') for (let i = 0; i < 3; i++) o[h][i] += P[h][i] * a; }
  return o;
};

// ---------- springs ----------
// each part's own: w how quick (rad/s), z how damped (under 1 it goes past and comes back)
const SPRINGS = {
  tip: [11, 0.9], fore: [6, 0.9], over: [15, 1],
  down: [11.5, 0.5], hips: [7.4, 0.6], tipBowl: [7.5, 0.65], bend: [6.6, 0.46], lean: [5.8, 0.42], twist: [7.6, 0.45], knees: [8, 0.5],
  Lx: [6.6, 0.44], Ly: [6, 0.42], Lz: [6.4, 0.44], Rx: [5, 0.5], Ry: [4.8, 0.48], Rz: [5, 0.5], shrug: [8, 0.7], curl: [5, 0.9],
  gLx: [10, 0.55], gLy: [9.5, 0.55], gRx: [9, 0.5], gRy: [8.6, 0.5], // the arms' own weight, following the shoulders (across the slope, and up)
  lookYaw: [15, 0.85], lookDown: [7, 0.8], foot: [4.5, 0.75],
  oL: [9.5, 0.7], oR: [8.6, 0.7], qL: [5.6, 0.75], qR: [5, 0.75], wL: [8.5, 0.6], wR: [6.5, 0.5], pL: [7, 0.9], pR: [6, 0.9], // the hands (the mountain's): how open, the thumb's side first and the little finger's after; the wrist; how far the palm is turned down
};

// the mountain's arms: held, not hanging
const FIRM = { Lx: [10, 0.75], Ly: [10, 0.72], Lz: [10, 0.75], Rx: [9, 0.78], Ry: [9, 0.75], Rz: [9, 0.78] }, LEAD = 0.5; // how far ahead of the body they are

const PLANT = -0.06; // m along the board from its middle: where the skating foot lands

// a set of them (the skier's too, figure-ski.js): S each one's place and speed, pull(k, to, h, jump) one step towards `to`, exact for a target that holds still
export function createSprings(all) {
  const S = Object.fromEntries(Object.entries(all).map(([k, [w, z]]) => [k, { x: 0, v: 0, w, z }]));
  const pull = (k, to, h, jump) => {
    const s = S[k]; if (jump) { s.x = to; s.v = 0; return; }
    const e = Math.exp(-s.z * s.w * h), d = s.x - to;
    if (s.z >= 0.999) { const b = s.v + s.w * d; s.x = to + (d + b * h) * e; s.v = (s.v - s.w * b * h) * e; return; }
    const f = s.w * Math.sqrt(1 - s.z * s.z), c = Math.cos(f * h), q = Math.sin(f * h), b = (s.v + s.z * s.w * d) / f;
    s.x = to + e * (d * c + b * q); s.v = e * (s.v * c - (s.z * s.v * s.w + s.w * s.w * d) / f * q);
  };
  return { S, pull };
}

export function createRide({ seed = 1, gravity = G, ground = null } = {}) {
  const big = !!ground, W = big ? { ...POSES, ...BIG } : POSES, MORE = big ? { turn: 1.6, loose: 1.3 } : { turn: 1, loose: 1 };
  let dice = 1, bones = 1; const reseed = () => { dice = seed * 7919 % 2147483647 || 1; bones = (seed * 104729 + 17) % 2147483647 || 1; }; reseed(); // (back to the start: the same ride again, movement for movement)
  const roll = () => { dice = dice * 48271 % 2147483647; return dice / 2147483647 * 2 - 1; }; // -1..1
  const toss = () => { bones = bones * 48271 % 2147483647; return bones / 2147483647 * 2 - 1; }; // (standing about has its own, or it would shuffle the turns')
  const { S, pull } = createSprings(big ? { ...SPRINGS, ...FIRM } : SPRINGS), grabs = big ? createGrabs(W) : null;

  const set = big ? CENTRED : 0, now = { swing: 0, on: 0, onEnd: 1, pitch: 0, armToe: 0, armHeel: 0, tip: 0, over: 0, side: 0, held: 0, turns: 0, load: 1, light: 0, toe: 0, heel: 0 };
  let was = null, pullOf = [0, 0, 0], style = null, life = null;
  const WAYS = ['deep', 'reach', 'wing', 'open', 'fold', 'eyes'];
  const fresh = (k = 1) => Object.fromEntries(WAYS.map((w) => [w, roll() * k]));

  const read = (s) => ({ v: [s.velocity.x, s.velocity.y, s.velocity.z], n: [s.normal.x, s.normal.y, s.normal.z], h: s.heading, edge: (s.edgeAngle || 0) * (1 - (now.flat || 0)), speed: s.speed || 0, legs: s.legs ?? null, rest: s.legsRest ?? null, crouch: s.crouch || 0, air: !!s.airborne, airTime: s.airTime || 0, at: s.position, hold: s.jumpLoad || 0, pops: s.pops || 0,
    pushing: !!s.pushing && !s.airborne, pushes: s.pushes || 0, spin: s.airborne ? s.spinRate || 0 : 0, roll: s.airborne ? s.flipRate || 0 : 0, landed: s.lastTrick || null, grab: s.airborne ? s.grab || null : null, butter: s.butter || null });

  // the slope's own axes under the board: right (toes), out of the snow, ahead (nose)
  function axes(s) { let a = [Math.sin(s.h), 0, -Math.cos(s.h)]; a = V.unit(V.sub(a, V.mul(s.n, V.dot(a, s.n)))); return { r: V.cross(a, s.n), n: s.n, a }; }

  function step(s, accel, h, jump) {
    const A = axes(s), ease = (a, b, w) => jump ? b : a + (b - a) * (1 - Math.exp(-w * h));
    for (let i = 0; i < 3; i++) pullOf[i] = ease(pullOf[i], clamp(accel[i], -25, 25), 14);
    // ---- what it feels: the way to stand, and how heavy it is ----
    const f = s.air ? A.n : V.add([0, gravity, 0], pullOf), up = V.dot(f, A.n), need = Math.atan2(V.dot(f, A.r), Math.max(2, up));
    now.load = ease(now.load, s.air ? 0 : V.len(f) / gravity, 12);
    // over by the pull, as far as ankles and hips allow against the board (more to the toes: ankles bend that way)
    // (over as far as this, he folds at the hips and lets the board go further than he does: his seat stays off the snow)
    const low = Math.sign(need) * (Math.abs(need) < 0.66 ? Math.abs(need) : 0.66 + 0.24 * Math.tanh((Math.abs(need) - 0.66) / 0.24)), past = low - s.edge, may = past * Math.sign(s.edge || past) > 0 ? 8 * D : 20 * D;
    // (in the air nothing pulls: the board may tilt under him as it likes, his chest stays up; less so off the heels, the boots let the shins only so far forward)
    pull('tip', s.air ? (s.edge > 0 ? -0.62 : -0.35) * s.edge : may * Math.tanh(past / may), h, jump);
    pull('fore', s.air ? 0 : clamp(0.55 * Math.atan2(V.dot(f, A.a), Math.max(2, up)), -0.08, 0.08), h, jump);
    const lie = s.edge + S.tip.x; // the body's own lean against the slope
    now.tip = lie;
    // ---- where in the turn ----
    const side = s.air ? now.side : lie > 0.16 ? 1 : lie < -0.16 ? -1 : now.side;
    if (side !== now.side) { now.side = side; now.held = 0; now.turns++; style = fresh(); }
    const depth = Math.abs(lie); now.held = depth > 0.16 && !s.air ? now.held + h : Math.max(0, now.held - 2 * h);
    const toe = rise(lie, 0.06, 0.80), heel = rise(-lie, 0.06, 0.80), turning = toe + heel;
    now.toe = toe; now.heel = heel;
    // light as the body comes across: quick over the board, not in a turn yet
    now.way = jump ? 0 : ease(now.way, clamp((lie - now.lieWas) / h / 2.6, -1.3, 1.3), 9); now.cross = Math.min(1, Math.abs(now.way)); now.lieWas = lie; // way: towards the toes +
    now.light = s.air ? 0.6 : now.cross * (1 - rise(depth, 0.15, 0.62));
    // pressed: heavy, and longer into the turn
    const press = turning * clamp(0.55 * (now.load - 1.05) + 0.75 * rise(now.held, 0.25, 1.1), 0, 1.25); now.press = press;

    // on a straight: how he stands changes every few seconds, slowly
    const rising = Math.sign(lie) * now.way < 0 ? now.cross * (1 - now.light) : 0; // he starts up as the edge lets go, not once he is over the board
    const free = (1 - toe - heel) * (1 - now.light), M = life.mood; if ((M.next -= h) <= 0) { M.next = 1.9 + 0.9 * (roll() + 1); const k = (M.to + 1 + (roll() > 0 ? 1 : 0)) % 3; M.to = k; M.much = 0.75 + 0.25 * roll(); }
    M.low = ease(M.low, M.to === 1 ? M.much : 0, 2.6); M.tall = ease(M.tall, M.to === 2 ? M.much : 0, 2.6);
    const other = clamp((now.turns >> 1 & 1 ? 0.75 : 0.12) + 0.2 * style.eyes); // which of the two ways of standing over an edge: never the same twice running on one side
    const P = blend(W, { glide: free * (1 - M.low - M.tall), low: free * M.low, tall: free * M.tall, light: (1 - toe - heel) * now.light, toe: toe * (1 - other), toe2: toe * other, heel: heel * (1 - other), heel2: heel * other, press: big ? press * (1 - heel) : press, pressHeel: big ? press * heel : 0 }), y = style;
    // The mountain's arms keep his balance: they go where the turn is going, before the body does, as far as it is hard, and are still while it holds
    let hush = 1, a1 = 0, a2 = 0; if (big) { const aim = mix(lie, s.edge, 0.7) + LEAD * now.way; a1 = rise(aim, 0.06, 0.80); a2 = rise(-aim, 0.06, 0.80); const rest = 1 - a1 - a2, quick = Math.min(1, now.cross), A = blend(W, { glide: rest * (1 - quick) * (1 - M.low - M.tall), low: rest * (1 - quick) * M.low, tall: rest * (1 - quick) * M.tall, light: rest * quick, toe: a1 * (1 - other), toe2: a1 * other, heel: a2 * (1 - other), heel2: a2 * other }); P.L = A.L; P.R = A.R; hush = 0.45 * (1 - 0.85 * (a1 + a2)); }
    now.armToe = ease(now.armToe, a1, 9); now.armHeel = ease(now.armHeel, a2, 9);
    // changing edge: the arms are left behind by a body going the other way, float up and out, and swing in after it
    if (!big) { const swing = now.cross * (1 - 0.4 * depth); P.L[1] += (0.04 + 0.04 * y.wing) * swing; P.R[1] += (0.05 + 0.05 * y.reach) * swing; P.L[2] += 0.03 * swing; P.R[2] += 0.04 * swing;
    const back = clamp(-now.way * 0.07, -0.1, 0.1) * (1 - 0.3 * turning); P.L[0] += back; P.R[0] += 1.25 * back; }
    // ---- the body turns ahead of the board: chest first into the new turn, the hips after; weight to the front foot going in, to the back one coming out ----
    P.twist -= 11 * MORE.turn * now.way; P.hips -= 4 * MORE.turn * now.way; P.bend -= 7 * now.way;
    const fore = turning * (rise(now.held, 0, 0.25) - 1.7 * rise(now.held, 0.5, 1.4)); P.lean += 7 * fore;
    // the turn goes on unfolding while the edge is held: chest and front hand further round into it
    const on = turning * rise(now.held, 0.35, 1.7); P.twist += 9 * on; P.hips += 5 * on; if (!big) { P.L[0] -= 0.05 * on; P.L[1] -= 0.05 * toe * on; P.R[0] += 0.03 * on; P.R[1] -= 0.05 * on; }
    P.down *= 1 - 0.8 * rising; P.bend *= 1 - 0.4 * rising;
    // ---- no two turns alike ----
    P.down += 0.045 * y.deep * turning; P.bend += 6 * y.fold * turning; P.twist += 5 * y.open * turning; P.hips += 4 * y.open * turning; P.lean += 4 * y.reach * turning;
    const own = big ? 0.5 : 1; P.L[1] += 0.06 * y.wing * own; P.L[0] += 0.07 * y.reach * own; P.L[2] += 0.04 * y.fold * own; P.R[1] += 0.07 * y.reach * own; P.R[0] += 0.08 * y.open * own; P.R[2] -= 0.05 * y.wing * own;
    // ---- never quite still ----
    life.t += h; if ((life.next -= h) <= 0) { life.next = 0.7 + 0.45 * (roll() + 1); life.to = fresh(); }
    const calm = 0.55 + 0.45 * rise(s.speed, 2, 12), L = life.to, loose = MORE.loose * calm * (1.25 - 0.4 * turning);
    if (big) { const w = free * calm, sway = Math.sin(life.t * 1.35 + 0.8 * Math.sin(life.t * 0.5)); P.lean += 5 * sway * w; P.down += 0.03 * (0.5 - 0.5 * Math.cos(life.t * 1.9)) * w; now.sway = sway * w; } else now.sway = 0; // from foot to foot
    P.down += 0.032 * L.deep * loose + 0.004 * Math.sin(life.t * 1.7); P.lean += 5.5 * L.reach * loose; P.twist += 7 * L.open * loose; P.bend += 5 * L.fold * loose; P.hips += 4.5 * L.wing * loose;
    const idle = loose * hush; P.L[1] += 0.06 * L.wing * idle; P.L[0] += 0.07 * L.fold * idle; P.L[2] += 0.03 * L.open * idle; P.R[1] += 0.06 * L.reach * idle; P.R[0] += 0.07 * L.open * idle; P.R[2] += 0.045 * L.deep * idle;
    if (big) { P.L[1] += 0.07 * now.sway; P.R[1] -= 0.07 * now.sway; } // (over one foot, then the other: one hand comes up as the other goes down)
    // ---- the snow through the legs: bent as the board says they are; the trunk and arms ride it later ----
    const soak = s.legs === null || s.rest === null ? 0 : s.legs - s.rest; P.down += clamp(soak, -0.16, 0.2) * (soak < 0 ? 0.55 : big ? 0.5 : 0.8) * (1 - now.sink); P.bend += clamp(soak * (big ? 28 : 45), -5, 9) * (1 - now.sink);
    const duck = Math.max(0, s.crouch - 0.8 * s.hold) * (1 - 0.8 * now.swing); P.down += 0.14 * duck; P.bend += 14 * duck; // (crouch held; the jump's own bend is below)
    const ridden = big ? 1 - 0.85 * (a1 + a2) : 1 - 0.5 * turning; P.L[1] += clamp(-0.07 * (now.load - 1) + soak * 0.35, -0.08, 0.1) * ridden; P.R[1] += clamp(-0.08 * (now.load - 1) + soak * 0.4, -0.09, 0.12) * ridden;
    // faster: smaller, further forward
    const fast = rise(s.speed, 9, 20); P.down += (big ? 0.015 : 0.035) * fast; P.bend += (big ? 3 : 5) * fast; P.L[0] += 0.03 * fast;

    // ---- standing about ----
    const v = V.len(s.v), across = v > 0.3 ? V.dot(s.v, A.r) / v : 0, along = v > 0.3 ? V.dot(s.v, A.a) / v : 1; // across: sliding sideways, towards the toes +
    // which end of the board goes first: tail first he stands the other way round, the other shoulder leading, looking over the tail (not while he is still turning in the air)
    if (jump || v < 0.4 || (Math.abs(s.spin) < 1.5 && Math.abs(along) > 0.3 && v > 1 && !(now.got > 0))) now.end = v < 0.4 || along > 0 ? 1 : -1; const N = big ? s.butter : null, turns = !!N && N.turned !== N.to; now.lead = turns ? ease(now.lead, clamp(1.3 * along, -1, 1), 14) : ease(now.lead, now.end, 7); const L1 = now.lead, tailward = (1 - L1) / 2;
    now.still = ease(now.still, s.air || s.pushing ? 0 : 1 - rise(v, 0.5, 2.2), 3.5);
    const I = life.idle; if ((I.next -= h) <= 0) { I.next = 2.2 + 1.6 * (toss() + 1); I.foot = -Math.sign(I.foot || 1) * (0.6 + 0.4 * Math.abs(toss())); I.hip = I.foot > 0 && toss() > -0.3 ? 1 : 0; }
    if ((I.look -= h) <= 0) { I.look = 1.3 + 1.1 * (toss() + 1); const k = toss(); I.yaw = k > 0.35 ? 0.5 + 0.5 * k : k < -0.5 ? -0.25 : 0.1; I.down = toss() > 0.6 ? 0.35 : 0.04; }
    now.hip = ease(now.hip, now.still > 0.9 ? I.hip : 0, 3);
    towards(P, W.stand, now.still); towards(P, W.hip, now.hip * now.still); P.hips += 5 * I.foot * now.still; P.lean += 4 * I.foot * now.still; P.down += 0.004 * Math.sin(life.t * 1.9) * now.still;
    // ---- skating: a push lands (board.js pushes), the foot stays where it stepped while the board goes on, comes off its toes, swings through ----
    if (s.pushes !== now.pushes) { now.pushes = s.pushes; now.stride = 0; } else now.stride += h;
    now.out = jump ? +s.pushing : clamp(now.out + (s.pushing ? h / 0.22 : -h / 0.32)); now.skate = rise(now.out, 0, 1);
    const plant = PLANT - 0.18 * tailward, gone = 0.44 - 0.30 * tailward; // from where it lands to where it leaves the snow, back along the way he goes (tail first the free foot is the one ahead)
    const p = now.stride / STRIDE, beat = Math.cos(2 * Math.PI * (p - 0.38)); // +1 with the back leg furthest behind
    if (now.stride < 0.1) { now.hold = clamp((0.46 - 0.12 * tailward) / Math.max(0.5, v), 0.2 - 0.04 * tailward, 0.44); } // (as long on the snow as the leg reaches)
    const u = clamp((now.stride - now.hold) / (STRIDE - now.hold - 0.06)), swung = u * u * (3 - 2 * u); if (now.stride < now.hold) now.at = Math.min(gone, (now.stride <= h ? plant : now.at) + v * h); else now.at = mix(now.at, plant, 1 - Math.exp(-h * 11 * rise(u, 0, 0.3)));
    now.lift = now.stride < now.hold ? 0 : Math.sin(Math.PI * swung); now.toes = rise(now.at, gone - 0.32 + 0.14 * tailward, gone) * (1 - rise(u, 0.25, 0.6));
    towards(P, W.skate, now.skate); P.down += 0.045 * -beat * now.skate * -1; P.bend += 5 * -beat * now.skate; P.twist += 7 * beat * now.skate; P.lean += 3 * beat * now.skate;
    // ---- stopping: the board across the way he is sliding ----
    now.stop = ease(now.stop, s.air || N ? 0 : rise(Math.abs(across), 0.42, 0.88) * rise(v, 0.6, 2.6), 8); now.across = ease(now.across, across, 10);
    towards(P, W.stopHeel, now.stop * rise(now.across, 0.2, 0.6)); towards(P, W.stopToe, now.stop * rise(-now.across, 0.2, 0.6));
    // ---- a jump ----
    if (s.hold > 0) now.power = s.hold; if (s.pops !== now.pops) { now.pops = s.pops; now.kick = Math.max(0.35, now.power); now.since = 0; } now.since += h;
    now.sink = jump ? rise(s.hold, 0, 0.9) : ease(now.sink, s.air ? 0 : rise(s.hold, 0, 0.9), s.hold > 0 ? 16 : 24);
    const off = V.dot(s.v, A.n), long = now.kick * (1 - rise(now.since, 0.12, 0.30)); let high = s.air ? Math.max(now.since < 6 ? now.kick * rise(now.since, 0.14, 0.36) : 0, 0.4 * rise(s.airTime, 0.12, 0.4)) * (1 - rise(-off, 0.9, 2.8)) : 0, soon = big ? landing(s) : 0;
    if (big) { high = s.air ? Math.max(0.9 * rise(s.airTime, 0.08, 0.38), now.since < 6 ? now.kick * rise(now.since, 0.14, 0.36) : 0) * rise(soon, 0.2, 0.46) : 0; if (s.air) { now.drop = Math.max(0, -off); now.down0 = 0; now.fell = true; } else { if (now.fell) { now.fell = false; now.hit = rise(now.drop, 1.2, 7.5); now.down0 = 0; } now.down0 += h; } }
    towards(P, W.load, now.sink); towards(P, W.push, long); towards(P, W.tuck, high); now.high = high;
    if (big) {
      if (s.air) { // never still up there: the arms keep him level
        towards(P, W.reach, rise(s.airTime, 0.06, 0.2) * (1 - rise(soon, 0.14, 0.42)) * (1 - long)); const w = rise(s.airTime, 0.15, 0.6), a = Math.sin(life.t * 2.9), b = Math.sin(life.t * 2.3 + 1.7);
        P.lean += 6 * a * w; P.twist += 7 * b * w; P.L[1] += 0.05 * a * w; P.R[1] -= 0.05 * a * w; P.L[0] += 0.06 * b * w; P.R[0] -= 0.08 * b * w;
      } else towards(P, W.land, now.hit * (1 - 0.65 * heel) * rise(now.down0, 0, 0.09) * (1 - rise(now.down0, 0.26, 0.85)));
    } now.free = jump ? 0 : ease(now.free, Math.max(long, 0.4 * high), 14);
    // ---- turning in the air: eyes and chest lead a spin, the board comes after; a flip is rolled up while it turns, open again as it slows ----
    now.spin = ease(now.spin, clamp(s.spin / 7, -1.1, 1.1), 10); now.roll = ease(now.roll, clamp(s.roll / 6.5, -1.1, 1.1), 10); const turningAir = Math.abs(now.spin), rolling = Math.min(1, Math.abs(now.roll));
    towards(P, W.spin, Math.min(1, turningAir) * (1 - 0.7 * long)); 
    towards(P, W.ball, rolling * (1 - 0.8 * long)); if (now.roll < 0) { P.bend -= 16 * rolling; P.tip -= 8 * rolling; }
    // ---- a grab: he folds down as the board comes up, and has it; the hand goes last and comes away last ----
    if (big && (s.grab || now.reach > 0)) {
      const go = grabs.ask(s.grab, now.got, now.reach, h); now.grab = grabs.now; // (another one than he has hold of: that one is let go of first)
      if (go) { if (!(now.got > 0)) now.kept = now.ball = 0; now.kept += h; now.ball = Math.max(now.ball, rolling, Math.min(1, turningAir)); } now.got = clamp(now.got + (go ? h / GO[0] : -h / GO[1])); now.fold = rise(now.got, 0, 1); now.grip = rise(now.got, 0.3, 1);
      const g = now.fold, on = rise(now.kept, 0.1, 0.75), a = Math.sin(life.t * 2.9), b = Math.sin(life.t * 2.3 + 1.7), r = { L: P.L, R: P.R }, H = now.pose = grabs.look(now.kept, now.inside), own = 1 - H.set; now.reach = go ? Math.max(now.reach, rise(now.got, 0, 0.45)) : now.got > 0.3 ? now.reach : clamp(now.reach - h / HOME);
      P.L = [...P.L]; P.R = [...P.R]; towards(P, H.pose, g); for (const k of 'LR') { const w = H.share[k]; if (w > 0) { const m = V.mix(r[k], H.pose[k], now.reach); P[k] = w === 1 ? m : V.mix(P[k], m, w); } }
      P.L[0] += (0.22 * (1 - on) + 0.03 * b) * g * own; P.L[2] += 0.10 * (1 - on) * g * own; P.twist += (-12 * (1 - on) * own + 2.5 * b) * g; P.lean += 2 * a * g; now.hang = [a, b]; // (the front arm goes out ahead first, then up over his back; and nobody hangs up there quite still)
      if (now.inside && own) P.L = V.mix(P.L, H.inside, g * own); // (through his own eyes it would be all he sees)
    }
    // a landing that only just held: thrown about, arms out to catch it
    if (s.landed !== now.landed) { now.landed = s.landed; if (s.landed && s.landed.landing !== 'clean') now.wobble = s.landed.landing === 'sketchy' ? 0.8 : 1; } now.wobble *= Math.exp(-1.9 * h);
    const wob = now.wobble * (s.air ? 0 : 1); P.lean += 13 * wob * Math.sin(life.t * 9); P.twist += 9 * wob * Math.sin(life.t * 7 + 1); for (const k of 'LR') { P[k][2] += 0.13 * wob; P[k][1] += (0.10 + 0.06 * Math.sin(life.t * 8 + (k === 'L' ? 0 : 2))) * wob; }
    // ---- getting up: small over the board first, then up ----
    now.up += h; const small = 1 - rise(now.up, 0.35, 1.05); towards(P, W.up, small); now.small = small;
    const burst = now.kick * (1 - rise(now.since, 0.2, 0.5)); const springy = s.air ? 0 : now.light; S.down.w = mix(mix(SPRINGS.down[0], 16, springy), 25, burst); S.down.z = mix(SPRINGS.down[1], 0.9, springy); S.bend.w = mix(SPRINGS.bend[0], 14, burst); for (const k of ['Lx', 'Ly', 'Rx', 'Ry']) S[k].w = mix(mix((big ? FIRM : SPRINGS)[k][0], 17, now.skate), 15, burst);
    if (now.grab) { const g = now.fold; for (const k of ['down', 'bend', 'hips', 'tipBowl', 'lean', 'twist']) { S[k].w = mix(k === 'down' || k === 'bend' ? S[k].w : SPRINGS[k][0], 22 + 10 * now.ball, g); S[k].z = mix(k === 'down' ? S[k].z : SPRINGS[k][1], 0.85, g); } S.tip.w = mix(SPRINGS.tip[0], 24, g * now.ball); if (!(now.got > 0 || now.reach > 0)) { now.grab = now.pose = null; grabs.end(); } } // (into it and out of it at once: a jump is short)

    // tail first, mirrored; what follows goes by the real left and right
    P.hips *= L1 * (1 - 0.45 * tailward * now.skate); P.twist *= L1; P.lean *= L1; const pl = P.L, pr = P.R; P.L = V.mix(pl, pr, tailward); P.R = V.mix(pr, pl, tailward);
    // ---- a turn on the nose or the tail: his weight goes over that foot, the chest and the arms go round first and the board comes after ----
    now.on = N ? N.on * (1 - now.fold) : 0; if (N) now.onEnd = N.end; now.pitch = N ? tipped(N) * (1 - now.fold) : 0; now.swing = jump ? 0 : ease(now.swing, turns ? 1 : 0, turns ? 16 : 6);
    if (now.swing > 1e-3) {
      const k = now.swing, first = turns ? N.way * rise(Math.abs(N.to - N.turned), 0.1, 1.3) : 0, on = now.on;
      P.twist -= 24 * first * k; P.hips -= 9 * first * k; P.lean += 12 * now.onEnd * on; P.down += 0.05 * k + 0.03 * on; P.bend += 5 * on; P.knees += 0.15 * on;
      for (const h of 'LR') { const o = h === 'L' ? 1 : -1, low = o === now.onEnd; P[h] = V.mix(P[h], now.inside ? [0.1 + 0.08 * o * first, -0.46, 0.2] : [0.12 + 0.2 * o * first, low ? -0.3 : -0.06, low ? 0.38 : 0.47], 0.9 * k); } // (the arm on that side low, the other one high: they keep him over it. Through the eyes both low, or one stands across the view)
    }
    const round = now.spin * (1 - 0.8 * now.fold); P.twist -= 20 * round; P.hips -= 7 * round; if (s.air) { const under = rise(s.edge, 0.3, 0.95); P.bend -= 16 * under; P.tip -= 10 * under; } // (the board well over under his toes: folded the less, or he hangs face down)
    const arms = beat * now.skate; P.R[0] += 0.20 * arms; P.L[0] -= 0.20 * arms; P.R[1] += 0.05 * arms; P.L[1] -= 0.05 * arms; // (each arm with the other leg)

    pull('down', clamp(P.down, P.down < 0 ? -0.07 : 0, 0.47), h, jump); pull('hips', P.hips, h, jump); pull('tipBowl', P.tip, h, jump);
    for (const k of ['bend', 'lean', 'twist', 'knees', 'shrug', 'curl']) pull(k, P[k], h, jump);
    // an arm hangs from a body that is being pushed about: thrown a little against it, back by its spring
    const shove = clamp(S.down.v, -1.5, 1.5) * 0.035;
    for (const k of 'LR') { pull(k + 'x', P[k][0], h, jump); pull(k + 'y', P[k][1] + shove, h, jump); pull(k + 'z', P[k][2], h, jump); }
    const tall = 1.3 - S.down.x, sx = Math.sin(lie) * tall, sy = Math.cos(lie) * tall; pull('gLx', sx, h, jump); pull('gRx', sx, h, jump); pull('gLy', sy, h, jump); pull('gRy', sy, h, jump); now.shoulder = [sx, sy];
    if (big) for (const k of 'LR') { // what each hand is doing: the front one feels ahead, the back one hangs behind
      const f = k === 'L' ? 1 - tailward : tailward, turned = Math.min(1, Math.max(turningAir, rolling)) * (1 - 0.7 * long), caught = s.air ? 0 : now.hit * (1 - rise(now.down0, 0.22, 0.8));
      let o = 0.4 + 0.2 * M.low * free + 0.14 * (k === 'L' ? L.wing : L.reach) * loose, w = mix(12, -6, f) + 7 * (k === 'L' ? L.fold : L.open) * loose; const to = (oo, ww, a) => { o += (oo - o) * a; w += (ww - w) * a; };
      to(mix(1, 0.7, f), mix(-32, 4, f), a1); to(mix(0.7, 1, f), mix(4, -40, f), a2);
      if (s.air) { to(0.8, mix(4, -14, f), rise(s.airTime, 0.04, 0.22)); to(1, -20, 1 - rise(soon, 0.1, 0.4)); }
      to(0.1, 14, now.sink); to(1, -18, long); to(0.35, 10, turned); to(1, -26, caught); to(1.1, -20, clamp(wob)); to(0.15, 5, now.still); to(0.25, 8, now.skate);
      pull('o' + k, o, h, jump); pull('q' + k, o, h, jump); pull('w' + k, w, h, jump);
      pull('p' + k, (s.air ? 0.6 : 0.25 + 0.6 * (a1 + a2)) * (1 - 0.8 * now.still), h, jump);
    }
    if (big && (now.swing > 0 || now.swung)) { now.swung = now.swing > 1e-3; for (const [k, w] of [['twist', 15], ['hips', 13], ['lean', 13], ['Lx', 13], ['Ly', 13], ['Lz', 13], ['Rx', 12], ['Ry', 12], ['Rz', 12]]) if (!now.grab) S[k].w = mix(FIRM[k]?.[0] ?? SPRINGS[k][0], w, now.swung ? now.swing : 0); }
    pull('over', Math.tanh((s.edge + 0.6 * S.tip.x) / 0.2), h, jump);
    // ---- the eyes: down the line it is taking, into the turn before the body gets there ----
    const go = v > 1.5 ? Math.atan2(V.dot(s.v, A.r), now.end * V.dot(s.v, A.a)) : 0, lead = clamp(mix(need, 1.15 * s.edge, 0.75), -1, 1) * 0.42; // (the edge is what he means to do; the pull comes after)
    const eyes = clamp((Math.abs(go) < 1.2 ? go : 0) * 0.8 + lead + (0.07 * y.eyes + 0.09 * L.eyes) * (1 - 0.5 * turning), -0.9, 0.9) * (1 - now.still) * (1 - now.stop) + (I.yaw * (1 - now.skate)) * now.still + now.stop * (now.across > 0 ? 1.15 : -0.45) * rise(Math.abs(now.across), 0.2, 0.6); const way = v > 1 ? Math.atan2(V.dot(s.v, A.r), V.dot(s.v, A.a)) : 0, blind = way < 0 ? rise(-way, 0.45, 2.7) : 0; // (down the slope as long as that is on the side of his toes; past his back, he turns his head round ahead of it)
    pull('lookYaw', mix(mix(eyes, Math.PI - eyes, tailward) + 0.8 * now.spin, way < 0 ? Math.PI * blind : way, now.swing), h, jump);
    pull('lookDown', mix(0.10 + 0.06 * turning + 0.05 * L.deep * loose, I.down, now.still) + 0.12 * now.skate + (now.roll > 0 ? 0.35 : -0.75) * rolling + 0.2 * now.fold + 0.3 * now.swing * 4 * blind * (1 - blind), h, jump);
    const H = now.pose; now.flat = 0.85 * now.fold; now.raise = H ? H.raise * now.fold : 0; now.rear = now.fold > 0 ? L1 * now.fold * (H.set > 0 ? H.rear - H.set * clamp(L1 * Math.asin(clamp(A.a[1], -1, 1)), -0.9, 0.4) : H.rear) : 0; now.behind = now.fold > 0 ? now.fold * H.kick : 0; if (H) { now.middle = [H.body[0], H.body[1], H.body[2] * L1]; now.flies = H.at; now.view = H.view; } now.legs = H ? H.legs * now.fold : 0; // (what flies on evenly is his body: the board comes up to it, not he down to the board; and flatter than he turns it, or he couldn't reach)
    pull('foot', (0.035 * L.open + 0.02 * L.reach) * loose - 0.035 * fore * L1 + (0.035 * now.sway + (big ? 0.07 * heel : 0)) * L1 + 0.075 * I.foot * now.still * (1 - now.skate) - (0.20 - 0.10 * tailward) * now.skate, h, jump); // the weight from one foot to the other
  }

  // the back boot: in its binding, or out on the snow beside the toe edge, pointing the way he goes (now.at: m behind the board's middle, as he goes)
  function stepped(f) {
    const w = now.skate; if (!(w > 0)) return f;
    const L1 = now.lead, q = Q.mul(Q.axis([0, 1, 0], (L1 > 0 ? 62 : 48) * L1 * D), Q.axis([0, 0, 1], -(29 + 9 * L1) * D * now.toes)), p = [0.27 + 0.6 * set - 0.03 * now.lift, f.p[1] - 0.03 + 0.09 * now.lift + 0.075 * now.toes, now.at * L1];
    return { p: V.add(V.mix(f.p, p, w), [0, 0.10 * Math.sin(Math.PI * w), 0]), q: Q.mix(f.q, q, w) };
  }

  // s until he is on the snow again, 1.2 at most
  function landing(s) {
    if (!s.air || !s.at) return 0;
    for (let t = 0.04; t < 1.2; t += 0.04) if (s.at.y + s.v[1] * t - 0.5 * gravity * t * t <= ground(s.at.x + s.v[0] * t, s.at.z + s.v[2] * t)) return t;
    return 1.2;
  }

  function goal(s) {
    const A = axes(s), c = Math.cos(s.edge), e = Math.sin(s.edge), x = (k) => S[k].x;
    // from the slope's axes (toes, up, nose) to the figure's, rolled with the board
    // (holding the board where it has left its place under him: the world as that board lies in it)
    const H = now.pose, held = H ? now.fold * H.set : 0, press = now.pitch, lay = held > 0 || press ? Q.inv(Q.mul(Q.axis([1, 0, 0], press), held > 0 ? Q.mul(Q.axis([1, 0, 0], now.rear), Q.axis([0, 0, 1], now.behind)) : Q.id())) : null;
    const flat = (r, n, a) => [r * c - n * e, r * e + n * c, -a], to = lay ? (r, n, a) => Q.rot(lay, flat(r, n, a)) : flat, level = to(A.r[1], A.n[1], A.a[1]), snow = to(0, 1, 0);
    const L1 = now.lead < 0 ? -1 : 1, over = [(x('over') > 0 ? 0.085 : 0.115) * x('over') + 0.11 * now.fold, 0, x('foot') + 0.05 * now.fold * L1 - PRESS.over * now.onEnd * now.on], stands = [Math.tan(x('tip')), 1, -Math.tan(x('fore'))], along = press ? Q.rot(lay, stands) : stands;
    // (and his back goes there with it, not after it: the hand has a fifth of a second to get down)
    const back = (k, as = k, way = 1, sway = 0) => (held > 0 ? mix(x(k), H.pose[as] * way + sway, held) : x(k));
    let turn = Q.mul(Q.axis([0, 0, 1], -0.55 * x('tip')), Q.mul(Q.axis([0, 1, 0], back('hips', 'hips', L1) * D), Q.axis([0, 0, 1], -back('tipBowl', 'tip') * D))); if (held > 0) turn = Q.mul(Q.axis([1, 0, 0], H.side * L1 * D * held), turn);
    if (press) turn = Q.mul(Q.axis([1, 0, 0], -0.7 * press), turn); // (the board tips, his hips only a little)
    const spine = { bend: back('bend') * D, lean: back('lean', 'lean', L1, held > 0 ? 2 * now.hang[0] : 0) * D, twist: back('twist', 'twist', L1, held > 0 ? 2.5 * now.hang[1] : 0) * D }, chest = chestOf(turn, spine);
    // arms: carried by the chest, but kept nearer level than it
    const straight = Q.mix(Q.id(), Q.between(Q.rot(chest, [0, 1, 0]), V.unit(level)), 0.35 + (now.inside ? 0.6 * now.swing : 0)), arm = Q.mul(Q.inv(chest), Q.mul(straight, chest));
    const along1 = (v) => [v[0], v[1], v[2] * L1]; // (as it is riding this way)
    const hand = (k, o) => { const late = (g, at) => 0.08 * Math.tanh((x(g) - at) / 0.12), left = Q.rot(Q.inv(chest), to(late('g' + k + 'x', now.shoulder[0]), late('g' + k + 'y', now.shoulder[1]), 0)); // left behind by the shoulders
      let p = V.add(Q.rot(arm, [x(k + 'x'), x(k + 'y'), x(k + 'z') * o]), left); if (now.eyes) { const w = (k === 'L' ? 1 + now.lead : 1 - now.lead) / 2 * (1 - now.skate); p[0] += 0.12 * w; p[1] += 0.05 * w; } // (through the eyes: the leading hand where he can see it, and no arm across the view in a jump)
      const front = (k === 'L' ? 1 + now.lead : 1 - now.lead) / 2, mine = H ? H.share.L * front + H.share.R * (1 - front) : 1 - front, top = -0.2 + (big ? 0.2 * now.armToe * (1 - front) : 0) + 0.5 * (mine === 1 ? now.reach : mine === 0 ? now.fold : mix(now.fold, now.reach, mine)) + (now.inside ? -0.16 : now.onEnd === o ? 0.2 : 0) * now.swing + (now.eyes ? 0 : 0.16 * now.free + (big ? 0.45 * (now.armHeel * (1 - front) + now.armToe * front) : 0.08 * now.heel * front) * (1 - now.free)), soft = big ? 0.14 : 0.05, ov = p[1] - top + soft; if (ov > 0) p[1] = top - soft + soft * Math.tanh(ov / soft); // carried low: a hand comes up past the chest only to throw him off the snow
      let far = V.len(p); const long = big ? 0.52 + 0.04 * (now.armHeel * (1 - front) + now.armToe * front) : 0.45, last = big ? 0.02 : 0.05;
      if (big && far < long) { const k = 1 + 0.9 * (long / Math.max(far, 0.2) - 1) * (1 - 0.5 * now.free) * (1 - now.skate) * (1 - now.small); p = V.mul(p, k); far *= k; } // an arm swings from its shoulder, long: it doesn't fold every time the hand moves
      if (far > long) p = V.mul(p, (long + last * Math.tanh((far - long) / last)) / far); // never quite straight
      const high = big ? 0 : clamp(now.toe + now.heel) * (1 - front) * (1 - now.free); // the back elbow, out behind him over either edge
      if (held > 0 && mine < 1) { const z = [0, 1, 2].map((i) => (now.inside ? H.inside : H.free)[i]), q = Q.rot(Q.inv(chest), to(z[0] + 0.03 * now.hang[1], z[1] + 0.02 * now.hang[0], -z[2] * L1)); p = V.mix(p, q, held * (1 - mine)); } // the other arm: out in the world, not against a chest that lies on its back
      const grip = now.grip > 0 && now.grip * mine > 1e-4 ? HOLDS[grabs.over < 1 && HOLDS[grabs.from].hand === HOLDS[grabs.now].hand ? grabs.now : H.share[front > 0.5 ? 'L' : 'R'] > 0 && HOLDS[grabs.now].hand !== (front > 0.5 ? 'L' : 'R') ? grabs.from : grabs.now] : null, much = grip ? now.grip * mine : 0, out = Q.rot(chest, V.mix(big ? [-0.45, -0.75, 0.35 * o] : [-0.25, -0.92, 0.3 * o], big ? [-0.8, -0.1, 0.6 * o] : [-0.7, 0.1, 0.7 * o], high));
       return { on: 'shoulder', p: [p[0], p[1], p[2] * o], elbow: V.unit(grip ? V.mix(out, [grip.elbow[0], grip.elbow[1], grip.elbow[2] * o], much) : out), ...(grip ? { hold: { p: along1(grip.p), along: along1(grip.along), back: along1(grip.back), by: along1(grip.by), much, ...(now.ball > 0 && grip.over && { over: along1(V.mul(grip.over, now.ball)) }) } } : {}), wrist: { roll: 10 * D, bend: ((big ? x('w' + k) : 6) - 40 * clamp(S[k + 'y'].v, -0.6, 0.6)) * D, side: 0, ...(big ? { palm: V.mul(V.unit(V.add(level, snow)), -1), much: clamp(x('p' + k)) } : {}) } }; };
    const yaw = x('lookYaw'), d = x('lookDown'), look = to(Math.sin(yaw) * Math.cos(d), -Math.sin(d), Math.cos(yaw) * Math.cos(d));
    const curl = clamp(x('curl'), -0.2, 1), knee = x('knees'), high = 0.11 * now.skate - 0.03, down = big ? high + 0.03 * Math.log1p(Math.exp((x('down') - high) / 0.03)) : x('down'); // (however he springs up, a knee stays a little soft; lower while a foot is out pushing)
    const seat = [-0.02 + set + 0.10 * Math.sin(x('tip')), 0.14 + 0.79 - down, 0];
    return {
      pelvis: { p: held > 0 ? V.mix(seat, along1(H.seat), held) : seat, q: turn }, spine,
      head: { look, up: V.unit(V.mix(Q.rot(chest, [0, 1, 0]), V.unit(level), 0.62)) },
      hands: [hand('L', -1), hand('R', 1)], shrug: [0, 1].map(() => ({ up: x('shrug') })),
      feet: FEET.board.map((b, i) => { const f = { ...b, p: [b.p[0] + set, b.p[1], b.p[2]] }, g = i ? stepped(f) : f; return { ...g, knee: V.unit(Q.rot(g.q, [1, 0, (i ? 1 : -1) * (0.1 + knee)])) }; }),
      fingers: [0, 1].map((i) => { if (!big) return { curl: [0.12, 0.2, 0.26, 0.31, 0.36].map((a) => a + curl * 0.6), spread: 0.12 - 0.05 * i };
        const k = 'LR'[i], o = x('o' + k), q = x('q' + k), curls = EASY.map((a, j) => a + (WIDE[j] - a) * mix(o, q, j / 4) + 0.045 * Math.sin((life?.t || 0) * (0.9 + 0.14 * j) + 1.7 * j + 2 * i)), front = (i ? 1 - now.lead : 1 + now.lead) / 2, shut = now.got > 0 && now.pose ? rise(now.got, 0.75, 1) * (now.pose.share.L * front + now.pose.share.R * (1 - front)) : 0;
        return shut > 0 ? { curl: curls.map((a, j) => HOLDS[now.grab].curl[j].map((b) => mix(a, b, shut))), spread: mix(0.12 + 0.75 * o, 0.1, shut) } : { curl: curls, spread: 0.12 + 0.75 * o }; }), // (the fingers close last)
      // (deep: how much each hand is the one down at the snow: over the heels the one in front, over the toes the one behind, whichever end of the board goes first)
      snow: big ? { p: press ? V.add([0, Math.abs(press) * bent(PRESS.bend[1]), -now.onEnd * PRESS.bend[1]], V.mul(snow, sunk)) : sunk > 0 ? V.add(over, V.mul(snow, sunk)) : over, n: snow, over: 0.19 - 0.075 * Math.max(now.armToe, now.armHeel), hand: [0.09, 0.17], deep: [(1 + now.lead) / 2, (1 - now.lead) / 2].map((front) => now.armHeel * clamp(4 * front) + now.armToe * clamp(4 - 4 * front)).map((d) => Math.min(1, d)), slide: [1, -1].map((o) => { const s = now.armToe - now.armHeel; return to(...V.unit([s, 0, o * (1 - 0.7 * Math.abs(s))])); }) } : { p: over, n: snow, over: 0.15 }, boots: [30 + 6 * now.sink, 30 + 6 * now.sink + 60 * now.skate], balance: { over: V.add(over, [set * (0.6 - 0.35 * Math.max(0, -x('over'))), 0, 0]), up: along, share: 1, ...(held > 0 ? { set: held } : {}), ...(H && now.ball > 0 && { quick: now.fold * now.ball }) },
    };
  }

  let last = null, sunk = 0;
  function update(state, dt, down = 0) {
    sunk = down;
    if (state.fallen && last) return (last = lying(state, dt));
    if (now.down) { now.down = false; was = read(state); pullOf = [0, 0, 0]; now.up = 0; now.held = 0; now.lieWas = 0; now.way = 0; } // up again: nothing left of the speed before the fall
    return (last = move(state, dt));
  }
  // a fall is stiff (your call): straight in a quarter of a second, and so it stays; rider.js lays it down
  function lying(state, dt) {
    if (now.grab) for (const k of ['hips', 'tipBowl', 'lean', 'twist', 'tip']) [S[k].w, S[k].z] = SPRINGS[k]; // (thrown out of a grab: as easy again as before it)
    now.down = true; now.wobble = now.got = now.ball = now.fold = now.grip = now.reach = now.raise = now.rear = now.flat = now.behind = now.swing = now.on = now.pitch = 0; now.pose = now.grab = null; grabs?.end(); now.skate = now.out = now.still = now.stop = now.spin = now.roll = now.sink = 0; const s = read(state), F = POSES.flat, to = { down: F.down, hips: F.hips, tipBowl: F.tip, bend: F.bend, lean: 0, twist: F.twist, knees: F.knees, shrug: F.shrug, curl: F.curl, lookYaw: 1.2, lookDown: 0, tip: 0, fore: 0, over: 0, foot: 0, oL: 0.4, oR: 0.4, qL: 0.4, qR: 0.4, wL: -8, wR: -8, pL: 0.3, pR: 0.3 };
    for (const k of 'LR') { to[k + 'x'] = F[k][0]; to[k + 'y'] = F[k][1]; to[k + 'z'] = F[k][2]; } now.shoulder = [0, 1.3]; for (const k of 'LR') { to['g' + k + 'x'] = 0; to['g' + k + 'y'] = 1.3; }
    const e = Math.exp(-11 * dt); for (const [k, x] of Object.entries(to)) { S[k].x = x + (S[k].x - x) * e; S[k].v = 0; }
    return goal(s);
  }
  function move(state, dt) {
    const s = read(state), jump = !(dt > 0) || !was;
    if (jump) { style = fresh(0); life = { t: 0, next: 0.6, to: fresh(0), mood: { to: 0, next: 1.6, low: 0, tall: 0, much: 1 }, idle: { next: 2.4, foot: 0.7, hip: 0, look: 1.5, yaw: 0.1, down: 0.04 } }; pullOf = [0, 0, 0]; now.side = 0; now.held = 0; now.lieWas = 0; now.way = now.cross = now.sink = now.power = now.kick = now.free = 0; now.since = now.up = now.down0 = 9; now.hit = now.drop = 0; now.fell = false; now.pops = s.pops; now.still = now.hip = now.out = now.skate = now.stop = now.across = now.spin = now.roll = now.wobble = now.lift = now.toes = now.got = now.fold = now.grip = now.reach = now.kept = now.raise = now.rear = now.flat = now.behind = now.swing = now.on = now.pitch = 0; now.grab = now.pose = null; grabs?.end(); now.stride = 9; now.hold = 0.3; now.at = PLANT; now.end = now.lead = 1; now.pushes = s.pushes; now.landed = s.landed; now.down = false; step(s, state.pull || [0, 0, 0], 0, true); was = s; return goal(s); }
    dt = Math.min(dt, 0.25);
    const accel = state.pull || V.mul(V.sub(s.v, was.v), 1 / dt), n = Math.max(1, Math.ceil(dt / STEP - 1e-6)), h = dt / n;
    for (let i = 1; i <= n; i++) { const t = i / n; step({ ...s, v: V.mix(was.v, s.v, t), n: V.unit(V.mix(was.n, s.n, t)), h: was.h + Math.atan2(Math.sin(s.h - was.h), Math.cos(s.h - was.h)) * t, edge: mix(was.edge, s.edge, t), speed: mix(was.speed, s.speed, t), hold: s.hold > 0 ? mix(was.hold, s.hold, t) : 0, legs: s.legs === null || was.legs === null ? s.legs : mix(was.legs, s.legs, t), rest: s.rest === null || was.rest === null ? s.rest : mix(was.rest, s.rest, t) }, accel, h, false); }
    was = s; return goal(s);
  }
  return { update, reseed, now, springs: S, throughEyes(on) { now.eyes = !!on; } };
}

// ---------- held still, for pictures and tests ----------
// the board going round at a steady lean: edge and lean (degrees, + toes), at a speed (m/s), for this long (s)
export function held({ edge = 0, lean = edge, speed = 13, secs = 3, grade = 0.22 }, ride = createRide()) {
  const n = [0, 1 / Math.hypot(1, grade), -grade / Math.hypot(1, grade)], v = V.mul(V.unit([0, n[2], -n[1]]), speed), side = G * n[1] * Math.tan(lean * D);
  const s = { velocity: { x: v[0], y: v[1], z: v[2] }, normal: { x: n[0], y: n[1], z: n[2] }, heading: 0, edgeAngle: edge * D, speed, legs: 0.22, legsRest: 0.22, crouch: 0, airborne: false, position: { x: 0, y: 0, z: 0 }, pull: [side, 0, 0] };
  let g = ride.update({ ...s, edgeAngle: 0, pull: [0, 0, 0] }, 0); for (let i = 0; i < secs * 60; i++) g = ride.update(s, 1 / 60);
  return { goal: g, state: s, ride };
}
