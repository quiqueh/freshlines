// What the animals on the snow do when you come. Pure JS: runs in Node tests. Resort-agnostic. How one moves is four-legs.js,
// who comes and where wildlife.js, which calls this.
//
// createSnowActs({ route, ground, rock, tree, spot, joints, rnd, groups, now }) -> { isards(places), hare(places), fox(places) }
//   places  { d, w, by } those side by side at one height of the line: by is where you come down, m beside the line 340 to 150 m before it, when they stand there.
//           (The hare's and the fox's may lie at different heights: one for each way down.)
//           They change over only while you can't see them
//   now     { time, sights, went, main, view }: what wildlife.js knows of your ride, kept up to date
//   each gives an act { kind, d, birds, step(dt, R) }, as the birds of wildlife.js
// The isards: 4 to 7 on a shoulder, nosing in the snow. A head comes up, then all; a moment nobody moves; then they bound off down the
// slope before you, one after another, and swing away to the side in good time. Each picks its own way round rocks and trees.
// The hare: folded up in the snow. Its ears go up; it shoots out before you, flat out, first one way and then the other, and off to the side.
// The fox: trots along down the slope, now and then jumps head first after a mouse, stops, looks at you, and lopes off.
import { createBeast } from './four-legs.js';

const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));
const ROOM = 3.4, WIDE = 0.95;                       // m, nobody nearer to you or the camera than this; m it keeps from rocks and trees
const TURNS = [0, 0.2, -0.2, 0.42, -0.42, 0.68, -0.68, 1, -1, 1.35, -1.35, 1.8, -1.8, 2.5, -2.5], TWO = [0, 0.6, -0.6, 1.3, -1.3];
// how each gets about, to think its way ahead: rad and m/s sideways it can turn with one bound, s its feet are on the snow and s it flies, m/s it gains with each
const GAIT = { isard: { turn: 0.95, across: 5, on: 0.17, fly: 0.38, up: 3 }, hare: { turn: 1.05, across: 16, on: 0.13, fly: 0.21, up: 6 }, fox: { turn: 0.85, across: 10, on: 0.16, fly: 0.16, up: 4 } };

