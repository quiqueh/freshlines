// The snow the board throws up, from moment to moment: how much of it, from where, which way, and for how long it
// flies. Pure JS (imports only nose-turn.js, also pure): runs in Node tests. Resort-agnostic. powder.js draws it.
//
// Two kinds:
//   GRAIN   fine loose snow: thrown up, falls, gone when it lands
//   PUFF    a piece of the cloud of dust that hangs: slows at once, grows, drifts with the wind, thins out
// How much follows what the board does (a carve's load on its edge, a skid, ploughing through deep snow, a fall), how fast,
// and how much loose snow there is: little on the groomed piste, more beside it, most knee-deep.
//
// createPowderLogic({ softAt, seed, plume }) -> {
//   work(state)                        what the board does right now: { sheet, fan, bow, burst } each 0..1, loose, cloud 0..1, power
//   step(state, dt, ground, born)      calls born(bit) for each new bit; ground: the snow under the board { y, nx, ny, nz },
//                                      or null: no snow to throw (bare ground, in the air)
//   reset()
// }
//   softAt(x, z): how soft the snow is (conditions.js softness)
//   plume: the arcade game's snow (mountain.html): a hard turn throws a tall white curtain out to the side that goes along with
//          you while it rises, a landing bursts, and at speed the tail always trails a little. Freshlines doesn't use it
//   a bit: { kind, x, y, z, vx, vy, vz, ago, life, size, grown, thick, seed, gy, sx, sz }
//     ago: s before the end of this step it left the board; life: s it is seen; size -> grown: m across at first and at
//     the end; thick: how much it covers as it leaves, 0..1 (less as it grows); the snow under it: gy m high at x, z, rising sx, sz per m
//     (the same object each time: copy what you keep)
// flyAt(bit, t, wind, air) -> { x, y, z }   where it is t s after it left (powder.js does the same sum on the graphics chip)

import { touching } from './nose-turn.js';

export const GRAIN = 0, PUFF = 1;
// drag (1/s) and gravity (m/s2) of each: a grain falls at up to 4 m/s, dust settles at 0.16; wind: the share of it it takes on
export const AIR = [{ drag: 2.2, fall: 9, wind: 0.3 }, { drag: 2.4, fall: 0.38, wind: 1 }];
// ...and in a plume: thrown harder and heavier, it keeps its way for longer
export const AIR_PLUME = [{ drag: 0.9, fall: 10, wind: 0.3 }, { drag: 1.5, fall: 1.1, wind: 1 }];

const DEG = Math.PI / 180;
const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
const lerp = (a, b, t) => a + (b - a) * t;
const GRAINS = 60000, PUFFS = 150; // a second, at the very most work on the loosest snow
const PLUME = { grains: 14000, puffs: 230, splash: 0.16 }; // the same for a plume; s a landing's burst goes on

export function flyAt(b, t, wind = { x: 0, z: 0 }, air = AIR) {
  const { drag, fall, wind: w } = air[b.kind], e = (1 - Math.exp(-drag * t)) / drag, wx = wind.x * w, wz = wind.z * w;
  return { x: b.x + wx * t + (b.vx - wx) * e, y: b.y + (b.vy + fall / drag) * e - (fall / drag) * t, z: b.z + wz * t + (b.vz - wz) * e };
}

// s until it meets the snow, taken as flat (sloping sx, sz) around where it left. Newton's steps from beyond the landing:
// the height over the snow is a curve that only bends down, so they close in from that side and never overshoot
export function landsAfter(b, wind = { x: 0, z: 0 }, air = AIR) {
  const { drag, fall, wind: w } = air[b.kind], wx = wind.x * w, wz = wind.z * w;
  const up = b.vy + fall / drag - b.sx * (b.vx - wx) - b.sz * (b.vz - wz), down = fall / drag + b.sx * wx + b.sz * wz, h = Math.max(0, b.y - b.gy);
  if (down <= 0.01) return Infinity;
  let t = (h + Math.max(0, up) / drag) / down;
  for (let i = 0; i < 6; i++) {
    const e = Math.exp(-drag * t), over = h + up * (1 - e) / drag - down * t, rate = up * e - down;
    if (rate >= 0) return 0;
    t -= over / rate;
  }
  return Math.max(0, t);
}

