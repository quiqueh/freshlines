// How a bird flies: it goes where it wants to as a body with weight, leans into its turns, beats its wings when it needs to and
// glides when it doesn't, folds them to drop. Pure JS, no imports: runs in Node tests. Resort-agnostic.
//
// createBird(kind, joints, rnd) -> { p, v, step(dt, want, o), bones(to, at), spin(), size, ... }
//   kind    BIRDS below; joints: [{ name, parent (index, -1), at: [x, y, z] }] as in assets/animals.glb; rnd: () -> 0..1
//   step    want { x, y, z }: the velocity it would like to have (m/s). o.tuck 0..1: how far it folds its wings; o.look { x, y, z }: what it looks at
//   bones   writes each joint's matrix (3 rows of 4, in the world, from the bird as it was made) to an array from `at` on
//   spin    once round its own length, wings drawn in
// Axes as everywhere: x east, y up, -z north; heading clockwise from north. A bird was made looking along -z.

const G = 9.81, clamp = (x, a, b) => Math.max(a, Math.min(b, x)), mix = (a, b, k) => a + (b - a) * k;
const ease = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export const BIRDS = {
  chough: {
    span: 0.8, slow: 5.5,                    // m; m/s: slower than this it has to beat its wings
    push: 20, sharp: 2.6,                    // m/s2 it can pull at most; 1/s, how fast it gets the speed it wants
    beat: 4.3, deep: 0.78, bob: 0.016,       // beats a second; rad, up and down from the middle; m, the body the other way
    roll: 9, turn: 9, most: 1.35,            // 1/s: how fast it leans, and turns its bill; rad it leans at most
    tucks: [13, 25, 0.42],                   // m/s from, to: the faster the more it draws its wings in, up to so much
    glide: { arm: 0.10, fore: -0.04, hand: 0.02, tip: 0.05 },   // rad: how it holds its wings: + up
    rests: [0.5, 1.7], bouts: [0.5, 1.3],    // s it glides between beating, s it beats
    trim: 0.6,                               // how much it works its wings and tail while it glides
  },
  vulture: {
    span: 2.6, slow: 8.5, push: 9.5, sharp: 1.9, beat: 2.0, deep: 0.62, bob: 0.05, roll: 2.6, turn: 2.8, most: 0.95, tucks: [16, 30, 0.4],
    glide: { arm: 0.13, fore: 0.02, hand: 0.03, tip: 0.12 }, rests: [9, 24], bouts: [1.2, 1.8], trim: 1,
  },
  ptarmigan: { // whirring, then a glide on wings bowed down
    span: 0.75, grow: 1.25, slow: 8, push: 26, sharp: 2.4, beat: 8.5, deep: 0.74, bob: 0.012, roll: 7, turn: 7, most: 1.1, tucks: [24, 36, 0.25],
    glide: { arm: -0.08, fore: -0.08, hand: -0.12, tip: -0.06 }, rests: [0.5, 1.4], bouts: [0.5, 1.0], trim: 0.4,
  },
  trencalos: { // the bearded vulture: hardly ever beats its wings, holds them flat
    span: 2.7, slow: 9, push: 12, sharp: 1.8, beat: 1.7, deep: 0.5, bob: 0.05, roll: 2.4, turn: 2.6, most: 0.95, tucks: [22, 40, 0.35],
    glide: { arm: 0.04, fore: -0.02, hand: -0.03, tip: 0.05 }, rests: [14, 30], bouts: [1.0, 1.5], trim: 0.9,
  },
};

