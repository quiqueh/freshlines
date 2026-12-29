// How an animal on four legs moves: it stands and looks about, takes a few steps, and bounds: push, flight, landing, gather.
// Every bound is a real leap: in the air only gravity works on it. A hoof on the snow stays where it is; the legs bend to
// reach it. Pure JS, no imports: runs in Node tests. Resort-agnostic. The bird of this is bird-flight.js.
//
// createBeast(kind, joints, ground, rnd, { size }) -> { p, v, put, step(dt, want, o), bones(to, at), falls, state, ... }
//   kind    BEASTS below; joints: [{ name, parent, at }] as in assets/animals.glb (pipeline/animals/beasts.py); ground (x, z) -> the snow's height
//   p, v    the middle of its back and how fast that goes (m, m/s)
//   put     (x, z, heading) there, standing
//   step    want { x, z }: where it would like to go, m/s: under 0.15 it stands, up to 2 it walks, more: it bounds.
//           o.calm 0..1: 1 nosing in the snow, 0 head up; o.look { x, y, z }: what it looks at; o.face: rad, which way it turns while standing; o.short: no high leaps now;
//           o.open(x, z, d): is it free there, d m on? No leap ends where it isn't. o.near(x, z, t): m too near to somebody it would be there, t s from now (0: fine)
//   dodge   (x, z, open, near) m/s: a leap out of the way at once, that way (false: it is in the air)
//   pounce  (far) m: a jump head first into the snow after a mouse (the fox; false: it can't just now)
//   bones   writes each joint's matrix (3 rows of 4, in the world, from the animal as it was made) to an array from `at` on
//   flies   s it is still in the air; reaches: rad it can turn with the next bound
//   falls   [{ x, y, z, hard, vx, vz }] every hoof that has struck or left the snow since you last emptied it (hard: 0..1)
// Axes as everywhere: x east, y up, -z north; heading clockwise from north. It was made looking along -z, standing on y = 0.

const G = 9.81, TAU = 2 * Math.PI, clamp = (x, a, b) => Math.max(a, Math.min(b, x)), mix = (a, b, k) => a + (b - a) * k;
const ease = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

/** smooth through [[x, y], ...]; round: x goes round from 1 to 0 */
function through(points, round = false) {
  const n = points.length, X = points.map((q) => q[0]), Y = points.map((q) => q[1]);
  const at = (i) => (round ? [X[(i + n) % n] + Math.floor(i / n), Y[(i + n) % n]] : [X[clamp(i, 0, n - 1)], Y[clamp(i, 0, n - 1)]]);
  const slope = (i) => { const a = at(i - 1), b = at(i + 1); return (b[1] - a[1]) / (b[0] - a[0] || 1); };
  return (x) => {
    if (round) x -= Math.floor(x); else x = clamp(x, X[0], X[n - 1]);
    let i = n - 1; while (i > 0 && X[i] > x) i--; if (!round) i = Math.min(i, n - 2);
    const a = at(i), b = at(i + 1), h = b[0] - a[0], t = (x - a[0]) / h, m0 = slope(i) * h, m1 = slope(i + 1) * h;
    return a[1] + t * (m0 + t * (3 * (b[1] - a[1]) - 2 * m0 - m1 + t * (2 * (a[1] - b[1]) + m0 + m1)));
  };
}