export function createSnowActs({ route, ground, rock, tree, spot, joints, rnd, groups, now }) {
  const blocked = (x, z, y = ground(x, z)) => rock(x, y + 0.25, z) || rock(x, y + 0.95, z) || rock(x, y + 1.6, z) || tree(x, z) > y;
  const stone = (x, z) => { for (let i = -0.18; i < 0.2; i += 0.18) for (let j = -0.18; j < 0.2; j += 0.18) { const y = ground(x + i, z + j); if (rock(x + i, y + 0.05, z + j) || rock(x + i, y + 0.15, z + j)) return true; } return false; };
  // what stands round the place, remembered in squares of half a metre and learnt a few at a time while you're still far off
  function mapOf(x0, z0, small = false) { // (small: for one alone. A stone just out of the snow is in its way too, and it runs further)
    const CELL = 0.5, N = small ? 1200 : 720, I = Math.floor(x0 / CELL) - N / 2, J = Math.floor(z0 / CELL) - N / 2, was = new Uint8Array(N * N), RING = []; // 1: looked, 2: a rock, a tree or a wall of snow, 4: looked round it, 8: too near to one
    for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) if ((i || j) && Math.hypot(i, j) * CELL < WIDE + 0.25) RING.push(i * N + j);
    const stands = (k) => { let s = was[k]; if (!(s & 1)) { const x = (Math.floor(k / N) + I + 0.5) * CELL, z = (k % N + J + 0.5) * CELL; was[k] = s |= wall(x, z) || blocked(x, z) || small && stone(x, z) ? 3 : 1; } return s & 2; };
    let ring = 0, arc = 0;
    return {
      /** 0 free, 1 too near to something, 2 in it */
      shut(x, z) {
        const i = Math.floor(x / CELL) - I, j = Math.floor(z / CELL) - J; if (i < 3 || j < 3 || i >= N - 3 || j >= N - 3) return blocked(x, z) ? 2 : 0;
        const k = i * N + j, hit = stands(k); let s = was[k]; if (!(s & 4)) { s |= 4; if (hit || RING.some((r) => stands(k + r))) s |= 8; was[k] = s; }
        return s & 2 ? 2 : s & 8 ? 1 : 0;
      },
      learn(n) { while (n-- > 0 && ring < 170) { const side = arc % 4, q = Math.floor(arc / 4) * 2 - ring, i = side === 0 ? -ring : side === 1 ? ring : q, j = side < 2 ? q : side === 2 ? -ring : ring; stands((N / 2 + i) * N + N / 2 + j); stands((N / 2 + i) * N + N / 2 + j + 1); if (++arc >= 4 * (ring + 1)) { arc = 0; ring++; } } },
    };
  }
  let shut = (x, z) => (blocked(x, z) ? 2 : 0);
  const wall = (x, z) => Math.hypot(ground(x + 0.5, z) - ground(x - 0.5, z), ground(x, z + 0.5) - ground(x, z - 0.5)) > 1.45;
  const steep = (x, z, d = 0.8) => Math.hypot(ground(x + d, z) - ground(x - d, z), ground(x, z + d) - ground(x, z - d)) / (2 * d);

  /** can't you see it? out of the picture with room to spare, or behind the slope or a rock */
  function hidden(p, eye) {
    if (!eye) return false;
    const dx = p.x - eye.x, dy = p.y + 0.9 - eye.y, dz = p.z - eye.z, l = Math.hypot(eye.look.x, eye.look.z) || 1, f = (dx * eye.look.x + dz * eye.look.z) / l, far = Math.hypot(dx, dz);
    if (f < -4 || Math.abs(dz * eye.look.x - dx * eye.look.z) / l > 1.35 * (eye.across ?? 0.6) * f + 6) return true;
    for (let s = 4, n = 0; s < far - 1; s += 2) { const k = s / far, y = eye.y + dy * k, x = eye.x + dx * k, z = eye.z + dz * k; if ((ground(x, z) > y + 0.15 || rock(x, y, z)) && ++n > 1) return true; }
    return false;
  }

  /** do you see it well: in the picture, no slope and not your own back before it, and no further off than `far` m from the camera */
  function inPicture(p, eye, far, you) {
    if (!eye) return true;
    const dx = p.x - eye.x, dy = p.y + 0.15 - eye.y, dz = p.z - eye.z, l = Math.hypot(eye.look.x, eye.look.z) || 1, f = (dx * eye.look.x + dz * eye.look.z) / l, d = Math.hypot(dx, dy, dz);
    if (d > far || f < 1 || Math.abs(dz * eye.look.x - dx * eye.look.z) / l > 0.95 * (eye.across ?? 0.4) * f) return false;
    const ax = you.x - eye.x, az = you.z - eye.z, h = Math.hypot(dx, dz), a = (ax * dx + az * dz) / h, y = eye.y + dy * a / h - you.y; if (a > 0 && a < h && Math.abs(az * dx - ax * dz) / h < 0.5 && y > 0 && y < 1.6) return false;
    for (let k = 0.3; k < 0.95; k += 0.13) if (ground(eye.x + dx * k, eye.z + dz * k) > eye.y + dy * k) return false;
    return true;
  }

  // ---- which way: as near as it can to where it wants to go, round whatever stands there, and not across your line ----
  /** the way it would go turning off to h, as it really moves: straight while it flies, turning with its feet on the snow. m it is free, how near you it comes;
   *  then: after `then` m it turns off to h2 instead */
  function way(b, h, v, R, far, then = Infinity, h2 = 0) {
    const free = b.state !== 'bound' || b.part === 'crouch', S = 0.8, K = GAIT[b.kind]; // (from a stand it can go any way)
    let x = b.p.x, z = b.p.z, a = free ? h : b.way, y = ground(x, z), d = 0, near = Infinity, u = Math.max(b.speed, 2.5), fly = b.flies * u, on = K.on * u, turn = Math.min(K.turn, K.across / u), t = 0, was = 9;
    for (; d < far; d += S) {
      if (d >= then) h = h2;
      if (fly > 0) { fly -= S; if (fly <= 0) { on = K.on * u; turn = Math.min(K.turn, K.across / u); } }
      else { const q = clamp(wrap(h - a), -turn, turn) * Math.min(1, S / Math.max(on, S)); a += q; turn -= Math.abs(q); on -= S; if (on <= 0) { fly = K.fly * u; u += clamp(v - u, -4, K.up); } }
      x += Math.sin(a) * S; z -= Math.cos(a) * S; const g = ground(x, z), s = shut(x, z);
      if (s === 2 || s === 1 && !(d < 2.5 && was > 0) || g - y > 0.8 * S || g - y < -1.5 * S) break;
      was = s; y = g; t += S / u; if (t < 1.8) { const px = R.position.x + R.velocity.x * t, pz = R.position.z + R.velocity.z * t; near = Math.min(near, Math.hypot(x - px, z - pz)); if (R.eye) near = Math.min(near, Math.hypot(x - R.eye.x - R.velocity.x * t, z - R.eye.z - R.velocity.z * t) + 1); }
    }
    return { d, near };
  }
  function steer(b, want, R) {
    const fast = Math.max(3, Math.hypot(want.x, want.z)), h = Math.atan2(want.x, -want.z), look = 9 + 1.3 * Math.max(fast, b.speed); let best = null, least = Infinity;
    const weigh = (w, q, h_, v) => { const cost = Math.abs(q) + 8 * (1 - Math.min(1, w.d / look)) + (w.d < 9 ? 5 : 0) + (v < fast ? 0.7 : 0) + 1.6 * Math.max(0, ROOM + 1.8 - w.near); if (cost < least) { least = cost; best = { h: h_, free: w.d, v }; } };
    for (const q of TURNS) { weigh(way(b, h + q, fast, R, look), q, h + q, fast); if (q === 0 && least < 0.05) break; }
    // no way clear at once: first this way and then that, and slower
    if (best.free < look - 1) for (const v of b.flat ? [fast] : [fast, 0.45 * fast]) { for (const then of [5, 11]) for (const q of TURNS) for (const r of TWO) if (q !== r) weigh(way(b, h + q, v, R, look, then, h + r), 0.6 * Math.abs(q) + 0.5 * Math.abs(r) + 0.2, h + q, v); if (best.free >= look - 1) break; }
    b.goes = best.h; b.free = best.free;  b.most = best.free < 3.5 ? 0 : best.v; // (shut in: it stops, and sets off another way)
  }
  const want = { x: 0, z: 0 }, o = { calm: 0, look: null, face: null, short: false, open: null, near: null };
  let rider = null;
  /** nothing standing there; and how much too near to you, or the camera, that is */
  const open = (x, z, d) => { const s = shut(x, z); return !(s === 2 || s === 1 && d > 1.5); };
  const near = (x, z, t) => { const { position: p, velocity: v, eye: e } = rider, m = ROOM + 0.7 + 1.2 * t; return Math.max(0, m - Math.hypot(x - p.x - v.x * t, z - p.z - v.z * t), e ? m - 1 - Math.hypot(x - e.x - v.x * t, z - e.z - v.z * t) : 0); };
  /** one step; and never nearer to you than ROOM: at the very last it is carried past */
  function step(b, dt, R) {
    rider = R; o.open = open; o.near = near; b.step(dt, want, o); o.open = o.near = null;
    if (b.state !== 'bound') return;
    for (const [c, room] of [[R.position, ROOM - 0.2], [R.eye, ROOM - 1.1]]) {
      if (!c) continue; const dx = b.p.x - c.x, dz = b.p.z - c.z, l = Math.hypot(dx, dz) || 1e-3; if (l >= room || Math.abs(b.p.y - c.y) > 6) continue;
      let x = 0, z = 0; for (const q of [0, 0.25, -0.25, 0.5, -0.5, 0.8, -0.8, 0]) { const s = Math.sin(q), k = Math.cos(q); x = c.x + (dx * k - dz * s) / l * room; z = c.z + (dz * k + dx * s) / l * room; if (shut(x, z) < 2) break; }
      b.p.x = x; b.p.z = z; b.carried = (b.carried ?? 0) + 1;
    }
  }
  /** run that way, m/s: it thinks again with every bound */
  function run(b, dt, x, z, R) {
    const part = b.state === 'bound' ? b.part : ''; b.thought = (b.thought ?? 9) + dt; want.x = x; want.z = z;
    if (part !== b.was && part !== 'gather' && part !== 'push' && part !== 'air' || b.thought > 0.6) { steer(b, want, R); b.thought = 0; }
    b.was = part;
    const v = Math.min(Math.hypot(x, z), 2.5 + 0.65 * b.free, b.most); want.x = Math.sin(b.goes) * v; want.z = -Math.cos(b.goes) * v;
    aside(b, R); o.calm = 0; o.look = null; o.face = null; o.short = Math.hypot(b.p.x - R.position.x, b.p.z - R.position.z) < 34; step(b, dt, R); o.short = false;
  }
  /** and if you still came too near: one leap out of your way */
  function aside(b, R) {
    if (b.part === 'air' && b.state === 'bound') return;
    for (const [c, room] of [[R.position, ROOM], [R.eye, ROOM - 0.6]]) {
      if (!c) continue;
      const dx = b.p.x - c.x, dz = b.p.z - c.z, vx = R.velocity.x - b.v.x, vz = R.velocity.z - b.v.z, vv = vx * vx + vz * vz, t = vv > 0.1 ? clamp((dx * vx + dz * vz) / vv, 0, b.flat ? 0.45 : 1.15) : 0, ex = dx - vx * t, ez = dz - vz * t, e = Math.hypot(ex, ez);
      if (e > room + 0.5 || Math.abs(b.p.y - c.y) > 9) continue;
      const V = Math.hypot(R.velocity.x, R.velocity.z), s = V > 1 ? Math.sign(dz * R.velocity.x - dx * R.velocity.z) || 1 : 0, ux = V > 1 ? -R.velocity.z / V * s : dx / (Math.hypot(dx, dz) || 1), uz = V > 1 ? R.velocity.x / V * s : dz / (Math.hypot(dx, dz) || 1), on = V > 1 ? 0.35 * Math.min(V, 12) / V : 0;
      let to = null, most = -1;
      for (const k of [1, 0.6]) for (const q of [0, 0.4, -0.4, 0.8, -0.8]) {
        const c = Math.cos(q), s_ = Math.sin(q), wx = (ux * c - uz * s_) * 11 * k + R.velocity.x * on, wz = (uz * c + ux * s_) * 11 * k + R.velocity.z * on, l = Math.hypot(wx, wz); let d = 0; const far = 0.36 * l + 3;
        while (d < far && shut(b.p.x + wx / l * (d + 0.6), b.p.z + wz / l * (d + 0.6)) < (d < 1.5 ? 2 : 1)) d += 0.6;
        const good = Math.min(1, d / far) * 3 + k - 0.3 * Math.abs(q); if (good > most) { most = good; to = { x: wx, z: wz }; }
      }
      rider = R; if (b.dodge(to.x, to.z, open, near)) { b.goes = b.way; b.thought = 9; b.was = 'air'; }
      return;
    }
  }

  function isards(places) {
    let place = places[0], state = 'home', since = 0, side = 1, check = rnd() * 0.4, called = 0, map = null; // called: 1 they've seen you
    const herd = Array.from({ length: 4 + Math.floor(rnd() * 4) }, () => Object.assign(createBeast('isard', joints.isard, ground, rnd, { size: 1.13 + 0.12 * rnd() }), { act: 'home', since: 0, calm_: 1, nods: 2 + 6 * rnd(), sees: 0.5 * rnd(), goes: 0, free: 9, steps: 3 + 9 * rnd(), to: null }));
    groups.isard.push(...herd);
    // where each of them would stand, for every place: thought out at the top, so that changing over costs nothing
    const ready = new Map(places.map((q) => {
      const at = spot(q.d, q.w), put = [], m = mapOf(at.x + at.dx * 45, at.z + at.dz * 45); shut = m.shut;
      for (let n = 0; n < herd.length; n++) {
        let x = at.x, z = at.z, ok = false;
        for (let i = 0; i < 300 && !ok; i++) { const f = (rnd() - 0.5) * (11 + i * 0.12), e = (rnd() - 0.5) * (8 + i * 0.12); x = at.x + at.dx * f - at.dz * e; z = at.z + at.dz * f + at.dx * e; ok = steep(x, z) < 0.6 && !shut(x, z) && !shut(x + 1, z) && !shut(x - 1, z) && !shut(x, z + 1) && !shut(x, z - 1) && put.every((p) => Math.hypot(p.x - x, p.z - z) > 1.9); }
        put.push({ x, y: ground(x, z) + 0.6, z, heading: Math.atan2(at.dx, -at.dz) + (rnd() < 0.5 ? 1 : -1) * (0.5 + 1.4 * rnd()) });
      }
      return [q, { map: m, put }];
    }));
    /** to that place, if with `eye` nobody sees them go or come */
    function settle(q, eye = null) {
      const { map: m, put } = ready.get(q);
      if (eye && !(herd.every((b) => hidden(b.p, eye)) && put.every((p) => hidden(p, eye)))) return;
      place = q; map = m; shut = m.shut; herd.forEach((b, i) => { b.put(put[i].x, put[i].z, put[i].heading); b.spot = put[i]; b.to = null; });
    }
    settle(places[Math.floor(rnd() * places.length)]);
    const act = { kind: 'isards', d: place.d, birds: herd, get at() { return place.w; }, step(dt, R) {
      const p = R.position, { went, main } = now; let cx = 0, cz = 0; for (const b of herd) { cx += b.p.x / herd.length; cz += b.p.z / herd.length; }
      const dx = cx - p.x, dz = cz - p.z, far = Math.hypot(dx, dz), closing = (dx * R.velocity.x + dz * R.velocity.z) / Math.max(far, 1);
      since += dt; map.learn(state === 'home' ? 90 : 25);
      if (state === 'home') {
        // while you can't see them they change over to the place for the way you come
        if ((check -= dt) < 0) {
          check = 0.35;
          const line = spot(place.d, 0), off = (p.x - line.x) * -line.dz + (p.z - line.z) * line.dx, best = places.reduce((a, q) => (Math.abs((q.by ?? q.w) - off) < Math.abs((a.by ?? a.w) - off) - 2 ? q : a), place);
          if (best !== place && R.d > place.d - 340 && R.d < place.d - 145 && R.eye) settle(best, R.eye);
        }
        // they need a start: you're faster
        const v = clamp(went.v - 2.5, 8, 15.5), start = 27 + Math.max(0, went.v * (v / 5.2 + 0.45) - v * v / 10.4);
        if (called === 0 && (far < start + 1.5 * went.v && closing > 2.5 || far < 30)) { called = 1; since = 0; }
        if (called === 1 && since > 0.75 && (far < start && closing > 2.5 || far < 20)) { // off they go: the lowest first
          state = 'off'; since = 0; side = Math.sign(dz * went.x - dx * went.z) || 1;
          [...herd].sort((a, b) => (b.p.x - a.p.x) * went.x + (b.p.z - a.p.z) * went.z).forEach((b, i) => { b.waits = i ? 0.13 * i + 0.16 * rnd() : 0; b.lane = 1.6 + 1.0 * ((i * 2) % 5) + rnd(); b.lets = 12 + 1.3 * ((i * 3) % 4) + 2 * rnd(); b.fast = 14.4 + 1.6 * rnd(); b.out = 0.85 + 0.3 * rnd(); });
        }
      }
      for (const b of herd) {
        b.since += dt; const bx = b.p.x - p.x, bz = b.p.z - p.z, near = Math.hypot(bx, bz), f = bx * main.x + bz * main.z, e = bz * main.x - bx * main.z;
        if (state === 'off' && b.act === 'home' && since > b.waits) { b.act = 'ahead'; b.since = 0; }
        if (b.act === 'ahead') { // down the slope before you, each on its own line
          const v = clamp(went.v + (18 - f) * 0.5, 9, b.fast), lat = clamp((side * b.lane - e) * 0.8, -6.5, 6.5), on = Math.sqrt(Math.max(9, v * v - lat * lat));
          if (b.since > 1.1 && (f < b.lets || b.since > (now.sights > 13 ? 4 : 6.5) || went.v < 6)) { b.act = 'away'; b.since = 0; b.side = Math.sign(e + side * 0.8) || side; b.from = { x: main.x, z: main.z }; }
          run(b, dt, main.x * on - main.z * lat, main.z * on + main.x * lat, R);
        } else if (b.act === 'away') { // and off to the side, over the next rib
          const a = b.out * b.side, c = Math.cos(a), s = Math.sin(a), v = near > 75 ? 7 : b.fast;
          if (b.since > 3 && near > 95 && f < 20) { b.act = 'far'; b.since = 0; b.calm_ = 0; }
          run(b, dt, (b.from.x * c - b.from.z * s) * v, (b.from.z * c + b.from.x * s) * v, R);
        } else if (b.act === 'far' && b.state === 'bound') run(b, dt, Math.sin(b.goes), -Math.cos(b.goes), R); // coming to a stop
        else {
          if (b.act === 'far' && near < 42 && closing_(b, R) > 1) { b.act = 'away'; b.since = 0; b.side = Math.sign(e) || 1; b.from = { x: went.x, z: went.z }; }
          // standing: nose in the snow, now and then a look round, a few steps
          const up = b.act === 'far' ? b.since < 9 : called > 0 && since > b.sees; want.x = want.z = 0;
          b.nods -= dt; if (b.nods < 0) { b.calm_ = b.calm_ ? 0 : 1; b.nods = b.calm_ ? 4 + 6 * rnd() : 1.2 + 2 * rnd(); }
          b.steps -= dt; if (b.steps < 0 && !up) { const a = rnd() * 6.283, x = b.spot.x + 1.1 * Math.cos(a), z = b.spot.z + 1.1 * Math.sin(a); b.steps = 5 + 9 * rnd(); if (b.act === 'home' && !shut(x, z) && !shut(2 * x - b.p.x, 2 * z - b.p.z) && herd.every((q) => q === b || Math.hypot(q.p.x - x, q.p.z - z) > 1.7)) b.to = { x, z }; }
          if (b.to) { const tx = b.to.x - b.p.x, tz = b.to.z - b.p.z, l = Math.hypot(tx, tz); if (up || l < 0.25 || b.steps < 1) b.to = null; else { want.x = tx / l * 0.55; want.z = tz / l * 0.55; } }
          o.calm = up ? 0 : b.calm_; o.look = up ? p : null; o.face = null; aside(b, R); step(b, dt, R);
        }
      }
    } };
    return act;
  }
  const closing_ = (b, R) => -((R.position.x - b.p.x) * R.velocity.x + (R.position.z - b.p.z) * R.velocity.z) / Math.max(1, Math.hypot(R.position.x - b.p.x, R.position.z - b.p.z));

  // ---- one alone ----
  /** it lives at one of `places`, and while you can't see it it moves to where you come down, wherever that is: 165 to 80 m before them it looks for
   *  a spot between them, or beside them, that you will see well. live(b, dt, R, q): what it does; q: how you come to it */
  function alone(kind, places, size, facing, live) {
    let place = places[0], check = rnd() * 0.4, map = null;
    const b = Object.assign(createBeast(kind, joints[kind], ground, rnd, { size }), { act: 'home', since: 0, goes: 0, free: 9, seen: 0, tried: -1e3 }); groups[kind].push(b);
    const clear = (x, z) => steep(x, z) < 0.62 && !shut(x, z) && !shut(x + 0.7, z) && !shut(x - 0.7, z) && !shut(x, z + 0.7) && !shut(x, z - 0.7);
    const ready = new Map(places.map((q) => {
      const at = spot(q.d, q.w), m = mapOf(at.x + at.dx * 45, at.z + at.dz * 45, true); shut = m.shut; let x = at.x, z = at.z;
      for (let i = 0, a = rnd() * 6.283; i < 400; i++, a += 2.4) { const r = 0.32 * Math.sqrt(i); x = at.x + r * Math.cos(a); z = at.z + r * Math.sin(a); if (clear(x, z)) break; } // (the nearest free place to it)
      return [q, { map: m, x, y: ground(x, z) + 0.4, z, heading: Math.atan2(at.dx, -at.dz) + facing() }];
    }));
    const settle = (q, p = ready.get(q)) => { place = q; map = p.map; b.put(p.x, p.z, p.heading); b.spot = p; };
    const sees = (a, c) => { const ya = ground(a.x, a.z) + 2.6, yc = ground(c.x, c.z) + 0.4; for (let k = 0.12; k < 0.97; k += 0.12) if (ground(a.x + (c.x - a.x) * k, a.z + (c.z - a.z) * k) > ya + (yc - ya) * k) return false; return true; };
    /** where to wait for one who is w0 beside the line 165 to 110 m before: between the places for those who come beside them (by), further out than all of them beside the last */
    let aimed = null; const order = [...places].sort((a, c) => (a.by ?? a.w) - (c.by ?? c.w)), by = (q) => q.by ?? q.w;
    function waits(w0) {
      const i = order.findIndex((q) => by(q) >= w0); if (i <= 0) { const q = order[i < 0 ? order.length - 1 : 0]; return { d: q.d, w: q.w + 0.7 * (w0 - by(q)) }; }
      const a = order[i - 1], c = order[i], k = (w0 - by(a)) / Math.max(1, by(c) - by(a)); if (Math.abs(a.d - c.d) > 80) return k < 0.5 ? { d: a.d, w: a.w + 0.7 * (w0 - by(a)) } : { d: c.d, w: c.w + 0.7 * (w0 - by(c)) };
      return { d: a.d + (c.d - a.d) * k, w: a.w + (c.w - a.w) * k };
    }
    /** you passed without really seeing it: once you can't see it at all it waits for you again further down */
    const END = route.length - 110;
    function again(R, eye) {
      if (R.d < b.tried + 45 || !hidden(b.p, eye)) return; b.tried = R.d;
      const l = spot(R.d, 0), w0 = (R.position.x - l.x) * -l.dz + (R.position.z - l.z) * l.dx, all = [];
      for (const m of [90, 104, 118, 132, 146]) if (R.d + m < END) for (const s of [-8, 0, 8]) { const c = spot(R.d + m, w0 + s); let n = rnd() * 0.5 - Math.abs(s) / 16; for (const f of [58, 42, 28, 16]) n += sees(spot(R.d + m - f, w0), c); if (n > 2.4) all.push({ d: R.d + m, w: w0 + s, x: c.x, z: c.z, dx: c.dx, dz: c.dz, n }); }
      all.sort((a, c) => c.n - a.n); const m = all.length ? mapOf(all[0].x + all[0].dx * 45, all[0].z + all[0].dz * 45, true) : null, old = shut; if (m) shut = m.shut;
      for (const c of all.slice(0, 6)) if (clear(c.x, c.z) && hidden({ x: c.x, y: ground(c.x, c.z), z: c.z }, eye)) { settle({ d: c.d, w: c.w }, { map: m, x: c.x, z: c.z, heading: Math.atan2(c.dx, -c.dz) + facing() }); Object.assign(b, { act: 'home', since: 0, flat: false, shown: 0, tried: -1e3 }); return; }
      shut = old;
    }
    function comeOver(R, eye) {
      const l = spot(R.d, 0), w0 = (R.position.x - l.x) * -l.dz + (R.position.z - l.z) * l.dx, to = waits(w0); if (R.d < to.d - 165 || R.d > to.d - 80) return;
      const for_ = aimed ?? place; if (Math.hypot(for_.d - to.d, for_.w - to.w) < 7 || !hidden(b.p, eye)) return;
      // round about there, where you will see it best: on your way to it, and the snow it runs over after that
      const mine = (d) => w0 + (to.w - w0) * clamp((d - R.d) / (to.d - R.d), 0, 1), all = [];
      for (const m of [0, -12, 12, 24]) for (const s of [0, -5, 5]) { const c = spot(to.d + m, to.w + s); let n = (m || s ? 0 : 1.2) - Math.abs(s) / 6 - Math.abs(m) / 30; for (const f of [62, 46, 32, 20]) n += sees(spot(to.d + m - f, mine(to.d + m - f)), c); all.push({ d: to.d + m, w: to.w + s, x: c.x, z: c.z, dx: c.dx, dz: c.dz, n }); }
      all.sort((a, c) => c.n - a.n);
      for (const c of all) if (Math.hypot(c.x - b.p.x, c.z - b.p.z) > 3 && clear(c.x, c.z) && hidden({ x: c.x, y: ground(c.x, c.z), z: c.z }, eye)) { aimed = to; return settle({ d: c.d, w: c.w }, { map, x: c.x, z: c.z, heading: Math.atan2(c.dx, -c.dz) + facing() }); }
    }
    settle(places[Math.floor(rnd() * places.length)]);
    return { kind, get d() { return place.d; }, birds: [b], get at() { return place.w; }, step(dt, R) {
      const p = R.position, { went, main } = now, dx = b.p.x - p.x, dz = b.p.z - p.z, far = Math.hypot(dx, dz); b.since += dt; map.learn(b.act === 'home' ? 90 : 25); shut = map.shut;
      if (R.eye && inPicture(b.p, R.eye, ((R.eye.across ?? 0.4) > 0.6 ? 19 : 26) * b.size, R.position)) b.seen += dt; // (s you have really seen it)
      if (b.seen < 1 && R.eye && R.d > place.d + 12 && R.d > b.tried + 45) { again(R, R.eye); if (b.act === 'home') b.moved = true; }
      if (b.act === 'home' && (check -= dt) < 0) {
        check = 0.35; if (R.eye && !b.moved) comeOver(R, R.eye);
      }
      let mx = 0.4 * main.x + 0.6 * now.view.x, mz = 0.4 * main.z + 0.6 * now.view.z; { const l = Math.hypot(mx, mz) || 1; mx /= l; mz /= l; } // before you: where you go all in all, and where you look
      const q = { far, closing: (dx * R.velocity.x + dz * R.velocity.z) / Math.max(far, 1), before: dx * mx + dz * mz, beside: dz * mx - dx * mz, went, main: { x: mx, z: mz } }; // m it is before you, and beside that
      if (b.act === 'away' || b.act === 'far') leave(b, dt, R, q); else live(b, dt, R, q);
    } };
  }
  /** still, looking at you or not */
  function still(b, dt, R, calm, look) { want.x = want.z = 0; o.calm = calm; o.look = look ? R.position : null; o.face = null; aside(b, R); step(b, dt, R); }
  /** off to the side, until it is far away; there it stops */
  function leave(b, dt, R, q) {
    if (b.act === 'far') { if (b.state === 'bound') run(b, dt, Math.sin(b.goes), -Math.cos(b.goes), R); else { if (q.far < 42 && closing_(b, R) > 1) away(b, q); still(b, dt, R, b.since > 6 ? 1 : 0, b.since < 6); } return; }
    const a = b.out * b.side, c = Math.cos(a), s = Math.sin(a), v = q.far > 80 ? 0.55 * b.fast : b.fast;
    if (b.since > 3 && q.far > 100 && q.before < 30) { b.act = 'far'; b.since = 0; }
    run(b, dt, (b.from.x * c - b.from.z * s) * v, (b.from.z * c + b.from.x * s) * v, R);
  }
  function away(b, q) { b.act = 'away'; b.since = 0; b.flat = false; b.side = Math.sign(q.beside + 0.8 * (b.side ?? 0)) || 1; b.from = { x: q.main.x, z: q.main.z }; }

  /** m it is beside the middle of your picture (+ right) */
  function seenAt(b, R, q) { const E = R.eye; if (!E) return q.beside; const l = Math.hypot(E.look.x, E.look.z) || 1; return ((b.p.z - E.z) * E.look.x - (b.p.x - E.x) * E.look.z) / l; }

  function hare(places) {
    return alone('hare', places, 1.23 + 0.02 * rnd(), () => (rnd() < 0.5 ? 1 : -1) * (0.2 + 0.6 * rnd()), (b, dt, R, q) => {
      const v = clamp(q.went.v, 8, 36), start = Math.max(17, 1.6 * v) + Math.max(0, v - 24); // (the faster you come, the longer a start it needs)
      if (b.act === 'home') {
        if (q.far < start + 1.1 * v && q.closing > 2.5 || q.far < 24) { b.act = 'up'; b.since = 0; }
        else { b.nods = (b.nods ?? 2 + 4 * rnd()) - dt; if (b.nods < 0) { b.calm_ = b.calm_ ? 0 : 1; b.nods = b.calm_ ? 3 + 5 * rnd() : 1 + 1.5 * rnd(); } return still(b, dt, R, b.calm_ ?? 1, false); } // now and then its ears go up
      }
      if (b.act === 'up') {
        if (!(b.since > 0.45 && (q.far < start && q.closing > 2.5 || q.far < 17))) return still(b, dt, R, 0, true);
        b.act = 'ahead'; b.since = 0; b.side = Math.sign(q.beside) || 1; b.zig = -b.side; b.turns = 0; b.thought = 9; b.fast = 23.1 + 0.9 * rnd() + clamp(0.9 * (v - 23), 0, 3.5); b.out = 0.8 + 0.35 * rnd(); b.lets = 4 + rnd(); b.shown = 0;
      }
      // flat out before you, across and back: wider when it has the time. It turns once it is over far enough, never twice the same
      const low = (R.eye?.across ?? 0.4) > 0.6, ahead = low ? 5.8 : 10, e = 0.5 * (q.beside + seenAt(b, R, q)) - 0.8 * b.side, wide = clamp(0.17 * q.before, 1.3, 2.8); b.turns -= dt; // (half by your line and half by your picture, which comes round late; a little to one side: right before you your own back hides it)
      if (b.turns < 0 && e * b.zig > wide * b.reach_ || e * b.zig > wide + 1.5) { b.zig = -b.zig; b.turns = 0.42 + 0.35 * rnd(); b.reach_ = 0.6 + 0.8 * rnd(); } b.reach_ ??= 0.8;
      // m/s across, and round with your view as you turn; and on before you. Too near, it goes on first and across with what is left
      let across = clamp(b.zig * (6 + 1.6 * Math.max(0, -e * b.zig - 1)) + 0.9 * now.view.turn * (q.before + 5), -14, 14), on = q.went.v - clamp((q.before - ahead) * 0.75, -5, 9); // (a low wide window draws it smaller: it runs nearer there)
      if (b.since < 1.2) on = Math.max(on, Math.sqrt(b.fast * b.fast - across * across));
      if (Math.hypot(on, across) > b.fast) { if (q.before < ahead - 1) across = clamp(across, -(Math.sqrt(Math.max(0, b.fast * b.fast - on * on)) + 4), Math.sqrt(Math.max(0, b.fast * b.fast - on * on)) + 4); on = Math.sqrt(b.fast * b.fast - across * across); }
      on = Math.max(on, 7);
      b.flat = q.before < 16; // (never slower right before you)
      if (inPicture(b.p, R.eye, low ? 13.5 : 18.5, R.position)) b.shown += dt; // (s you have seen it well: it stays before you till then)
      if (b.since > 1.3 && (q.before < b.lets - 1.5 || q.before < b.lets && b.shown > 1 || b.shown > 2.6 || b.since > 9 || q.went.v < 5)) away(b, q);
      run(b, dt, q.main.x * on - q.main.z * across, q.main.z * on + q.main.x * across, R);
    });
  }

  function fox(places) {
    return alone('fox', places, 1.15 + 0.10 * rnd(), () => (rnd() - 0.5) * 0.5, (b, dt, R, q) => {
      const v = clamp(q.went.v, 8, 36), start = 15 + 1.35 * v + Math.max(0, v - 23); b.hunts ??= rnd() < 1 / 3;
      if (b.act === 'home') { // along down the slope, a little nearer to where you will pass
        if (q.far > 190 || q.closing < 0 && q.far > 60) return still(b, dt, R, 1, false);
        if (b.hunts && b.state === 'walk' && q.far < 3.1 * v + 2 && q.far > 2.5 * v) { const at = (m) => { const x = b.p.x + Math.sin(b.way) * m, z = b.p.z - Math.cos(b.way) * m; return !shut(x, z) && steep(x, z) < 0.75; }; if (at(1.2) && at(2.2) && at(3.2) && b.pounce(2.0 + 0.5 * rnd())) { b.hunts = false; b.act = 'hunts'; b.since = 0; } }
        if (b.act === 'home') { if (q.far < start + 0.95 * v && q.closing > 2.5 || q.far < 30) { b.act = 'looks'; b.since = 0; } else { const l = clamp((3.5 * Math.sign(q.beside || 1) - q.beside) * 0.25, -1.5, 1.5); return run(b, dt, q.main.x * 2.5 - q.main.z * l, q.main.z * 2.5 + q.main.x * l, R); } }
      }
      if (b.act === 'hunts') { if (b.state === 'pounce') { if (q.far < 1.75 * v + 6) b.startle(); want.x = want.z = 0; o.calm = 0; o.look = o.face = null; aside(b, R); return step(b, dt, R); } b.act = 'looks'; b.since = 0.3; } // (you're near by now: a short look)
      if (b.act === 'looks') {
        if (b.since < 0.55 || q.far > start && q.closing > 0 && b.since < 5 || q.closing < 0 && q.far > 30) return still(b, dt, R, 0, true);
        b.act = 'ahead'; b.since = 0; b.side = Math.sign(q.beside) || 1; b.thought = 9; b.fast = 19 + 0.9 * rnd() + clamp(0.6 * (v - 23), 0, 3.5); b.out = 0.8 + 0.3 * rnd(); b.lets = 3.8 + rnd(); b.shown = 0; b.lane = 1.3 + 1.2 * rnd();
      }
      const V = b.since < 1.4 ? b.fast : clamp(q.went.v - clamp((q.before - 7.5) * 0.6, -5, 6), 7.5, b.fast), lat = clamp((b.side * b.lane - q.beside) * 0.8 + 0.6 * now.view.turn * (q.before + 5), -8, 8), on = Math.sqrt(Math.max(9, V * V - lat * lat));
      b.flat = q.before < 16;
      if (inPicture(b.p, R.eye, (R.eye?.across ?? 0.4) > 0.6 ? 24 : 32, R.position)) b.shown += dt;
      if (b.since > 1 && (q.before < b.lets - 1.5 || q.before < b.lets && b.shown > 1 || b.shown > 4.5 || b.since > 10 || q.went.v < 5)) away(b, q);
      run(b, dt, q.main.x * on - q.main.z * lat, q.main.z * on + q.main.x * lat, R);
    });
  }
  return { isards, hare, fox };
}