export function createPowderLogic({ softAt = null, seed = 7, wind = { x: 0, z: 0 }, plume = false, powder = null } = {}) { // powder(x, z): m of loose powder on top (a plume only): a turn throws sooner, and a trail of it hangs behind him
  let rnd = seed, owed = [0, 0];
  let air = null, splash = 0, left = 0, clock = 0; // (plume) the speed you fall with; how hard you landed 0..1, and s of that burst still to come
  const r01 = () => ((rnd = (rnd * 16807) % 2147483647) / 2147483647);
  const bit = {};

  function work(s) {
    const vh = Math.hypot(s.velocity.x, s.velocity.z), soft = softAt ? softAt(s.position.x, s.position.z) : 0.5, deep = s.surface?.deep || 0;
    const skid = smooth(5 * DEG, 22 * DEG, s.slip || 0), edge = Math.abs(s.edgeAngle || 0);
    // a carve's load: lateral g, roughly, from the edge angle and the speed; deep snow gives sooner
    const load = smooth((12 - 6 * deep) * DEG, 42 * DEG, edge) * smooth(3, 15, vh);
    const down = s.fallen ? smooth(1, 6, vh) : 0;
    return {
      sheet: (1 - skid) * load, fan: skid * smooth(1.5, 13, vh), bow: 0.4 * deep * smooth(2, 11, vh) * (1 - skid), burst: 0.8 * down,
      loose: 0.2 + 0.4 * Math.min(soft, 1) + 0.4 * deep, cloud: Math.min(1, 0.1 + 0.5 * smooth(0.1, 1.2, soft) + 0.4 * deep),
      power: 0.55 + 0.45 * smooth(4, 20, vh) + 0.15 * deep, deep,
    };
  }

  // the same for a plume: a turn throws from the moment the edge bites, more the harder and faster; powder or not, there is always some
  function workPlume(s) {
    const vh = Math.hypot(s.velocity.x, s.velocity.z), soft = softAt ? softAt(s.position.x, s.position.z) : 0.5;
    const edge = Math.abs(s.edgeAngle || 0), lay = powder ? Math.min(1.6, powder(s.position.x, s.position.z) / 0.05) : 0, hard = smooth((10 - 4 * lay) * DEG, 46 * DEG, edge) * smooth(3, 16, vh), skid = smooth(14 * DEG, 40 * DEG, s.slip || 0);
    const all = smooth(0.02, 0.9, soft), press = touching(s); // (on the nose or tail, swinging round: a little fan, from there)
    return { sheet: (1 - skid) * hard, fan: Math.max(skid, press ? 0.4 * press.on * press.round : 0) * smooth(1.5, 12, vh), bow: 0, burst: s.fallen ? 0.45 * smooth(1, 6, vh) : 0, splash: left > 0 ? splash : 0, wake: (0.1 + 0.14 * lay) * smooth(7 - 3 * lay, 20, vh),
      loose: 0.12 + 0.88 * all, cloud: 0.08 + 0.92 * all, power: 0.5 + 0.5 * smooth(5, 21, vh), hard };
  }
  // thrown in fingers, not in one even sheet: how hard (0.55..1.3) and how steeply (rad more or less), from one moment to the next
  const finger = (t) => 0.93 + 0.2 * Math.sin(t * 27) + 0.17 * Math.sin(t * 43 + 1.7), steeper = (t) => 0.16 * Math.sin(t * 19 + 0.6) + 0.1 * Math.sin(t * 34);

  function makePlume(s, kind, mode, W, g, ago) {
    const v = s.velocity, vh = Math.hypot(v.x, v.z) || 1, tx = v.x / vh, tz = v.z / vh, puff = kind === PUFF;
    const nx = Math.sin(s.heading), nz = -Math.cos(s.heading), rx = Math.cos(s.heading), rz = Math.sin(s.heading), end = nx * tx + nz * tz < 0 ? -1 : 1; // (end: which way round he rides)
    const outer = -Math.sign(s.edgeAngle || 1), r = r01(), force = W.power * finger(clock - ago);
    let along, ox, oz, out, up, carry = 0.72 + 0.12 * r01(), aside = (r01() + r01() - 1) * 0.3, side = 0.16;
    if (mode === 'sheet' || mode === 'fan') { // up and out off the edge from between the feet back: steepest where it is thrown hardest
      along = -0.05 - 0.6 * r01(); const dir = mode === 'fan' ? Math.sign(v.x * rx + v.z * rz) || 1 : outer; ox = rx * dir; oz = rz * dir;
      const spill = r01() < 0.26 ? 0.4 : 1; // (some of it only spills over beside the track: the curtain stands on the snow)
      const lift = Math.max(0.12, (0.3 + 0.66 * r01() + steeper(clock - ago)) * spill), hard = (2.2 + 6.6 * r ** 0.8) * spill * force * (0.45 + 0.55 * Math.max(W.hard, W.fan)) * (puff ? 1 : 0.9 + 0.55 * r01());
      out = hard * Math.cos(lift); up = hard * Math.sin(lift);
    } else if (mode === 'splash') { // a landing: two wings, one each side, and a little low at the feet: what flies straight ahead or back would hide the rider
      along = (r01() - 0.5) * 1.4; const low = r01() < 0.22, a = (r01() < 0.5 ? -1 : 1) * (low ? 1.8 * r01() : 0.95 + 0.75 * r01()); ox = tx * Math.cos(a) - tz * Math.sin(a); oz = tz * Math.cos(a) + tx * Math.sin(a); side = 0.2; carry *= 0.92;
      const lift = low ? 0.08 + 0.2 * r01() : 0.3 + 0.7 * r01(), hard = (low ? 1.2 + 3.5 * r : 3.4 + 5 * r) * (0.4 + 0.6 * W.splash); out = hard * Math.cos(lift); up = hard * Math.sin(lift);
    } else if (mode === 'burst') { along = (r01() - 0.5) * 1.8; ox = tx; oz = tz; out = 0.8 + 3 * r; up = 1 + 4 * r01() * r01(); aside += (r01() - 0.5) * 0.9; side = 0; carry = 0.5; }
    else { along = -0.55 - 0.25 * r01(); const k = r01() < 0.5 ? -1 : 1; ox = rx * k; oz = rz * k; out = 0.3 + 1.2 * r; up = 0.3 + 1.3 * r01(); carry = 0.45; } // the wake off the tail
    along *= end; const press = touching(s); if (press) along = lerp(along, along * 0.25, press.on);
    const x = s.position.x + nx * along + ox * side - v.x * ago + (press?.x ?? 0), z = s.position.z + nz * along + oz * side - v.z * ago + (press?.z ?? 0);
    const sx = -g.nx / Math.max(0.2, g.ny), sz = -g.nz / Math.max(0.2, g.ny);
    bit.kind = kind; bit.ago = ago; bit.seed = r01();
    bit.vx = v.x * carry + (ox - oz * aside) * out; bit.vz = v.z * carry + (oz + ox * aside) * out; bit.vy = up + sx * bit.vx + sz * bit.vz;
    bit.gy = g.y + sx * (x - s.position.x) + sz * (z - s.position.z); bit.sx = sx; bit.sz = sz; bit.x = x; bit.z = z;
    if (puff) {
      const much = mode === 'wake' ? 0.45 : 0.55 + 0.45 * (mode === 'splash' ? W.splash : W.hard);
      bit.size = 0.22 + 0.2 * r01(); bit.grown = (1.1 + 1.3 * r01()) * much * (0.5 + 0.5 * W.cloud); bit.y = bit.gy + 0.3 * bit.size;
      bit.life = lerp(0.7, 2.1, W.cloud) * (0.55 + 0.9 * r01()) * (0.6 + 0.4 * much); bit.thick = (0.35 + 0.65 * W.cloud) * much;
    } else {
      bit.size = bit.grown = 0.003 + 0.005 * r01() ** 2 + 0.006 * r01() ** 12; bit.y = bit.gy + 0.02; bit.thick = 1; bit.life = Math.min(2.2, landsAfter(bit, wind, AIR_PLUME));
    }
    return bit;
  }
  function stepPlume(s, dt, g, born) {
    const v = s.velocity, vh = Math.hypot(v.x, v.z); clock += dt;
    if (!g || s.airborne) { air = s.airborne ? { x: v.x, y: v.y, z: v.z } : null; owed = [0, 0]; left = 0; return; }
    if (air) { splash = smooth(1.2, 7.5, -(air.x * g.nx + air.y * g.ny + air.z * g.nz)); left = splash > 0.02 ? PLUME.splash : 0; air = null; }
    if (dt <= 0 || (vh < 0.3 && left <= 0)) { owed = [0, 0]; return; }
    const W = workPlume(s), modes = ['sheet', 'fan', 'splash', 'burst', 'wake'], all = modes.reduce((a, m) => a + W[m], 0); left -= dt;
    if (all < 0.004) return;
    owed[GRAIN] += (Math.min(1.1, all) + 1.5 * W.splash) * W.loose * PLUME.grains * dt; owed[PUFF] += (Math.min(1.1, all) + 1.2 * W.splash) * (0.3 + 0.7 * W.cloud) * PLUME.puffs * dt;
    for (const kind of [GRAIN, PUFF]) for (; owed[kind] >= 1; owed[kind]--) {
      let x = r01() * all, mode = 'wake'; for (const m of modes) { if (x < W[m]) { mode = m; break; } x -= W[m]; }
      const b = makePlume(s, kind, mode, W, g, r01() * dt); if (b.life > b.ago) born(b);
    }
  }

  function make(s, kind, mode, W, g, ago) {
    const v = s.velocity, vh = Math.hypot(v.x, v.z) || 1, tx = v.x / vh, tz = v.z / vh; // travel
    const nx = Math.sin(s.heading), nz = -Math.cos(s.heading), rx = Math.cos(s.heading), rz = Math.sin(s.heading); // the board's nose and right
    const outer = -Math.sign(s.edgeAngle || 1); // a carve throws it to the outside of the turn
    let along, ox, oz, out, up, aside = (r01() + r01() - 1) * 0.35;
    if (mode === 'sheet') { // off the edge, all along its back half
      along = 0.15 - 0.85 * r01(); ox = rx * outer; oz = rz * outer;
      out = 0.9 + 3.0 * r01() * r01(); up = 0.6 + 3.0 * r01() * r01();
    } else if (mode === 'fan') { // scraped off ahead of the board, the way it slides
      along = (r01() - 0.5) * 1.5; const dir = Math.sign(v.x * rx + v.z * rz) || 1; ox = rx * dir; oz = rz * dir;
      out = 1.0 + 3.2 * r01(); up = 0.7 + 4.0 * r01() * r01(); aside += along * 0.45;
    } else if (mode === 'burst') { // a fall: thrown on and up from all along the body
      along = (r01() - 0.5) * 1.8; ox = tx; oz = tz; out = 0.8 + 3 * r01(); up = 0.8 + 3.2 * r01() * r01(); aside += (r01() - 0.5) * 0.9;
    } else { // deep snow parting at the nose
      const k = r01() < 0.5 ? -1 : 1; along = 0.45 + 0.35 * r01(); ox = rx * k; oz = rz * k; out = 0.5 + 1.5 * r01(); up = 0.6 + 1.9 * r01();
    }
    const puff = kind === PUFF, side = mode === 'bow' || mode === 'burst' ? 0 : 0.13;
    const x = s.position.x + nx * along + ox * side - v.x * ago, z = s.position.z + nz * along + oz * side - v.z * ago; // (where the board was then)
    // the slope here, m up per m; what is thrown leaves along it, not through it
    const sx = -g.nx / Math.max(0.2, g.ny), sz = -g.nz / Math.max(0.2, g.ny), carry = puff ? 0.42 : 0.34 + 0.2 * r01();
    out *= W.power; up *= W.power * (puff ? 0.85 + 0.45 * W.cloud : 1);
    bit.kind = kind; bit.ago = ago; bit.seed = r01();
    bit.vx = v.x * carry + (ox - oz * aside) * out; bit.vz = v.z * carry + (oz + ox * aside) * out;
    bit.vy = up + sx * bit.vx + sz * bit.vz;
    bit.gy = g.y + sx * (x - s.position.x) + sz * (z - s.position.z); bit.sx = sx; bit.sz = sz;
    bit.x = x; bit.z = z;
    if (puff) {
      const force = 0.5 + 0.5 * smooth(4, 16, vh);
      bit.size = 0.16 + 0.16 * r01(); bit.grown = lerp(0.7, 1.9, W.cloud) * (0.65 + 0.7 * r01()) * force;
      bit.y = bit.gy + 0.35 * bit.size; bit.life = lerp(1.1, 3.3, W.cloud) * (0.6 + 0.8 * r01());
      bit.thick = lerp(0.5, 1, W.cloud) * (mode === 'bow' ? 0.6 : 1) * (0.6 + 0.4 * force);
    } else {
      // fine: most of them 3 to 7 mm; soft snow has a few small crumbs too
      const r = r01(); bit.size = bit.grown = 0.0035 + 0.004 * r01() + 0.0025 * W.loose * r ** 9;
      bit.y = bit.gy + 0.02; bit.thick = 1; bit.life = Math.min(1.6, landsAfter(bit, wind));
    }
    return bit;
  }

  function step(s, dt, g, born) {
    const vh = Math.hypot(s.velocity.x, s.velocity.z);
    if (!g || s.airborne || vh < 0.3 || dt <= 0) { owed = [0, 0]; return; }
    const W = work(s), all = W.sheet + W.fan + W.bow + W.burst;
    if (all < 0.004) return;
    owed[GRAIN] += Math.min(1.15, all - 0.6 * W.bow) * W.loose * GRAINS * dt; // (the nose parts the snow: mostly dust)
    // the cloud: many thin pieces rather than a few thick ones, which would read as cotton wool
    owed[PUFF] += Math.min(1.15, all) ** 1.25 * lerp(0.35, 1, W.cloud) * PUFFS * dt;
    for (const kind of [GRAIN, PUFF]) {
      for (; owed[kind] >= 1; owed[kind]--) {
        const x = r01() * all, mode = x < W.sheet ? 'sheet' : x < W.sheet + W.fan ? 'fan' : x < W.sheet + W.fan + W.bow ? 'bow' : 'burst';
        const b = make(s, kind, mode, W, g, r01() * dt);
        if (b.life > b.ago) born(b);
      }
    }
  }

  return { work: plume ? workPlume : work, step: plume ? stepPlume : step, reset() { owed = [0, 0]; rnd = seed; air = null; splash = left = clock = 0; } };
}