// One bound goes round from 0 to 1: 0 the hind feet strike, PUSH they leave (flight), LAND the fore feet strike, GATHER they leave
const PUSH = 0.2, LAND = 0.6, GATHER = 0.78;
export const BEASTS = {
  isard: {
    long: 1.0, sink: 0.05,                       // m, nose to tail; how deep its hooves stand in the snow
    top: 16, gains: 5,   turn: [0.95, 5],        // m/s; m/s more with each push at the most; how far it turns with one bound: rad, and m/s sideways
    air: [0.24, 0.33], leap: [0.40, 0.50], leaps: 0.28, // s in the air, and in a high leap; how many of them are
    sweep: 0.74, gather: 0.06,                   // m it goes over a foot that stands; s between the fore feet leaving and the hind feet striking
    tip: 0.036, nose: [0.80, 0.735],             // m, the hoof's tip before its joint; its nose: up, ahead (as made)
    // rad, + nose up; + the back round; m the hoof from its hip or shoulder: ahead, up (share of the way through the air)
    pitch: [[0, 0.04], [0.1, 0.16], [PUSH, 0.25], [0.4, 0.07], [LAND, -0.13], [0.7, -0.17], [GATHER, -0.13], [0.9, -0.04]],
    round: [[0, 0.46], [0.1, 0.18], [PUSH, -0.16], [0.38, -0.25], [LAND, -0.05], [0.7, 0.12], [GATHER, 0.30], [0.9, 0.48]],
    neck: [[0, 0.62], [0.1, 0.72], [PUSH, 0.80], [0.4, 0.62], [LAND, 0.52], [0.7, 0.36], [GATHER, 0.38], [0.9, 0.52]],
    fore: { at: [0.26, 0.55, 0.83], ahead: [-0.20, 0.10, 0.37], up: [-0.30, -0.21, -0.33], curl: [-1.7, -1.5, -0.35] },
    hind: { at: [0.24, 0.55, 0.82], ahead: [-0.50, -0.12, 0.30], up: [-0.33, -0.36, -0.42], curl: [-1.5, -1.3, -0.3] },
    walk: { beat: 0.92, air: 0.34, order: { hindL: 0, foreL: 0.24, hindR: 0.5, foreR: 0.74 } },
  },
  hare: { // sits folded up; runs in long flat leaps, hind feet far before the fore feet, and turns on the spot
    unit: 0.42, long: 0.6, sink: 0.03, top: 27.5, gains: 9.5, starts: [0.09, 0.7, 0.10], turn: [1.05, 16], air: [0.16, 0.24], leap: [0.28, 0.36], leaps: 0.3, sweep: 0.36, gather: 0.08, stands: [0.030, 0.12],
    tip: 0.024, nose: [0.302, 0.322], goes: 0.15, lies: [0.668, 0.852], up: 1.25, down: [0.50, 0.45, -0.05], late: [0.030, 0.008], lands: 0.10, leans: [0.85, 0.75], ears: 1.55, rest: 0.75, kick: 0.36, tail: [0.2, 0.2],
    sit: { pitch: [0.22, 0.74], round: [0.95, 0.70], drop: [0.095, 0.060], ahead: 0.10 }, // [nosing, head up]
    pitch: [[0, 0.10], [0.1, 0.22], [PUSH, 0.30], [0.4, 0.08], [LAND, -0.16], [0.7, -0.22], [GATHER, -0.18], [0.9, -0.02]],
    round: [[0, 1.05], [0.1, 0.55], [PUSH, -0.22], [0.38, -0.42], [LAND, -0.15], [0.7, 0.25], [GATHER, 0.75], [0.9, 1.10]],
    neck: [[0, 0.45], [0.1, 0.52], [PUSH, 0.62], [0.4, 0.50], [LAND, 0.45], [0.7, 0.34], [GATHER, 0.34], [0.9, 0.42]],
    fore: { at: [0.26, 0.55, 0.83], ahead: [-0.09, 0.04, 0.17], up: [-0.12, -0.085, -0.13], curl: [-1.7, -1.5, -0.35] },
    hind: { at: [0.24, 0.55, 0.82], ahead: [-0.27, -0.06, 0.16], up: [-0.15, -0.15, -0.17], curl: [-1.5, -1.3, -0.3] },
    walk: { beat: 0.5, air: 0.34, order: { hindL: 0, foreL: 0.24, hindR: 0.5, foreR: 0.74 } },
  },
  fox: { // trots, lopes with one foot after the other, and jumps head first into the snow; its tail follows
    unit: 0.55, long: 1.1, sink: 0.04, top: 23.5, gains: 8.5, starts: [0.12, 0.6, 0.12], turn: [0.85, 10], air: [0.12, 0.18], leap: [0.24, 0.32], leaps: 0.15, sweep: 0.44, gather: 0.07, stands: [0.045, 0.13],
    tip: 0.028, nose: [0.427, 0.478], goes: 4, lies: [0.671, 0.596], up: 0.98, down: [-0.50, -0.70, -0.45], late: [0.065, 0.045], lands: 0.04, leans: [0.7, 0.6], ears: 0.9, kick: 0.5, tail: [0.42, 0.20], blade: 0.08,
    pitch: [[0, 0.03], [0.1, 0.10], [PUSH, 0.16], [0.4, 0.04], [LAND, -0.09], [0.7, -0.12], [GATHER, -0.09], [0.9, -0.02]],
    round: [[0, 0.66], [0.1, 0.28], [PUSH, -0.16], [0.38, -0.28], [LAND, -0.08], [0.7, 0.16], [GATHER, 0.48], [0.9, 0.70]],
    neck: [[0, 0.40], [0.1, 0.46], [PUSH, 0.52], [0.4, 0.42], [LAND, 0.36], [0.7, 0.26], [GATHER, 0.26], [0.9, 0.34]],
    fore: { at: [0.26, 0.55, 0.83], ahead: [-0.11, 0.055, 0.21], up: [-0.17, -0.12, -0.19], curl: [-1.7, -1.5, -0.35] },
    hind: { at: [0.24, 0.55, 0.82], ahead: [-0.28, -0.07, 0.17], up: [-0.19, -0.20, -0.24], curl: [-1.5, -1.3, -0.3] },
    walk: { beat: 0.80, air: 0.36, order: { hindL: 0, foreL: 0.24, hindR: 0.5, foreR: 0.74 }, top: 3.6, neck: 0.42,
      trot: { from: 1.0, to: 1.9, beat: 0.40, air: 0.58, order: { hindL: 0, foreL: 0.5, hindR: 0.5, foreR: 1 }, drop: 0.035 } }, // (two feet at once, across)
    // the jump after a mouse: rad and m from the root of the leg, over the time in the air
    dive: { pitch: [[0, 0.80], [0.25, 0.55], [0.5, -0.15], [0.75, -0.90], [1, -1.15]], round: [[0, -0.15], [0.3, 0.45], [0.6, 0.65], [1, 0.05]], dig: -0.92, drop: 0.10,
      fore: [[0, 0.10, -0.15], [0.35, 0.05, -0.11], [0.7, 0.10, -0.16], [1, 0.13, -0.25]], hind: [[0, -0.30, -0.26], [0.35, -0.20, -0.15], [0.7, -0.14, -0.17], [1, -0.06, -0.24]] },
  },
};
// what is the same for all but where a kind says otherwise. goes: m/s from which it bounds; lies: rad, neck and nape as made; up: its neck when it looks about, down: neck, nape and
// head with its nose down; late: s the second foot after the first, fore and hind; lands: m the hind feet strike further ahead; leans: into a turn, and rad at the most;
// ears, rest: rad they lie back running, and sitting; kick: how much snow its feet throw up, beside the isard's; tail: running, and how it beats; blade: how far the shoulder slides; stands: s a foot stays at the least and most
// starts: s it crouches before the first leap, rad it may still be turned from its way then, s it pushes
const ALL = { unit: 1, goes: 2, lies: [0.98, 0.93], up: 1.16, down: [-0.72, -1.05, -0.80], late: [0.032, 0.016], lands: 0, leans: [0.62, 0.5], ears: 0.75, rest: 0, kick: 1, tail: [0.9, 0.35], blade: 0.045, stands: [0.042, 0.16], starts: [0.20, 0.12, 0.21] };
const SWERVE = [0, 0.14, -0.14, 0.3, -0.3, 0.5, -0.5, 0.75, -0.75, 1.05, -1.05, 1.4, -1.4], HOLD = [1, 0.6, 0.3]; // rad; share of its speed
const LEGS = [['fore', 'L'], ['fore', 'R'], ['hind', 'L'], ['hind', 'R']], PIECES = { fore: ['arm', 'fore', 'shank', 'hoof'], hind: ['thigh', 'shin', 'heel', 'toe'] };

