// Where the new riders' boots go, how they stand, and the stretching routine of the stage page (figure-look.js).
// Pure JS: runs in Node tests. The figure's own frame (figure-joints.js): +x where the chest faces, +y up, -z its left.
import { Q } from './figure-joints.js';

const D = Math.PI / 180, turn = (deg) => Q.axis([0, 1, 0], deg * D);
export const SOLE_TO_ANKLE = 0.11, HEEL_TO_ANKLE = 0.086; // m, the figure's boots (pipeline/figure)
// the boots in the board's bindings (rider-model.js: 0.52 m apart, front turned 15 degrees to the nose, rear 6 to the tail,
// on a baseplate over the board) and on the skis (skier.js: side by side, on the binding's plate)
export const CENTRED = -0.065; // m: the mountain's boots and bindings sit this much further to the heels, as far out over one edge as over the other
export const FEET = {
  board: [[-0.26, 15], [0.26, -6]].map(([z, a]) => ({ p: [-0.1 + HEEL_TO_ANKLE, 0.012 + 0.018 + SOLE_TO_ANKLE, z], q: turn(a) })),
  skis: [-1, 1].map((o) => ({ p: [-0.069, 0.044 + SOLE_TO_ANKLE, o * 0.12], q: turn(0) })),
};
// the hand goes with the forearm: relaxed on the board; on skis the wrist cocked a little, as it holds a pole
const HOLD = { board: { roll: 8 * D, bend: 10 * D, side: 0 }, skis: { roll: 0, bend: -6 * D, side: 6 * D } };
const hand = ([ahead, up, out], wrist) => ({ on: 'shoulder', p: [ahead, up, out], wrist });
const FIST = [0.75, 0.85, 0.9, 0.9, 0.9], EASY = [0.15, 0.22, 0.28, 0.33, 0.38];

// kind: 'board' | 'skis'. m: what to change of standing easy:
//   down (m the hips sink), bend, lean, twist, hips (yaw), yaw, nod (degrees), hands: [left, right] [ahead, up, out] m from the shoulder, grip: [0..1, 0..1]
export function stand(kind, m = {}) {
  const board = kind === 'board', feet = FEET[kind], v = (k, d) => (m[k] ?? 0) + d;
  const mid = [(feet[0].p[0] + feet[1].p[0]) / 2, 0, 0], hips = board ? 14 : 0;
  const hq = Q.mul(turn(v('hips', hips)), Q.axis([0, 0, 1], -(6 + 0.35 * (m.bend || 0)) * D));
  const H = m.hands || (board ? [[0.10, -0.42, 0.24], [0.13, -0.41, 0.22]] : [[0.27, -0.33, 0.13], [0.27, -0.33, 0.13]]), g = m.grip || (board ? [0, 0] : [1, 1]);
  return {
    pelvis: { p: [mid[0] - 0.03, feet[0].p[1] + 0.79 - (m.down || 0), 0], q: hq }, feet,
    spine: { bend: (0.65 * (m.bend || 0) + 7) * D, lean: (m.lean || 0) * D, twist: v('twist', board ? 10 : 0) * D },
    head: { yaw: v('yaw', board ? 58 : 0) * D, nod: v('nod', 4 - 0.7 * (m.bend || 0)) * D, tilt: (m.tilt || 0) * D },
    hands: H.map((h) => hand(h, HOLD[kind])),
    fingers: g.map((k) => ({ curl: EASY.map((e, i) => e + (FIST[i] - e) * k), spread: 0.1 * (1 - k) })),
    balance: { over: [mid[0] + 0.05, 0, 0] },
  };
}

// ---------- the routine: crouch, crouch deep, twist both ways, lean, bow, reach up and down with each hand ----------
const L = [0.10, -0.42, 0.24], R = [0.13, -0.41, 0.22], W = [0.06, 0.02, 0.52];
const KEYS = [ // seconds, what
  [0, {}], [1.2, {}],
  [2.4, { down: 0.17, bend: 26, hands: [[0.30, -0.24, 0.26], [0.32, -0.22, 0.24]] }], [3.5, { hands: [L, R] }],
  [4.9, { down: 0.36, bend: 58, nod: 10, hands: [[0.36, -0.20, 0.24], [0.36, -0.20, 0.22]] }], [5.6, { down: 0.35, bend: 56, nod: 10, hands: [[0.36, -0.20, 0.24], [0.36, -0.20, 0.22]] }], [7.0, { hands: [L, R] }],
  [8.2, { down: 0.08, hips: 22, twist: 34, hands: [[-0.12, -0.18, 0.44], [0.40, -0.14, 0.02]] }], [10.0, { down: 0.08, hips: -34, twist: -44, yaw: -50, hands: [[0.40, -0.14, 0.02], [-0.12, -0.18, 0.44]] }],
  [11.4, { hands: [W, W] }], [12.6, { down: 0.10, lean: 26, tilt: 8, hands: [[0.02, -0.30, 0.40], [0.10, 0.42, 0.26]] }], [14.2, { down: 0.10, lean: -26, tilt: -8, hands: [[0.10, 0.42, 0.26], [0.02, -0.30, 0.40]] }],
  [15.6, { hands: [W, W], grip: [1, 1] }], [16.4, { hands: [[0.44, 0.06, 0.02], [0.44, 0.06, 0.02]], grip: [0, 0] }],
  [18.0, { down: 0.38, bend: 72, nod: 8, hands: [[0.20, -0.50, 0.04], [0.20, -0.50, 0.04]] }], [18.8, { down: 0.38, bend: 72, nod: 8, hands: [[0.20, -0.50, 0.04], [0.20, -0.50, 0.04]] }], [20.4, {}], [21, {}],
];
export const ROUTINE = 21; // s
const ALL = { down: 0, bend: 0, lean: 0, tilt: 0, twist: 0, hips: 0, yaw: 0, nod: 0 };
function at(k, t, base) {
  t = ((t % ROUTINE) + ROUTINE) % ROUTINE; let i = 0; while (i < KEYS.length - 2 && t >= KEYS[i + 1][0]) i++;
  const [a, A] = KEYS[i], [b, B] = KEYS[i + 1], u = (t - a) / (b - a), e = u * u * u * (u * (u * 6 - 15) + 10);
  const x = A[k] ?? base, y = B[k] ?? base; return Array.isArray(x) ? x.map((v, j) => (Array.isArray(v) ? v.map((w, n) => w + (y[j][n] - w) * e) : v + (y[j] - v) * e)) : x + (y - x) * e;
}
// the hips lead, the chest follows, then the head and last the hands
const LATE = { down: 0, hips: 0, bend: 0.05, lean: 0.06, twist: 0.10, tilt: 0.12, yaw: 0.04, nod: 0.08 };
export function routine(kind, t) {
  const m = {}, easy = stand(kind); for (const k of Object.keys(ALL)) m[k] = at(k, t - LATE[k], ALL[k]);
  m.hands = at('hands', t - 0.16, easy.hands.map((h) => h.p)); m.grip = at('grip', t - 0.2, kind === 'board' ? [0, 0] : [1, 1]);
  if (kind === 'skis') { m.yaw *= 1.0; m.down *= 0.9; }
  return stand(kind, m);
}