export function createBird(kind, joints, rnd) {
  const K = BIRDS[kind], N = joints.length, index = Object.fromEntries(joints.map((j, i) => [j.name, i]));
  const own = { size: (K.grow ?? 1) * (0.95 + 0.1 * rnd()), beat: 0.92 + 0.16 * rnd(), a: rnd() * 9, b: rnd() * 9 };
  const p = { x: 0, y: 0, z: 0 }, v = { x: 0, y: 0, z: 0 }, acc = { x: 0, y: 0, z: 0 };
  let yaw = 0, pitch = 0, roll = 0, rollV = 0, phase = rnd() * 6.28, amp = 0, tuck = 0, load = 1, beating = false, till = rnd() * K.rests[1], time = rnd() * 50, spun = -1, headYaw = 0, headPitch = 0, fan = 0;
  const W = new Float64Array(N * 12), L = new Float64Array(12);

  function put(x, y, z, vx, vy, vz) { // there at once, flying that way
    p.x = x; p.y = y; p.z = z; v.x = vx; v.y = vy; v.z = vz; acc.x = acc.y = acc.z = 0;
    yaw = Math.atan2(vx, -vz); pitch = Math.atan2(vy, Math.hypot(vx, vz)) * 0.8; roll = rollV = 0; spun = -1;
  }

  function step(dt, want, { tuck: tucked = 0, look = null } = {}) {
    time += dt;
    let ax = (want.x - v.x) * K.sharp, ay = (want.y - v.y) * K.sharp, az = (want.z - v.z) * K.sharp;
    const most = K.push * (tucked > 0.5 ? 1.3 : 1), l = Math.hypot(ax, ay, az), cut = l > most ? most / l : 1;
    ax *= cut; ay *= cut; az *= cut;
    v.x += ax * dt; v.y += ay * dt; v.z += az * dt;
    p.x += v.x * dt; p.y += v.y * dt; p.z += v.z * dt;
    const k = 1 - Math.exp(-14 * dt);
    acc.x += (ax - acc.x) * k; acc.y += (ay - acc.y) * k; acc.z += (az - acc.z) * k;
    const level = Math.hypot(v.x, v.z), speed = Math.hypot(level, v.y);
    // the bill goes where it goes, the wings carry it round the turn
    if (level > 0.8) yaw += clamp(wrap(Math.atan2(v.x, -v.z) - yaw) * (1 - Math.exp(-K.turn * dt)), -7 * dt, 7 * dt);
    const side = acc.x * Math.cos(yaw) + acc.z * Math.sin(yaw), up = Math.max(2.5, G + acc.y);
    const lean = clamp(Math.atan2(side, up), -K.most, K.most) + 0.05 * Math.sin(time * 1.7 + own.a) * (1 - amp);
    rollV += ((lean - roll) * K.roll * K.roll - 2 * K.roll * rollV) * dt; roll += rollV * dt;
    load += (clamp(Math.hypot(side, up) / G, 0.3, 2.4) - load) * k;
    const nose = 0.78 * Math.atan2(v.y, Math.max(level, 0.5)) + 0.05 + 0.28 * ease(K.slow * 1.3, K.slow * 0.5, speed);
    pitch += (nose - pitch) * (1 - Math.exp(-K.roll * 0.8 * dt));
    // beating or gliding: up, faster or very slow it works; else it rests, and now and then beats a little
    const along = (ax * v.x + ay * v.y + az * v.z) / Math.max(speed, 1), needs = v.y / (0.16 * K.slow) + along * 0.28 + 2.2 * ease(K.slow, K.slow * 0.5, speed);
    till -= dt;
    if (needs > 1.3) { beating = true; till = Math.max(till, K.bouts[0]); }
    else if (till <= 0) { beating = !beating && needs > -1.2; const r = beating ? K.bouts : K.rests; till = mix(r[0], r[1], rnd()); }
    const fold = Math.max(tucked, K.tucks[2] * ease(K.tucks[0], K.tucks[1], speed)), work = beating ? (1 - 0.92 * tucked) * clamp(0.55 + 0.16 * needs, 0.45, 1) : 0;
    amp += (work - amp) * (1 - Math.exp(-(work > amp ? 9 : 5) * dt));
    tuck += (fold - tuck) * (1 - Math.exp(-9 * dt));
    phase += 2 * Math.PI * K.beat * own.beat * (1 + 0.12 * clamp(needs, 0, 3) - 0.1) * dt;
    if (spun >= 0) { spun += dt / 0.62; if (spun >= 1) spun = -1; }
    fan += (clamp(0.12 * (load - 1) + 0.9 * ease(K.slow * 1.5, K.slow * 0.6, speed) + 0.25 * Math.abs(rollV) / K.roll - 0.35 * tuck, -0.35, 0.8) - fan) * (1 - Math.exp(-6 * dt));
    // the head stays level, and turns to what it looks at
    let hy = 0.45 * Math.sin(time * 0.7 + own.b) * (1 - amp) * (0.6 + 0.4 * Math.sin(time * 1.9 + own.a)), hp = -0.18 * (1 - amp) * Math.max(0, Math.sin(time * 0.53 + own.a));
    if (look) {
      const dx = look.x - p.x, dz = look.z - p.z;
      hy = clamp(wrap(Math.atan2(dx, -dz) - yaw), -1.25, 1.25); hp = clamp(Math.atan2(look.y - p.y, Math.hypot(dx, dz)) - pitch, -0.9, 0.4);
    }
    const h = 1 - Math.exp(-6 * dt); headYaw += (hy - headYaw) * h; headPitch += (hp - headPitch) * h;
  }

  // local turn: about the upright, then the length, then the span, as the wings need it
  function joint(i, ry, rz, rx, s = 1) {
    const J = joints[i], P = J.parent, cy = Math.cos(ry), sy = Math.sin(ry), cz = Math.cos(rz), sz = Math.sin(rz), cx = Math.cos(rx), sx = Math.sin(rx);
    // Ry * Rz * Rx
    L[0] = cy * cz * s; L[1] = (-cy * sz * cx + sy * sx) * s; L[2] = (cy * sz * sx + sy * cx) * s;
    L[4] = sz * s; L[5] = cz * cx * s; L[6] = -cz * sx * s;
    L[8] = -sy * cz * s; L[9] = (sy * sz * cx + cy * sx) * s; L[10] = (-sy * sz * sx + cy * cx) * s;
    const o = i * 12;
    if (P < 0) { for (let k = 0; k < 12; k++) W[o + k] = L[k]; return; }
    const q = P * 12, a = joints[P].at, tx = J.at[0] - a[0], ty = J.at[1] - a[1], tz = J.at[2] - a[2];
    for (let r = 0; r < 12; r += 4) {
      const m0 = W[q + r], m1 = W[q + r + 1], m2 = W[q + r + 2];
      W[o + r] = m0 * L[0] + m1 * L[4] + m2 * L[8]; W[o + r + 1] = m0 * L[1] + m1 * L[5] + m2 * L[9]; W[o + r + 2] = m0 * L[2] + m1 * L[6] + m2 * L[10];
      W[o + r + 3] = m0 * tx + m1 * ty + m2 * tz + W[q + r + 3];
    }
  }

  function bones(to, at) {
    const s = Math.sin(phase), d = Math.cos(phase), rise = Math.max(0, d), fall = Math.max(0, -d), g = K.glide, A = K.deep * amp;
    const turnBy = spun >= 0 ? 2 * Math.PI * ease(0, 1, spun) : 0, f = clamp(tuck + 0.30 * amp * rise + (spun >= 0 ? 0.5 * Math.sin(Math.PI * spun) : 0), 0, 1);
    // the body: heading, nose up, lean (Ry(-yaw) Rx(pitch) Rz(-roll)); it sinks as the wings go up
    const cy = Math.cos(yaw), sy = Math.sin(yaw), P = pitch + 0.05 * amp * d, cp = Math.cos(P), sp = Math.sin(P), R = -(roll + turnBy), cr = Math.cos(R), sr = Math.sin(R), z = own.size;
    const b = index.body * 12, bob = -K.bob * amp * s;
    const m = [cy * cr - sy * sp * sr, -cy * sr - sy * sp * cr, -sy * cp, cp * sr, cp * cr, -sp, sy * cr + cy * sp * sr, -sy * sr + cy * sp * cr, cy * cp];
    for (let r = 0; r < 3; r++) { for (let c = 0; c < 3; c++) W[b + r * 4 + c] = m[r * 3 + c] * z; W[b + r * 4 + 3] = m[r * 3 + 1] * bob + (r === 0 ? p.x : r === 1 ? p.y : p.z); }
    joint(index.head, -headYaw, 0.75 * roll * (spun >= 0 ? 0 : 1), headPitch - 0.6 * (P - pitch));
    // gliding is work too: it draws a wing in a little and lets it out, twists its tail to steer, and the gusts bend its fingers
    const still = K.trim * (1 - amp) * (1 - tuck), gusty = 0.35 + 0.65 * Math.max(0, Math.sin(time * 0.9 + own.b)), flick = Math.sin(time * 5.3 + own.a) + 0.6 * Math.sin(time * 8.7 + own.b);
    joint(index.tail, 0.10 * still * Math.sin(time * 0.8 + own.a), 0.35 * clamp(rollV * 0.25, -0.5, 0.5) + still * (0.24 * Math.sin(time * 1.15 + own.b) + 0.05 * flick * gusty), 0.10 * (load - 1) - 0.12 * amp * d - 0.05);
    joint(index.tailL, -fan * 0.5, 0, 0); joint(index.tailR, fan * 0.5, 0, 0);
    const gust = 0.04 * Math.sin(time * 2.3 + own.b) * (1 - amp), flex = 0.10 * (load - 1);
    for (const [S, q] of [['R', 1], ['L', -1]]) {
      const reach = f + still * 0.13 * (0.6 + Math.sin(time * 0.75 + own.b + 1.3 * q) * 0.6 + 0.3 * Math.sin(time * 1.9 + own.a - q)), lift = still * (0.05 * Math.sin(time * 1.3 + own.a) + 0.035 * q * Math.sin(time * 1.05 + own.b) + 0.012 * flick * gusty);
      const arm = g.arm + A * (s + 0.12) + gust * q - 0.10 * f + lift, fore = g.fore + A * (-0.42 * rise + 0.12 * fall) + 0.4 * flex, hand = g.hand + A * (-0.62 * rise + 0.20 * fall) + 0.6 * flex - 0.06 * f + 0.8 * lift, tip = g.tip + A * (-0.35 * rise + 0.5 * fall) + 1.2 * flex + 2.2 * lift + still * gusty * 0.05 * Math.sin(time * 6.1 + own.a + 2 * q);
      const twist = 0.30 * A * -d + 0.05 * q * clamp(rollV * 0.4, -1, 1);
      joint(index['arm' + S], -q * (0.72 * reach), q * arm, twist < 0 ? twist * 0.5 : -twist * 0.6);
      joint(index['fore' + S], q * (1.18 * reach), q * fore, 0);
      joint(index['hand' + S], -q * (1.30 * reach - 0.05), q * hand, -twist * 0.5);
      joint(index['tip' + S], -q * 0.10 * f, q * tip, 0);
    }
    // from where it was made to where it is now
    for (let i = 0; i < N; i++) {
      const o = i * 12, a = joints[i].at, t = at + o;
      for (let r = 0; r < 12; r += 4) { to[t + r] = W[o + r]; to[t + r + 1] = W[o + r + 1]; to[t + r + 2] = W[o + r + 2]; to[t + r + 3] = W[o + r + 3] - (W[o + r] * a[0] + W[o + r + 1] * a[1] + W[o + r + 2] * a[2]); }
    }
  }
  return { kind, p, v, put, step, bones, spin() { if (spun < 0) spun = 0; }, get spinning() { return spun >= 0; }, get size() { return own.size; }, get lean() { return roll; }, get heading() { return yaw; }, get beating() { return amp; }, get tucked() { return tuck; } };
}