export function createBeast(kind, joints, ground, rnd, { size = 1 } = {}) {
  const K = { ...ALL, ...BEASTS[kind] }, U = K.unit, sz = size * U, N = joints.length, at = Object.fromEntries(joints.map((j, i) => [j.name, i])), rest = joints.map((j) => j.at.map((x) => x * size));
  const curves = { pitch: through(K.pitch, true), round: through(K.round, true), neck: through(K.neck, true) }, DIVE = K.dive && { pitch: through(K.dive.pitch), round: through(K.dive.round), ...Object.fromEntries(['fore', 'hind'].map((k) => [k, [1, 2].map((i) => through(K.dive[k].map((q) => [q[0], q[i] * size])))])) };
  const own = { a: rnd() * 9, b: rnd() * 9, pace: 0.94 + 0.12 * rnd(), lead: rnd() < 0.5 ? 1 : -1 };
  const p = { x: 0, y: 0, z: 0 }, v = { x: 0, y: 0, z: 0 }, B0 = rest[at.back], W = new Float64Array(N * 12), falls = [];
  const floor = (x, z) => ground(x, z) - K.sink * size, high = B0[1];
  let state = 'stand', time = rnd() * 50, yaw = 0, way = 0, speed = 0, turning = 0, roll = 0, slope = 0, bend = 0, amp = 0, low = 0, sag = 0, quick = false, open = null, near = null, dips = 0, chin = 0, sits = 0, trots = 0, dive = 0, down = 0, soar = 0;
  const NOSE = [0, K.nose[0] * size, -K.nose[1] * size], nose = [0, 0, 0];
  let seg = '', left = 0, times = { push: 0.1, air: 0.3, land: 0.1, gather: 0.09 }, next = 0.3, beat = rnd();
  const spring = (x = 0) => ({ x, v: 0, to(want, w, dt, damp = 1) { this.v += ((want - this.x) * w * w - 2 * damp * w * this.v) * dt; this.x += this.v * dt; return this.x; } });
  const neck = spring(1.1), nape = spring(1.0), head = spring(0), turnHead = spring(0), ears = [spring(), spring()], tail = spring(), more = [spring(), spring()], swish = [spring(), spring(), spring()], flop = spring(), sway = spring(), flick = [0, 0]; let wag = 0, calm = 1, chew = 0;

  // the legs: how long each piece is, how it lies as it was made (in its own plane: ahead, up)
  const legs = LEGS.map(([k, S]) => {
    const i = PIECES[k].map((n) => at[n + S]), P = i.map((q) => rest[q]), tip = [P[3][0], 0.004 * sz, P[3][2] - K.tip * size], line = [...P, tip];
    const long = [], lies = []; for (let q = 0; q < 4; q++) { const f = line[q][2] - line[q + 1][2], u = line[q + 1][1] - line[q][1]; long.push(Math.hypot(f, u)); lies.push(Math.atan2(u, f)); }
    const o = { k, S, side: S === 'R' ? 1 : -1, i, long, lies, root: P[0], home: at[k === 'fore' ? 'chest' : 'hips'], x: tip[0], z: tip[2], T: { x: 0, y: 0, z: 0 }, from: [0, 0, 0, 0], u: 0, down: true, done: false, curl: 0, stood: 0, over: false, P: [0, 0, 0] };
    const c = K[k]; for (const q of ['ahead', 'up']) o[q] = c[q].map((m) => m * size);
    if (k === 'hind') { const d = lies[2] - lies[0], a = long[0], b = long[2]; o.pair = Math.hypot(a + b * Math.cos(d), b * Math.sin(d)); o.off = Math.atan2(b * Math.sin(d), a + b * Math.cos(d)); }
    o.short = k === 'hind' ? Math.abs(o.pair - long[1]) : 0;
    o.reach = k === 'hind' ? o.pair + long[1] : long[0] + (long[1] + long[2]) * 0.998;
    return o;
  });

  // ---- matrices: 3 rows of 4, W[i] where joint i is now ----
  const R = (yaw_, pitch, roll_) => { const cy = Math.cos(yaw_), sy = Math.sin(yaw_), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(-roll_), sr = Math.sin(-roll_); return [cy * cr - sy * sp * sr, -cy * sr - sy * sp * cr, -sy * cp, cp * sr, cp * cr, -sp, sy * cr + cy * sp * sr, -sy * sr + cy * sp * cr, cy * cp]; };
  const times_ = (A, C) => { const o = new Array(9); for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) o[r * 3 + c] = A[r * 3] * C[c] + A[r * 3 + 1] * C[3 + c] + A[r * 3 + 2] * C[6 + c]; return o; };
  function set(i, M, x, y, z) { const o = i * 12; for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) W[o + r * 4 + c] = M[r * 3 + c]; W[o + 3] = x; W[o + 7] = y; W[o + 11] = z; }
  /** where a place on joint i (as it was made) is now */
  function on(i, q, out = [0, 0, 0]) { const o = i * 12, a = rest[i], x = q[0] - a[0], y = q[1] - a[1], z = q[2] - a[2]; for (let r = 0; r < 3; r++) out[r] = W[o + r * 4] * x + W[o + r * 4 + 1] * y + W[o + r * 4 + 2] * z + W[o + r * 4 + 3]; return out; }
  const hang = (i, parent, M) => { const q = on(parent, rest[i]); set(i, M, ...q); };

  // ---- the trunk, neck and head ----
  function trunk() {
    const c = phase(); let pitch = mix(slope * mix(0.6, 1, ease(0.25, 0.6, Math.abs(slope))) + 0.20 * low, curves.pitch(c) + 0.86 * slope, amp) - 0.05 * calm * (1 - amp) + 0.006 * Math.sin(time * 2.4), round = mix(0.10 + 0.10 * calm + 0.55 * low, curves.round(c), amp);
    if (sits) { const q = K.sit; pitch += sits * mix(q.pitch[1], q.pitch[0], calm); round += sits * mix(q.round[1], q.round[0], calm); }
    if (dive) { pitch = mix(pitch, down + (seg === 'dig' ? 0.45 * slope : 0), dive); round = mix(round, seg === 'up' ? DIVE.round(soar) : 0.1, dive); }
    const M = R(yaw, pitch, roll + sway.x * 0.5); set(at.back, M, p.x, p.y, p.z);
    hang(at.chest, at.back, times_(M, R(0.5 * bend, -0.5 * round, 0))); hang(at.hips, at.back, times_(M, R(-0.5 * bend, 0.5 * round, sway.x)));
    const h = turnHead.x, r = 0.45 * roll;
    hang(at.neck, at.chest, R(yaw + bend * 0.5 + 0.30 * h, neck.x - K.lies[0], r)); hang(at.nape, at.neck, R(yaw + bend * 0.5 + 0.62 * h, nape.x - K.lies[1], r)); hang(at.head, at.nape, R(yaw + bend * 0.5 + h, head.x, 0.3 * r));
    const H = [0, 1, 2, 4, 5, 6, 8, 9, 10].map((q) => W[at.head * 12 + q]), run = amp;
    for (const [e, S, q] of [[0, 'L', -1], [1, 'R', 1]]) hang(at['ear' + S], at.head, times_(H, R(q * (0.25 * run - 0.45 * ears[e].x), K.ears * run + K.rest * sits * calm + flop.x - 0.25 * ears[e].x, q * 0.35 * run)));
    const Q = [0, 1, 2, 4, 5, 6, 8, 9, 10].map((q) => W[at.hips * 12 + q]); hang(at.tail, at.hips, times_(Q, R(0.5 * Math.sin(wag * 26) * ease(0, 0.1, wag) + swish[0].x, -tail.x, 0)));
    if (at.tail2) for (const i of [0, 1]) { const o = [at.tail, at.tail2][i] * 12, T = [0, 1, 2, 4, 5, 6, 8, 9, 10].map((q) => W[o + q]); hang([at.tail2, at.tail3][i], [at.tail, at.tail2][i], times_(T, R(swish[i + 1].x, -more[i].x, 0))); }
  }

  // ---- a leg: from its root to its hoof ----
  const two = (d, a, b) => Math.acos(clamp((d * d + a * a - b * b) / (2 * d * a), -1, 1)); // the corner at the start, of a stick of a and one of b over a distance d
  function plane(L) { // the leg's own plane: across, ahead and up in it
    const o = L.home * 12, r = [W[o], W[o + 4], W[o + 8]], up = [W[o + 1], W[o + 5], W[o + 9]], d = [L.T.x - L.P[0], L.T.y - L.P[1], L.T.z - L.P[2]], l = Math.hypot(...d) || 1, k = (r[0] * d[0] + r[1] * d[1] + r[2] * d[2]) / (l * l);
    let n = r.map((q, i) => q - k * d[i]), m = Math.hypot(...n) || 1; n = n.map((q) => q / m);
    const j = up[0] * n[0] + up[1] * n[1] + up[2] * n[2]; let U = up.map((q, i) => q - j * n[i]); m = Math.hypot(...U) || 1; U = U.map((q) => q / m);
    const F = [U[1] * n[2] - U[2] * n[1], U[2] * n[0] - U[0] * n[2], U[0] * n[1] - U[1] * n[0]];
    return { n, U, F, f: d[0] * F[0] + d[1] * F[1] + d[2] * F[2], u: d[0] * U[0] + d[1] * U[1] + d[2] * U[2] };
  }
  function reach(L) { // is the hoof within reach? and place all four pieces
    on(L.home, L.root, L.P);
    if (L.k === 'fore') { const a = clamp(((L.T.x - L.P[0]) * Math.sin(yaw) - (L.T.z - L.P[2]) * Math.cos(yaw)) / (0.4 * sz), -1, 1) * K.blade * sz, o = L.home * 12; for (let r = 0; r < 3; r++) L.P[r] -= W[o + r * 4 + 2] * a; } // (its shoulder blade slides along)
    const { n, U, F, f, u } = plane(L), up = Math.atan2(F[1], Math.hypot(F[0], F[2])), curl = L.curl - up, [a, b, c, h] = L.long, A = L.lies;
    let ex = f - h * Math.cos(A[3] + curl), eu = u - h * Math.sin(A[3] + curl), d = Math.hypot(ex, eu); // the last joint
    L.tight = L.short * 1.03 - d; L.over = d > L.reach; if (L.over) { ex *= L.reach / d; eu *= L.reach / d; d = L.reach; }
    const to = Math.atan2(eu, ex), dir = [0, 0, 0, A[3] + curl];
    if (L.k === 'hind') { // thigh and heel go together; the knee ahead, the hock behind
      const q = to + two(Math.max(d, Math.abs(L.pair - b) + 1e-4), L.pair, b); dir[0] = q - L.off; dir[2] = dir[0] + A[2] - A[0]; dir[1] = Math.atan2(eu - L.pair * Math.sin(q), ex - L.pair * Math.cos(q));
    } else { // standing: straight from the elbow down; in the air the knee folds
      const m = (b + c) * 0.998, locked = to - two(clamp(d, m - a + 1e-4, a + m), a, m), free = A[0] + 0.62 * (to + Math.PI / 2) + 0.35 * ease(0.40 * sz, 0.24 * sz, d);
      let q = mix(free, locked, L.lock * ease(m - a, m - a + 0.05 * sz, d)); /* (too near for a straight leg: the knee gives) */ if (Math.hypot(ex - a * Math.cos(q), eu - a * Math.sin(q)) > m) q = locked;
      const kx = ex - a * Math.cos(q), ku = eu - a * Math.sin(q), e = Math.max(Math.hypot(kx, ku), Math.abs(b - c) + 1e-4), g = Math.atan2(ku, kx) + two(Math.min(e, b + c), b, c); dir[0] = q; dir[1] = g; dir[2] = Math.atan2(ku - b * Math.sin(g), kx - b * Math.cos(g));
    }
    let x = 0, y = 0;
    for (let i = 0; i < 4; i++) {
      const t = dir[i] - A[i], s = Math.sin(t), k = Math.cos(t), o = L.i[i] * 12;
      for (let r = 0; r < 3; r++) { W[o + r * 4] = n[r]; W[o + r * 4 + 1] = -s * F[r] + k * U[r]; W[o + r * 4 + 2] = -(k * F[r] + s * U[r]); W[o + r * 4 + 3] = L.P[r] + x * F[r] + y * U[r]; }
      x += L.long[i] * Math.cos(dir[i]); y += L.long[i] * Math.sin(dir[i]);
    }
  }

  // ---- the feet ----
  const phase = () => (state !== 'bound' ? 0 : seg === 'push' ? PUSH * (1 - left / times.push) : seg === 'air' ? mix(PUSH, LAND, 1 - left / times.air) : seg === 'land' ? mix(LAND, GATHER, 1 - left / times.land) : mix(GATHER, 1, 1 - left / times.gather));
  function due(L) { // s until this foot strikes
    const T = times, late = (L.side === own.lead ? 0 : L.k === 'fore' ? K.late[0] : K.late[1]);
    if (L.k === 'hind') return late + (seg === 'push' ? (L.done ? left + T.air + T.land + T.gather : left - T.push) : seg === 'air' ? left + T.land + T.gather : seg === 'land' ? left + T.gather : left);
    return late + (seg === 'push' ? left + T.air : seg === 'air' ? left : seg === 'land' ? (L.done ? left + T.gather + T.push + next : left - T.land) : left + T.push + next);
  }
  function mark(L, hard) { if (falls.length < 40) falls.push({ x: L.T.x, y: ground(L.T.x, L.T.z), z: L.T.z, hard, vx: v.x, vz: v.z, big: K.kick }); }
  function lift(L) { // off the snow: from where it is, seen from its root
    const s = Math.sin(yaw), c = Math.cos(yaw), dx = L.T.x - L.P[0], dz = L.T.z - L.P[2];
    L.down = false; L.done = true; L.u = L.eta = 0; L.from = [dx * s - dz * c, L.T.y - L.P[1], dx * c + dz * s, L.curl]; if (state === 'bound') mark(L, L.k === 'hind' ? 0.8 : 0.45);
  }
  function plant(L, hard) { L.down = true; L.stood = 0; L.u = 1; L.T.y = floor(L.T.x, L.T.z); if (hard > 0) mark(L, hard); }
  const lean = (x, z) => Math.atan2(ground(x + 0.15 * Math.sin(yaw), z - 0.15 * Math.cos(yaw)) - ground(x - 0.15 * Math.sin(yaw), z + 0.15 * Math.cos(yaw)), 0.3);
  /** a foot in the air; eta: s until it strikes, stay: s it will stand, path: how it swings */
  function swing(L, dt, eta, stay, path) {
    L.u = eta <= dt ? 1 : Math.min(1, L.u + (1 - L.u) * dt / eta);
    const s = Math.sin(yaw), c = Math.cos(yaw), u = L.u, ahead = -L.z + L.root[2] + 0.5 * stay * speed + (state === 'bound' ? 0.05 * L.side * own.lead * sz : 0) + (L.k !== 'hind' ? 0 : state === 'bound' ? K.lands * size : sits ? K.sit.ahead * size : 0), out = (L.x - L.root[0]) + (state === 'bound' ? -0.012 * L.side * sz : 0);
    // where it will strike: before its root as that is then
    let f_ = ahead, gx, gz, gy; const y1 = L.P[1] + (seg === 'air' && state === 'bound' ? v.y * eta - 0.5 * G * eta * eta : 0), r = L.reach * 0.985;
    for (let i = 0; i < 3; i++) { gx = L.P[0] + v.x * eta + s * f_ + c * out; gz = L.P[2] + v.z * eta - c * f_ + s * out; gy = floor(gx, gz); const h = y1 - gy - 0.6 * K.tip * size, most = Math.sqrt(Math.max(0, r * r - h * h - out * out)); if (Math.abs(f_) <= most) break; f_ = Math.sign(f_) * most; }
    const ex = gx - L.P[0], ez = gz - L.P[2], end = [ex * s - ez * c, gy - L.P[1], ex * c + ez * s];
    const near = ease(0.35, 1, u), e0 = mix(ahead, end[0], near), e1 = mix(-Math.max(0.3 * sz, L.P[1] - floor(L.P[0], L.P[2])), end[1], near), W_ = path, f = L.from, T = [0, ...W_.at, 1];
    const go = (A) => { let i = 0; while (i < 3 && u > T[i + 1]) i++; const m = (j) => (j <= 0 ? (A[1] - A[0]) / T[1] : j >= 4 ? (A[4] - A[3]) / (1 - T[3]) : (A[j + 1] - A[j - 1]) / (T[j + 1] - T[j - 1])), h = T[i + 1] - T[i], t = (u - T[i]) / h, a = A[i], b = A[i + 1], m0 = m(i) * h, m1 = m(i + 1) * h; return a + t * (m0 + t * (3 * (b - a) - 2 * m0 - m1 + t * (2 * (a - b) + m0 + m1))); };
    const fwd = go([f[0], ...W_.ahead, e0]), up = go([f[1], ...W_.up, e1]), side = mix(f[2], end[2], ease(0, 0.7, u)), there = lean(gx, gz);
    L.T.x = L.P[0] + s * fwd + c * side; L.T.z = L.P[2] - c * fwd + s * side; L.T.y = L.P[1] + up; L.curl = go([f[3], ...W_.curl, there]);
    const snow = floor(L.T.x, L.T.z) + 0.02 * sz * Math.sin(Math.PI * u); if (L.T.y < snow) L.T.y = snow;
    if (L.u < 1) return false; const h = L.P[1] - gy; if (h * h < r * r) return true; L.u = 0.97; return false; // (it doesn't get there yet)
  }

  // ---- bounding ----
  function leapFrom(x, y, z, want) { // the time in the air and the speed upwards for it: over what lies between
    let t = want, up = 0;
    for (let i = 0; i < 20; i++) {
      const x1 = x + v.x * t, z1 = z + v.z * t; up = (floor(x1, z1) + high + 0.02 * sz - y + 0.5 * G * t * t) / t;
      let clear = up > Math.tan(slope) * speed + 0.2; for (let s = 0.12; s < 0.95 && clear; s += 0.11) clear = y + up * t * s - 0.5 * G * (t * s) ** 2 > floor(x + v.x * t * s, z + v.z * t * s) + 0.8 * high;
      if (clear) break; t += 0.045;
    }
    return { t, up: Math.min(up, 6.5) };
  }
  const stay = () => clamp(K.sweep * size / Math.max(speed, 1), K.stands[0], K.stands[1]), hop = () => { const r = rnd() < K.leaps && !quick ? K.leap : K.air; return mix(r[0], r[1], rnd()) * Math.sqrt(size); };
  /** the leap it is about to make; with o.open: one that doesn't end in something. If this one would, it swerves or holds back as it pushes off */
  function clearLeap() {
    const from = way, fast = speed, going = (q, k) => { way = wrap(from + q); speed = Math.max(fast * k, Math.min(fast, 1.2)); v.x = Math.sin(way) * speed; v.z = -Math.cos(way) * speed; return leapFrom(p.x, p.y, p.z, next); };
    if (!open) return going(0, 1);
    let best = null, least = Infinity;
    for (const k of HOLD) for (const q of SWERVE) {
      if (Math.abs(q) + 1.5 * (1 - k) >= least) continue;
      const j = going(q, k), far = speed * j.t + 0.16 * speed + 0.7; let d = 0.6; while (d < far && open(p.x + v.x / speed * d, p.z + v.z / speed * d, d)) d += 0.6;
      if (d < far) continue;
      let short = 0; if (near) for (let t = 0.1; t < 1.35; t += 0.15) short = Math.max(short, near(p.x + v.x * t, p.z + v.z * t, t));
      const cost = Math.abs(q) + 1.5 * (1 - k) + 2.5 * short; if (cost < least) { least = cost; best = [q, k]; }
    }
    if (best) return going(...best);
    next = K.air[0]; return going(0, 0); // (shut in: it lands where it is)
  }
  function enter(s, want) {
    seg = s;
    if (s === 'push') { times.push = left = stay(); for (const L of legs) if (L.k === 'hind') L.done = false; }
    if (s === 'air') { const j = clearLeap(); times.air = left = j.t; v.y = j.up; for (const L of legs) if (L.k === 'hind' && L.down) lift(L); else if (L.k === 'fore') L.done = false; }
    if (s === 'land') { times.land = left = stay(); times.gather = K.gather * Math.sqrt(size) * mix(1.25, 1, ease(4, 9, speed)); times.push = stay(); next = hop(); if (rnd() < 0.16) own.lead = -own.lead; }
    if (s === 'gather') { left = times.gather; for (const L of legs) if (L.k === 'fore' && L.down) lift(L); }
  }
  function bound(dt, want) {
    left -= dt; want = Math.min(want, K.top * clamp(1 - 1.25 * Math.tan(slope), 0.28, 1)); // (uphill nobody is that fast)
    // it gains speed only where it pushes, and loses a little where it lands
    if (seg === 'push' || seg === 'crouch') speed += clamp(2.2 * (want - speed), -K.gains, K.gains) * Math.min(1, dt / times.push) * (seg === 'crouch' ? 0 : 1);
    if (seg === 'land') speed += clamp(Math.min(0, want - speed) - 0.5, -K.gains, 0) * dt / times.land;
    if (seg === 'air') { p.y += v.y * dt - 0.5 * G * dt * dt; v.y -= G * dt; const low_ = floor(p.x, p.z) + 0.84 * high; if (p.y < low_ && left < times.air - 0.06) { left = 0; p.y += (low_ - p.y) * 0.5; } } else {
      // on its feet: from how it came down to how it must go up, as softly as that can be done
      const off = Math.max(dt, seg === 'land' ? left + times.gather + times.push : seg === 'gather' ? left + times.push : left), x = p.x + v.x * off, z = p.z + v.z * off, y = floor(x, z) + high + 0.05 * sz, up = leapFrom(x, y, z, next).up;
      const u = Math.min(1, dt / off), h = y - p.y, m0 = v.y * off, m1 = up * off, c2 = 3 * h - 2 * m0 - m1, c3 = m0 + m1 - 2 * h; p.y += u * (m0 + u * (c2 + u * c3)); v.y = (m0 + u * (2 * c2 + u * 3 * c3)) / off;
      const least = floor(p.x, p.z) + (0.74 + 0.4 * clamp(Math.tan(slope) - 0.3, 0, 0.6)) * high - p.y; if (least > 0) p.y += least * (1 - Math.exp(-45 * dt));
    }
    if (left <= 0) { if (seg === 'push') enter('air'); else if (seg === 'air') enter('land'); else if (seg === 'land') enter('gather'); else if (want < 1.2 && speed < 3.2) { halt(); return; } else enter('push'); }
  }
  function halt() { state = 'halt'; left = 0.3; for (const L of legs) { L.done = true; } }

  // ---- all of it ----
  const pace = (k) => (trots ? mix(K.walk[k], K.walk.trot[k], trots) : K.walk[k]);
  function put(x, z, heading) {
    p.x = x; p.z = z; yaw = way = heading; speed = 0; v.x = v.y = v.z = 0; state = 'stand'; seg = ''; amp = low = roll = bend = turning = dips = chin = trots = dive = 0; sits = K.sit ? 1 : 0; slope = lean(x, z); falls.length = 0;
    const s = Math.sin(yaw), c = Math.cos(yaw);
    for (const L of legs) { const f = -L.z + B0[2] + (sits && L.k === 'hind' ? K.sit.ahead * size : 0) + (rnd() - 0.5) * 0.09 * sz, o = L.x * (1 + 0.25 * rnd()); L.T.x = x + s * f + c * o; L.T.z = z - c * f + s * o; L.T.y = floor(L.T.x, L.T.z); L.down = L.done = true; L.u = 1; L.eta = 0; L.lock = 1; L.curl = lean(L.T.x, L.T.z); }
    p.y = stands(); trunk(); legs.forEach(reach);
  }
  const stands = () => { let y = 0; for (const L of legs) y += floor(p.x + (L.T.x - p.x) * 0.9, p.z + (L.T.z - p.z) * 0.9) / 4; return y + high - sag - sz * (0.012 + 0.10 * low + 0.07 * ease(0.4, 0.8, Math.abs(slope))) - (sits ? sits * size * mix(K.sit.drop[1], K.sit.drop[0], calm) : 0) - (trots ? trots * K.walk.trot.drop * size : 0) - (dive ? dive * K.dive.drop * size : 0); };

  /** out of the way, now: a leap from where it stands, that way (m/s). Not from the air: there it has nothing to push against */
  function dodge(x, z, free = null, by = null) {
    if (state === 'bound' && seg === 'air' || state === 'pounce' && seg === 'up') return false;
    open = free; near = by;
    const jump = () => { for (const L of legs) { if (L.down) lift(L); L.done = L.k === 'hind'; } };
    if (state !== 'bound') { state = 'bound'; times.push = stay(); times.land = stay(); times.gather = K.gather; }
    speed = Math.min(Math.hypot(x, z), K.top); way = Math.atan2(x, -z); v.x = Math.sin(way) * speed; v.z = -Math.cos(way) * speed; next = 0.34 * Math.sqrt(size); amp = Math.max(amp, 0.6); low = 0;
    enter('air'); jump(); return true;
  }

  /** after a mouse: it crouches, jumps high and comes down head first, `far` m on, digs a moment and looks up again */
  function pounce(far) { if (!DIVE || state !== 'stand' && state !== 'walk') return false; state = 'pounce'; seg = 'sink'; left = 0.4; times.air = 0.74 * Math.sqrt(size); soar = 0; times.far = far; return true; }
  /** something's coming: its head comes out of the snow */
  function startle() { if (state === 'pounce' && seg === 'dig') left = Math.min(left, 0.06); }
  function pouncing(dt) {
    left -= dt;
    if (seg === 'sink') { speed *= Math.exp(-9 * dt); if (left <= 0) { seg = 'up'; left = times.air; speed = times.far / left; const x = p.x + Math.sin(way) * times.far, z = p.z - Math.cos(way) * times.far; v.y = (floor(x, z) + 0.70 * high - p.y) / left + 0.5 * G * left; for (const L of legs) { if (L.down) lift(L); mark(L, 0.7); } } }
    else if (seg === 'up') { soar = clamp(1 - left / times.air, 0, 1); dive = Math.min(1, dive + dt * 9); down = DIVE.pitch(soar); p.y += v.y * dt - 0.5 * G * dt * dt; v.y -= G * dt; if (left <= 0) { seg = 'dig'; left = 0.85 + 0.5 * rnd(); for (const L of legs) { L.eta = L.k === 'fore' ? 0.02 : 0.16; L.u = 0; L.from = [(L.T.x - L.P[0]) * Math.sin(yaw) - (L.T.z - L.P[2]) * Math.cos(yaw), L.T.y - L.P[1], (L.T.x - L.P[0]) * Math.cos(yaw) + (L.T.z - L.P[2]) * Math.sin(yaw), L.curl]; if (L.k === 'fore') for (let i = 0; i < 3; i++) mark(L, 1); } } }
    else { speed *= Math.exp(-14 * dt); down += (K.dive.dig + 0.10 * Math.sin(time * 19) - down) * (1 - Math.exp(-12 * dt)); if (rnd() < 7 * dt) mark(legs[rnd() < 0.5 ? 0 : 1], 0.35); if (left <= 0) { state = 'stand'; seg = ''; speed = 0; } }
  }

  function step(dt, want, o) { for (let n = Math.ceil(dt / 0.0105), i = 0; i < n; i++) move(dt / n, want, o); }
  function move(dt, want, { calm: still = 0, look = null, face = null, short = false, open: free = null, near: by = null } = {}) {
    time += dt; quick = short; open = free; near = by;
    const fast = Math.hypot(want.x, want.z), to = fast > 0.05 ? Math.atan2(want.x, -want.z) : face ?? way;
    calm += (still * (state === 'stand' || state === 'walk' ? 1 : 0) - calm) * (1 - Math.exp(-(still > calm ? 1.6 : 7) * dt));
    // which way: round in a curve, not on the spot
    const off = wrap(to - way), was = yaw;
    if (state === 'bound' && seg !== 'crouch') { // with its feet on the snow; in the air it goes where it jumped
      const all = times.land + times.gather + times.push, rest_ = seg === 'land' ? left + times.gather + times.push : seg === 'gather' ? left + times.push : left, most = Math.min(K.turn[0], K.turn[1] / Math.max(speed, 1)) * dt / all;
      if (seg !== 'air') way += clamp(off * Math.min(1, 1.6 * dt / Math.max(rest_, dt)), -most, most);
    } else { const most = state === 'bound' ? 7 : state === 'walk' ? 1.1 : 0; way += clamp(off * 4, -most, most) * dt; }
    way = wrap(way); yaw = wrap(yaw + wrap(way - yaw) * (1 - Math.exp(-(state === 'bound' && seg !== 'crouch' ? 10 : 14) * dt))); turning += (wrap(yaw - was) / dt - turning) * (1 - Math.exp(-9 * dt));
    if (state === 'pounce') pouncing(dt);
    else if (dive) dive = Math.max(0, dive - dt * 3.2);
    if (state === 'stand' || state === 'halt') {
      if (state === 'halt') { left -= dt; speed *= Math.exp(-9 * dt); if (left <= 0) state = 'stand'; } else speed = 0;
      if (state === 'stand' && fast > K.goes) { state = 'bound'; seg = 'crouch'; times.push = 0.2; left = K.starts[0] * (1 + 0.3 * rnd()); next = K.air[1]; }
      else if (state === 'stand' && (fast > 0.15 || Math.abs(off) > 0.35)) { state = 'walk'; beat = Math.floor(rnd() * 4) / 4; }
    }
    if (state === 'bound') {
      if (seg === 'crouch') { left -= dt; if (Math.abs(off) > K.starts[1]) left = Math.max(left, 0.06); /* (round first, then off) */ if (left < 0.045) for (const L of legs) if (L.k === 'fore' && L.down) lift(L); if (left <= 0) { seg = 'push'; times.push = left = K.starts[2]; for (const L of legs) if (L.k === 'hind') { if (!L.down) plant(L, 0); L.done = false; } } } else bound(dt, Math.min(fast * own.pace, K.top));
    } else if (state === 'walk') {
      speed += (Math.min(fast, K.walk.top ?? 1.6) - speed) * (1 - Math.exp(-4 * dt)); if (K.walk.trot) trots = ease(K.walk.trot.from, K.walk.trot.to, speed); beat += dt / (pace('beat') * Math.sqrt(size)) * mix(mix(0.8, 1.35, ease(0.3, 1.6, speed)), mix(0.85, 1.15, ease(1.5, 3.6, speed)), trots);
      if (fast > K.goes) { state = 'bound'; seg = 'crouch'; times.push = 0.2; left = 0.16; next = K.air[1]; for (const L of legs) if (!L.down) L.eta = 0.1; }
      else if (fast < 0.15 && Math.abs(off) < 0.12 && legs.every((L) => L.down)) { state = 'stand'; }
    }
    if (state !== 'walk' && trots) trots = Math.max(0, trots - 7 * dt);
    if (K.sit) sits += ((state === 'bound' ? 0 : 1) - sits) * (1 - Math.exp(-(state === 'bound' ? 20 : 7) * dt));
    v.x = Math.sin(way) * speed; v.z = -Math.cos(way) * speed; p.x += v.x * dt; p.z += v.z * dt; if (state === 'bound') p.y = Math.max(p.y, floor(p.x, p.z) + 0.66 * high);
    const crouching = state === 'bound' && seg === 'crouch' || state === 'pounce' && seg === 'sink';
    low += ((crouching ? 1 : 0) - low) * (1 - Math.exp(-(crouching ? 16 : 11) * dt)); amp += ((state === 'bound' && !crouching ? 1 : 0) - amp) * (1 - Math.exp(-(state === 'bound' ? 15 : 9) * dt));
    if ((state !== 'bound' || crouching) && !(state === 'pounce' && seg === 'up')) { const y = stands() + (state === 'walk' ? (0.007 + 0.018 * trots) * sz * Math.cos(beat * 2 * TAU) : 0), k = 1 - Math.exp(-14 * dt); v.y = (y - p.y) * k / dt; p.y += (y - p.y) * k; }
    // how the ground goes, how it leans into its turns, which way its back bends
    const ahead = 0.42 * sz, s = Math.sin(yaw), c = Math.cos(yaw), run = state === 'bound' ? Math.max(ahead, speed * 0.16) : ahead, g = Math.atan2(ground(p.x + s * run, p.z - c * run) - ground(p.x - s * run, p.z + c * run), 2 * run);
    slope += (g - slope) * (1 - Math.exp(-7 * dt)); roll += (clamp(Math.atan(speed * turning / G) * K.leans[0], -K.leans[1], K.leans[1]) - roll) * (1 - Math.exp(-7 * dt)); bend += (clamp(turning * 0.16, -0.3, 0.3) - bend) * (1 - Math.exp(-6 * dt));
    sway.to(state === 'stand' ? 0.05 * Math.sin(time * 0.33 + own.a) + 0.03 * Math.sin(time * 0.71 + own.b) : 0, 3, dt);
    behave(dt, look); trunk();
    let lack = -1, tight = 0;
    const clear = () => { if (state !== 'bound') return 0; const o = at.neck * 12; return 0.12 * sz - (W[o + 7] - ground(W[o + 3], W[o + 11])); }; tight = Math.max(0, clear()); // (its breast stays out of the snow too)
    for (const L of legs) {
      on(L.home, L.root, L.P); L.stood += dt; lack = Math.max(lack, L.P[1] - floor(L.T.x, L.T.z) - 0.6 * K.tip * size - 0.965 * L.reach);
      if (state === 'pounce' && seg === 'up') { const s_ = Math.sin(yaw), c_ = Math.cos(yaw), f = DIVE[L.k][0](soar), o = (L.x - L.root[0]) * 0.5, k = 1 - Math.exp(-22 * dt), to = [L.P[0] + s_ * f + c_ * o, L.P[1] + DIVE[L.k][1](soar), L.P[2] - c_ * f + s_ * o]; L.T.x += v.x * dt + (to[0] - L.T.x - v.x * dt) * k; L.T.y += v.y * dt + (to[1] - L.T.y - v.y * dt) * k; L.T.z += v.z * dt + (to[2] - L.T.z - v.z * dt) * k; L.curl += ((L.k === 'fore' ? -1.1 : -1.4) - L.curl) * k; L.T.y = Math.max(L.T.y, floor(L.T.x, L.T.z)); }
      else if (state === 'bound' && !crouching) {
        if (L.down) { if ((L.k === 'fore' && seg === 'land' && L.stood > times.land * 0.86)) lift(L); }
        if (!L.down) { const eta = due(L); if (swing(L, dt, Math.max(eta, 0), stay(), { ...K[L.k], ahead: L.ahead, up: L.up })) plant(L, L.k === 'fore' ? 1 : 0.7); }
      } else if (state === 'walk') {
        const w = K.walk, air = pace('air'), q = beat - (trots ? mix(w.order[L.k + L.S], w.trot.order[L.k + L.S], trots) : w.order[L.k + L.S]), t = q - Math.floor(q), T = pace('beat') * Math.sqrt(size);
        if (L.down && t < air * 0.5 && L.stood > (trots ? 0.05 : 0.2)) { const need = Math.hypot(L.T.x - L.P[0] - s * (L.root[2] - L.z) - c * (L.x - L.root[0]), L.T.z - L.P[2] + c * (L.root[2] - L.z) - s * (L.x - L.root[0])); if (need > 0.07 * sz || speed > 0.2) lift(L); }
        if (!L.down) { if (L.eta) L.eta = Math.max(1e-6, L.eta - dt); if (swing(L, dt, L.eta ? L.eta - 1e-6 : Math.max(0, (air - t) * T), L.eta ? 0 : (1 - air) * T, stride(L))) { plant(L, 0); L.eta = 0; } }
      } else if (!L.down && !(crouching && L.k === 'fore' && state === 'bound')) { L.eta = Math.max(0, (L.eta || 0.2) - dt); if (swing(L, dt, L.eta, 0, stride(L))) { plant(L, 0.35); L.eta = 0; } }
      else if (!L.down) swing(L, dt, 0.42, 0.1, { ...K.fore, ahead: L.ahead, up: L.up });
      L.lock += ((L.down ? 1 : ease(0.86, 1, L.u)) - L.lock) * (1 - Math.exp(-(L.down ? 40 : 22) * dt));
      if (L.down) { L.T.y = floor(L.T.x, L.T.z); // it rolls over its tip as the leg goes back over it
        const behind = -((L.T.x - L.P[0]) * s - (L.T.z - L.P[2]) * c) / sz; const want_ = lean(L.T.x, L.T.z) - 0.9 * ease(0.12, 0.46, behind); L.curl += (want_ - L.curl) * (1 - Math.exp(-30 * dt)); }
      reach(L); if (L.down) tight = Math.max(tight, L.tight);
      if (L.down && L.over && (state !== 'bound' || crouching)) { lift(L); L.eta = 0.16; swing(L, dt, 0.16, 0, stride(L)); reach(L); }
      else if (L.down && L.over) { lift(L); swing(L, dt, Math.max(due(L), 0.05), stay(), { ...K[L.k], ahead: L.ahead, up: L.up }); reach(L); }
    }
    for (let i = 0; i < 6 && tight > 0.002; i++) { // no leg folds shorter than that: up with the body, and what then can't reach the snow leaves it
      p.y += tight * 1.15; trunk(); tight = Math.max(0, clear());
      for (const L of legs) { reach(L); if (L.down && L.over) { lift(L); L.eta = 0.16; if (state === 'bound' && !crouching) swing(L, dt, Math.max(due(L), 0.05), stay(), { ...K[L.k], ahead: L.ahead, up: L.up }); else swing(L, dt, 0.16, 0, stride(L)); reach(L); } if (L.down) tight = Math.max(tight, L.tight); }
    }
    sag = clamp(sag + (state === 'bound' ? -0.4 * sag * dt * 10 : lack > 0 ? 3.5 * lack * dt * 4 : -0.03 * dt), 0, 0.16 * sz); // on uneven snow it stands with its legs bent so that all four get there
  }
  const stride = (L) => { const l = L.root[1] - 0.004 * sz; return { at: [0.3, 0.6, 0.85], ahead: [mix(L.from[0], 0, 0.45), 0.04 * sz, 0.10 * sz], up: [-l + 0.10 * sz, -l + 0.13 * sz, -l + 0.06 * sz], curl: [-0.9, -0.6, -0.1] }; };

  // what makes it look alive: the head goes up at once and down slowly, stays level while the body works, the ears and the tail have a life of their own
  function behave(dt, look) {
    const c = phase(), run = state === 'bound' ? amp : 0, up = K.up + 0.05 * Math.sin(time * 0.5 + own.a);
    const nods = calm * dips; let ny = mix(up, K.down[0], nods), na = mix(up + 0.02, K.down[1], nods), hp = mix(0.10, K.down[2], nods), ht = calm * 0.4 * Math.sin(time * 0.45 + own.b) + (1 - calm) * (1 - run) * 0.35 * Math.sin(time * 0.31 + own.a) * Math.sin(time * 0.83);
    if (K.walk.neck && state === 'walk') { const q = ease(0.3, 1.6, speed); ny = mix(ny, K.walk.neck, q); na = mix(na, K.walk.neck + 0.05, q); hp = mix(hp, 0, q); }
    if (run > 0) { const n = curves.neck(c) + 0.55 * slope; ny = mix(ny, n, run); na = mix(na, n + 0.05, run); hp = mix(hp, 0.02 + 0.45 * slope, run); }
    if (look && calm < 0.6) { const dx = look.x - p.x, dz = look.z - p.z; ht = clamp(wrap(Math.atan2(dx, -dz) - yaw), -2.0, 2.0) * (1 - 0.85 * run); if (run < 0.5) hp = clamp(0.10 + 0.8 * Math.atan2(look.y - p.y - 0.3 * U, Math.hypot(dx, dz)), -0.4, 0.35); }
    { on(at.head, NOSE, nose); const over = nose[1] - Math.max(ground(nose[0], nose[2]), run ? ground(nose[0] + v.x * 0.12, nose[2] + v.z * 0.12) - Math.max(0, v.y) * 0.12 : -1e9); dips = clamp(dips + (over < 0.06 * U ? -14 * (0.06 * U - over) / U : 0.35) * dt * 4, 0, 1); chin = clamp(chin + (run && over < 0.22 * U ? 14 * (0.22 * U - over) / U : -0.4) * dt * 4, 0, 0.8); ny += chin; na += chin; hp += 0.6 * chin; }
    if (state === 'pounce') { if (seg === 'sink') { ny = 0.9 - 0.7 * ease(0.25, 0, left); na = 0.5; hp = -0.45; } else { const q = seg === 'dig' ? 1 : ease(0.35, 0.95, soar); ny = mix(down + 0.55, down - 0.10, q); na = mix(down + 0.45, down - 0.18, q); hp = mix(down, down - 0.05 + (seg === 'dig' ? 0.12 * Math.sin(time * 23) : 0), q); ht = 0; } } // (its nose on the snow, not in it)
    const w = run > 0.5 ? 17 : still(calm); neck.to(ny, w, dt, 0.85); nape.to(na, w * 1.1, dt, 0.8); head.to(hp, w * 1.15, dt, 0.8); turnHead.to(ht, run > 0.5 ? 8 : look ? 9 : 3.5, dt, 0.85);
    chew = calm > 0.6 ? chew + dt : 0; if (chew) head.v += 0.5 * Math.sin(time * 11) * dt * 8;
    for (const e of [0, 1]) { flick[e] -= dt; if (flick[e] < -0.12) flick[e] = 0.5 + 3.5 * rnd(); ears[e].to(flick[e] < 0 ? -1.6 : look ? 1 : 0.25 * Math.sin(time * 0.6 + e * 2 + own.b), 22, dt, 0.6); }
    wag = Math.max(0, wag - dt); if (!wag && rnd() < dt * (run ? 0 : 0.22)) wag = 0.5; tail.to(run ? K.tail[0] + K.tail[1] * Math.sin(c * TAU) : look && !at.tail2 ? 0.7 : at.tail2 ? 0.16 * ease(1, 2, speed) + (state === 'pounce' ? (seg === 'sink' ? 0.1 : 0.55) : 0) : 0, 9, dt, 0.5);
    if (at.tail2) { // what comes after follows late: up and down with the body, out in the turns, and never quite still
      const g = clamp(-v.y * 0.10, -0.35, 0.35) * (run || seg === 'up' ? 1 : 0), w = clamp(-turning * 0.16, -0.5, 0.5) + (seg === 'dig' ? 0.45 * Math.sin(time * 9) : state === 'walk' ? 0.10 * Math.sin(beat * TAU) : 0.14 * Math.sin(time * 1.1 + own.a) * (1 - run));
      more[0].to(0.5 * tail.x * run + g, 11, dt, 0.4); more[1].to(0.8 * more[0].x + 0.6 * g, 9, dt, 0.35); swish[0].to(0.4 * w, 10, dt, 0.5); swish[1].to(0.6 * w, 9, dt, 0.4); swish[2].to(0.8 * w, 8, dt, 0.35);
    }
    if (K.rest) flop.to(run ? clamp(v.y * 0.13, -0.4, 0.4) : 0, 16, dt, 0.45); // long ears swing with every leap
  }
  const still = (k) => mix(12, 4.2, k);

  function bones(to, start) {
    for (let i = 0; i < N; i++) { const o = i * 12, t = start + o, a = joints[i].at; for (let r = 0; r < 12; r += 4) { const m0 = W[o + r] * size, m1 = W[o + r + 1] * size, m2 = W[o + r + 2] * size; to[t + r] = m0; to[t + r + 1] = m1; to[t + r + 2] = m2; to[t + r + 3] = W[o + r + 3] - (m0 * a[0] + m1 * a[1] + m2 * a[2]); } }
  }
  put(0, 0, 0);
  return { kind, p, v, put, step, dodge, pounce, startle, bones, falls, legs, get state() { return state; }, get part() { return seg; }, get phase() { return phase(); }, get heading() { return yaw; }, get way() { return way; }, get flies() { return state === 'bound' && seg === 'air' ? left : 0; }, get reaches() { return Math.min(K.turn[0], K.turn[1] / Math.max(speed, 1)); }, get speed() { return speed; }, get size() { return size; }, get calm() { return calm; } };
}
