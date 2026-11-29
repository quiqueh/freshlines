// People skiing and boarding down the pistes: who is where, how fast, how they turn, and keeping out of
// your way. Pure JS (imports only pure modules): runs in Node tests; people.js draws them. Resort-agnostic.
//
// createPistePeople({ pistes, heightAt, seed, density, options }) -> {
//   update(dt, { cam, you, seen })   cam: { x, y, z } (the camera: who is near, where to add people)
//                                    you: { x, z, vx, vz } or null (the rider they keep clear of)
//                                    seen(x, y, z) -> bool: could the camera see someone there?
//                                    (new people only appear where it can't, or far off)
//   people                           the people now on the mountain (read, don't change):
//     { id, kind: 'ski' | 'board', style: 'beginner' | 'average' | 'good', stance (+1 regular, -1 goofy),
//       x, y, z, heading (rad, 0 = north, clockwise), v (m/s), lean (rad, + = into a right turn),
//       pitch (rad, the slope under them along their heading, + = downhill), crouch 0..1, plough 0..1,
//       jacket, pants, helmet, gear (colour indices, lift-loop.js COLOURS), h, w (build), grow 0..1 (fading in) }
//   setEnabled(on), enabled
//   onSpawn                          optional callback(person, prefill) (tests)
// }
// pistes: pistes.json entries ({ osm_id, difficulty, points: [[x, y, z], ...] top -> bottom}).
//
// How they ride: each follows a piste's line, weaving either side of it in a rhythm of their own (wide
// slow arcs for good riders, short ones for beginners, who snowplough on skis), as fast as the slope and
// their level allow, slowing on the flats; at the end of a piste they carry on down one that starts or
// passes there, or stop. When you come at them they step aside (and slow if you're right in front).
// How many: a quiet day, a few per km of piste around the camera, more on the easy runs.
import { createRoute } from './route.js';
import { COLOURS } from './lift-loop.js';

export const STYLES = {               // vmax m/s; amp m (weave either side); wave m (one left + right turn)
  beginner: { vmax: [3.5, 5.5], amp: [2.5, 4.5], wave: [18, 26], crouch: [0.15, 0.3], lean: 0.25 },
  average: { vmax: [7, 11], amp: [4, 7], wave: [30, 44], crouch: [0.2, 0.4], lean: 0.45 },
  good: { vmax: [11.5, 15.5], amp: [5, 8], wave: [48, 70], crouch: [0.35, 0.6], lean: 0.6 },
};
// who rides which pistes (share of each level), and how many per km of piste
const WHO = {
  novice: { beginner: 0.6, average: 0.35, good: 0.05 },
  easy: { beginner: 0.35, average: 0.5, good: 0.15 },
  intermediate: { beginner: 0.05, average: 0.6, good: 0.35 },
  advanced: { beginner: 0, average: 0.4, good: 0.6 },
  expert: { beginner: 0, average: 0.15, good: 0.85 },
};
const DENSITY = { novice: 6, easy: 6, intermediate: 4, advanced: 2, expert: 1.2, freeride: 0.6 }; // per km of piste
const BOARD_SHARE = 0.38;
const G = 9.81;

function rng32(a) { // mulberry32
  return () => {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smoothstep = (a, b, v) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

export function createPistePeople({ pistes, heightAt, seed = 1, density = 1, options = {} }) {
  const O = {
    halfWidth: 11,     // m either side of a piste's line they ride in (dodging may take them 3 m further)
    ringMin: 120,      // m from the camera: new people appear between these...
    ringMax: 600,      // ...and are counted within this
    hideBeyond: 450,   // m: past this, appearing in view is fine (a few pixels, fading in)
    keep: 650,         // m: further than this and out of view, they're gone
    drop: 850,         // m: further than this, gone anyway
    max: 48,
    ...options,
  };
  const r = rng32(seed);
  const between = ([a, b]) => a + (b - a) * r();
  const pickShare = (shares) => { let u = r(); for (const [k, s] of Object.entries(shares)) { if ((u -= s) < 0) return k; } return 'average'; };

  // ---- the pistes worth riding (going downhill, long enough), where they lead, and where people may appear
  const lines = [];
  for (const p of pistes) {
    if (!p.points || p.points.length < 2) continue;
    const drop = p.points[0][1] - p.points[p.points.length - 1][1];
    const route = createRoute(p.points);
    if (route.length < 80 || drop < 10) continue;
    const difficulty = WHO[p.difficulty] ? p.difficulty : p.difficulty === 'freeride' ? 'expert' : 'intermediate';
    lines.push({ osm: p.osm_id, difficulty, perKm: DENSITY[p.difficulty] ?? 1.2, route, links: [] });
  }
  // the line's direction at d, averaged over +-w m: wide for riding along it, so the side they ride on
  // turns smoothly round the line's corners (OSM lines bend at points: a narrow tangent makes anyone off
  // the line jump at each one)
  const tangent = (route, d, out = {}, w = 2) => {
    const a = route.pointAt(d - w), b = route.pointAt(d + w), L = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    out.x = (b.x - a.x) / L; out.z = (b.z - a.z) / L;
    return out;
  };
  for (const a of lines) {
    const E = a.route.pointAt(a.route.length), Ta = tangent(a.route, a.route.length - 2);
    for (const b of lines) {
      if (b === a) continue;
      const pr = b.route.project(E.x, E.z);
      if (pr.offset > 30 || b.route.length - pr.d < 60) continue;
      const Tb = tangent(b.route, pr.d);
      // not back the way they came. (A side piste may meet a run at a sharp angle and still lead down it:
      // up to ~125°. At -0.2 one that came in at ~105° led nowhere, and people stood on the run there.)
      if (Ta.x * Tb.x + Ta.z * Tb.z < -0.6) continue;
      a.links.push({ line: b, d: pr.d });
    }
  }
  const spots = []; // every 25 m along every line
  for (const line of lines) {
    for (let d = 10; d < line.route.length - 20; d += 25) {
      const p = line.route.pointAt(d);
      spots.push({ line, d, x: p.x, z: p.z, w: (line.perKm * 25) / 1000 });
    }
  }

  // ---- people
  const people = [];
  let nextId = 1, enabled = true, spawnTimer = 0, lastCam = null;
  const api = { people, update, setEnabled, get enabled() { return enabled; }, onSpawn: null, lines };

  function allowed(line, style) { return (WHO[line.difficulty][style] || 0) > 0; }

  function make(line, d, like = null) {
    const style = like ? like.style : pickShare(WHO[line.difficulty]);
    const S = STYLES[style];
    const kind = like && r() < 0.7 ? like.kind : r() < BOARD_SHARE ? 'board' : 'ski';
    const p = {
      id: nextId++, line, d, kind, style, stance: r() < 0.7 ? 1 : -1,
      vmax: between(S.vmax), amp: between(S.amp), wave: between(S.wave), crouchBase: between(S.crouch), leanMax: S.lean,
      lane: (r() * 2 - 1) * 4, centre: 0, phase: r() * 2 * Math.PI, dodge: 0,
      plough: kind === 'ski' && style === 'beginner' ? 1 : 0,
      jacket: Math.floor(r() * COLOURS.jacket), pants: Math.floor(r() * COLOURS.pants),
      helmet: Math.floor(r() * COLOURS.helmet), gear: Math.floor(r() * COLOURS.gear),
      h: 0.92 + 0.16 * r(), w: 0.92 + 0.18 * r(),
      x: 0, y: 0, z: 0, heading: 0, v: 0, lean: 0, pitch: 0, crouch: 0, grow: 1,
      leader: like, gap: like ? 8 + 6 * r() : 0, end: false, age: 0, off: 0, bx: 0, bz: 0,
      dodgeV: 0, youSign: 0, youWant: 0, sepWant: 0, slow: 1, vx: 0, vz: 0,
    };
    p.centre = p.lane;
    p.v = targetSpeed(p) * (0.6 + 0.3 * r()); // they were already riding
    place(p, 0, true);
    return p;
  }

  function targetSpeed(p) {
    if (p.end) return 0;
    const R = p.line.route;
    const grade = (R.pointAt(p.d).y - R.pointAt(p.d + 15).y) / 15;
    const slow = 2.2; // pushing / skating along the flats
    let v = grade < 0.02 ? slow * clamp(1 + grade * 20, 0.4, 1) : slow + (p.vmax - slow) * smoothstep(0.02, 0.28, grade);
    // riding with a friend: keep the gap behind them
    if (p.leader && p.leader.line === p.line) v = clamp(p.leader.v + 0.4 * (p.leader.d - p.d - p.gap), 0, p.vmax * 1.1);
    return v;
  }

  const T = { x: 0, z: 0 }, CC = { x: 0, z: 0 };
  // the line with its corners rounded off (an average over +-8 m)
  function centreAt(R, d, out) {
    out.x = 0; out.z = 0;
    for (const k of [-8, -4, 0, 4, 8]) { const q = R.pointAt(d + k); out.x += q.x / 5; out.z += q.z / 5; }
    return out;
  }
  const ease = (dt, tau) => 1 - Math.exp(-dt / tau);
  const weaveAmp = (p) => {
    // a narrower arc at speed so the turn's sideways pull stays sensible (~0.7 g at most: ~35 deg of lean)
    const k = (2 * Math.PI) / Math.max(p.wave, p.v * 3.4);
    return p.end ? 0 : Math.min(p.amp, 7 / Math.max(1e-3, p.v * p.v * k * k)) * smoothstep(0.8, 3, p.v);
  };
  // where p is along its line: position, heading, lean, pitch (first: settle at once)
  // Everything that shows is continuous: the side they ride on moves no faster sideways than their speed
  // allows, the way they face, lean and the slope under them follow smoothly, and a change of piste is
  // blended out over a second.
  function place(p, dt, first = false) {
    const R = p.line.route, C = centreAt(R, p.d, CC);
    tangent(R, p.d, T, 12);
    // while stepping aside they stop weaving (else the weave would carry them back across your line)
    const amp = weaveAmp(p) * (1 - smoothstep(0, 4, Math.abs(p.dodge)));
    const lim = Math.max(O.halfWidth, Math.abs(p.centre) + amp) + (p.dodge ? 3 : 0);
    const want = clamp(p.centre + amp * Math.sin(p.phase) + p.dodge, -lim, lim);
    if (first) p.off = want;
    else {
      const side = (0.9 * p.v + 1.6) * dt;                                    // m sideways this step, at most
      p.off += clamp(want - p.off, -side, side);
    }
    const off = p.off;
    // right of travel: (-tz, tx); plus what's left of a change of piste
    const bl = Math.hypot(p.bx, p.bz);
    if (bl > 0) {
      const k = Math.max(0, bl - Math.min(bl * ease(dt, 0.8), (0.5 * p.v + 0.5) * dt)) / bl; // no faster than they ride
      p.bx *= k; p.bz *= k;
    }
    const x = C.x - T.z * off + p.bx, z = C.z + T.x * off + p.bz;
    // facing: the way they move (along the line when nearly still), turned to smoothly
    const mx = x - p.x, mz = z - p.z, moved = Math.hypot(mx, mz);
    const along = Math.atan2(T.x, -T.z);
    if (first) p.heading = along;
    else if (dt > 0) {
      // (not from the step that changes piste: that one's movement is half blend)
      // (the way they move counts more the faster they go: nearly still, they face along the line)
      const w = moved > 1e-4 ? smoothstep(0.5, 1.5, p.v) : 0;
      const goal = p.switched ? p.heading : wrap(along + w * wrap(Math.atan2(mx, -mz) - along));
      p.switched = false;
      const before = p.heading;
      p.heading = wrap(p.heading + clamp(wrap(goal - p.heading) * ease(dt, 0.2), -3 * dt, 3 * dt));
      const turn = wrap(p.heading - before) / dt;                             // rad/s, + = turning right
      const leanTo = clamp(Math.atan2(p.v * turn, G), -p.leanMax, p.leanMax);
      p.lean += clamp((leanTo - p.lean) * ease(dt, 0.25), -3 * dt, 3 * dt);      // edge to edge in ~0.4 s at most
    }
    if (dt > 0 && !first) { p.vx = mx / dt; p.vz = mz / dt; } else { p.vx = Math.sin(p.heading) * p.v; p.vz = -Math.cos(p.heading) * p.v; }
    p.x = x; p.z = z;
    p.y = heightAt(x, z);
    const fx = Math.sin(p.heading), fz = -Math.cos(p.heading);
    const pitch = Math.atan2(heightAt(x - fx, z - fz) - heightAt(x + fx, z + fz), 2);
    p.pitch = first ? pitch : p.pitch + (pitch - p.pitch) * ease(dt, 0.15);
    const goal = clamp(p.crouchBase + 0.3 * Math.abs(p.lean) / 0.6 + 0.15 * smoothstep(8, 15, p.v), 0, 1);
    p.crouch = first ? goal : p.crouch + (goal - p.crouch) * ease(dt, 0.3);
    p.offset = off;
  }

  function step(p, dt, you) {
    p.age += dt;
    p.grow = Math.min(1, p.grow + dt / 1.2);
    if (p.leader && !people.includes(p.leader)) p.leader = null;
    let vt = targetSpeed(p) * p.slow;
    // keep clear of you: where will you be closest? If that's too close, step aside, to whichever side
    // leaves you further away given how fast each of you is going (kept unless the other side becomes
    // clearly better: you changed line)
    let threat = false;
    if (you) {
      const rx = p.x - you.x, rz = p.z - you.z, dist = Math.hypot(rx, rz);
      if (dist < 45) {
        const fx = Math.sin(p.heading), fz = -Math.cos(p.heading);
        tangent(p.line.route, p.d, T, 12);
        const lat = 0.7 * p.v + 1.5;                                             // how fast they can step aside
        // closest you'd come if they rode on down the line stepping aside at s x lat (s = 0: as they move now)
        const missIf = (s) => {
          const vx = s ? T.x * p.v + s * lat * -T.z : p.vx, vz = s ? T.z * p.v + s * lat * T.x : p.vz;
          const wx = vx - you.vx, wz = vz - you.vz, w2 = wx * wx + wz * wz;
          const t = w2 > 1e-6 ? clamp(-(rx * wx + rz * wz) / w2, 0, 3.5) : 0;
          return Math.hypot(rx + wx * t, rz + wz * t);
        };
        const now = missIf(0);
        if (now < 7 || dist < 7) {
          threat = true;
          // (at the edge of where they ride they can't go further that way: as good as standing)
          const roomR = O.halfWidth + 3 - p.offset, roomL = O.halfWidth + 3 + p.offset;  // m to the edge each way
          const right = roomR > 0.5 ? missIf(1) : now, left = roomL > 0.5 ? missIf(-1) : now;
          if (!p.youSign) p.youSign = right - (roomR < 4 ? 4 : 0) >= left - (roomL < 4 ? 4 : 0) ? 1 : -1;
          else if ((p.youSign > 0 ? left : right) > (p.youSign > 0 ? right : left) + 2) p.youSign = -p.youSign;
          // keep going that way until you'd pass 7.5 m off (then hold)
          p.youWant = now < 7.5 ? p.dodge + p.youSign * 6 : p.dodge;
          if (rx * fx + rz * fz < 0 && dist < 20) vt *= 0.5;                   // you're right in front of them
        }
      }
    }
    if (!threat) { p.youSign = 0; p.youWant = 0; }
    // the sidestep: a spring towards where they want to be (you, and anyone too close), its sideways
    // speed limited by how fast they go; back to their line more gently once clear
    const sep = p.youSign && Math.sign(p.sepWant) === -p.youSign ? 0 : p.sepWant; // you first: no pushing back into your way
    const want = clamp((p.youSign ? p.youWant : 0) + sep, -16, 16), w = want || p.dodge ? (p.youSign ? 3.5 : want ? 3 : 1.3) : 0;
    if (w) {
      p.dodgeV += (w * w * (want - p.dodge) - 2 * w * p.dodgeV) * dt;
      const vmax = 0.7 * p.v + 1.5;                                            // even standing, they can step aside
      p.dodgeV = clamp(p.dodgeV, -vmax, vmax);
      p.dodge += p.dodgeV * dt;
      if (!want && Math.abs(p.dodge) < 0.01 && Math.abs(p.dodgeV) < 0.01) { p.dodge = 0; p.dodgeV = 0; }
    }
    p.v += (vt - p.v) * (1 - Math.exp(-dt / (vt > p.v ? 3 : 1.2)));
    if (p.v < 0.02 && p.end) p.v = 0;
    // back into their own lane after a dodge or a change of piste (1.5 m/s)
    p.centre += clamp(p.lane - p.centre, -1.5 * dt, 1.5 * dt);
    const wave = Math.max(p.wave, p.v * 3.4);
    const ds = p.v * dt * 0.93;                                                // weaving costs a little
    p.phase += ((2 * Math.PI) / wave) * ds;
    p.d += ds;
    const R = p.line.route;
    if (p.d >= R.length - 3 && !p.end) {
      const opts = p.line.links.filter((l) => allowed(l.line, p.style));
      const choices = opts.length ? opts : p.line.links;
      const follow = p.leader && choices.find((l) => l.line === p.leader.line);
      const next = follow || (choices.length ? choices[Math.floor(r() * choices.length)] : null);
      if (next) {
        // onto the next piste from where they are: measure the offset from its line; whatever the new
        // place still misses by (the old line ran past the new one's start, say) is blended out
        const ox = p.x - p.bx, oz = p.z - p.bz;
        const pr = next.line.route.project(ox, oz);
        tangent(next.line.route, pr.d, T, 12);
        const C = centreAt(next.line.route, pr.d, CC);
        const s = (ox - C.x) * -T.z + (oz - C.z) * T.x;
        p.line = next.line; p.d = pr.d;
        p.off = s;
        p.centre = s - weaveAmp(p) * Math.sin(p.phase) - p.dodge;
        p.bx += ox - (C.x - T.z * s); p.bz += oz - (C.z + T.x * s);
        p.switched = true;
      } else {
        p.end = true;
        p.d = R.length - 3;
      }
    }
    if (p.end) p.d = Math.min(p.d, R.length - 3);
    place(p, dt);
  }

  // how many should be about: piste length round the camera x density
  function target(cam) {
    let w = 0;
    for (const s of spots) if (Math.hypot(s.x - cam.x, s.z - cam.z) < O.ringMax) w += s.w;
    return Math.min(O.max, w * density);
  }

  function trySpawn(cam, seen, prefill) {
    const near = [];
    let total = 0;
    const lo = prefill ? 40 : O.ringMin;
    for (const s of spots) {
      const d = Math.hypot(s.x - cam.x, s.z - cam.z);
      if (d >= lo && d < O.ringMax) { near.push(s); total += s.w; }
    }
    if (!near.length) return false;
    const crowded = (x, z) => people.some((o) => Math.hypot(o.x - x, o.z - z) < 6);
    // free (nobody within 6 m) and out of sight, or far off
    const hidden = (x, y, z) => !crowded(x, z) && (prefill || Math.hypot(x - cam.x, y - cam.y, z - cam.z) > O.hideBeyond || !seen(x, y, z));
    for (let tries = 0; tries < 8; tries++) {
      let u = r() * total, s = near[0];
      for (const c of near) { if ((u -= c.w) < 0) { s = c; break; } }
      const d = clamp(s.d + (r() * 2 - 1) * 12, 0, s.line.route.length - 20);
      const p = make(s.line, d);
      if (!hidden(p.x, p.y, p.z)) { nextId--; continue; }
      p.grow = prefill || Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z) <= O.hideBeyond ? 1 : 0;
      people.push(p);
      api.onSpawn?.(p, prefill);
      // now and then friends riding together, a little behind
      const friends = r() < 0.25 ? (r() < 0.3 ? 2 : 1) : 0;
      let lead = p;
      for (let f = 0; f < friends; f++) {
        const q = make(p.line, Math.max(0, lead.d - 8 - 6 * r()), lead);
        if (!hidden(q.x, q.y, q.z)) { nextId--; break; }
        q.grow = p.grow;
        people.push(q);
        api.onSpawn?.(q, prefill);
        lead = q;
      }
      return true;
    }
    return false;
  }

  function update(dt, { cam, you = null, seen = () => false } = {}) {
    if (!enabled) { people.length = 0; lastCam = null; return; }
    // a jump (back to the top, another run): start over round the new place (the rider's place if given)
    const at = you || cam;
    const jumped = !lastCam || Math.hypot(at.x - lastCam.x, at.z - lastCam.z) > 150;
    lastCam = { x: at.x, z: at.z };
    if (jumped) {
      people.length = 0;
      const n = target(cam);
      for (let i = 0; people.length < n && i < 4 * n + 8; i++) trySpawn(cam, seen, true);
      return;
    }
    // keep clear of each other: within 7 m, each wants to be further to its own side of the other (more
    // the closer they are), and the one behind eases off
    for (const p of people) { p.sepWant = 0; p.slow = 1; }
    for (let i = 0; i < people.length; i++) {
      for (let j = i + 1; j < people.length; j++) {
        const a = people[i], b = people[j], dx = b.x - a.x, dz = b.z - a.z, d2 = dx * dx + dz * dz;
        if (d2 > 49) continue;
        const close = Math.sqrt(d2);
        for (const [p, o, sx, sz] of [[a, b, -dx, -dz], [b, a, dx, dz]]) {
          tangent(p.line.route, p.d, T, 12);
          const side = sx * -T.z + sz * T.x;                                    // + = p is to o's right
          const sign = Math.abs(side) > 0.05 ? Math.sign(side) : p.id < o.id ? 1 : -1;
          p.sepWant += sign * (7 - close) * 2;
          if (sx * Math.sin(p.heading) - sz * Math.cos(p.heading) < 0) p.slow = Math.min(p.slow, 0.3 + 0.7 * close / 7); // o is ahead
        }
      }
    }
    for (const p of people) step(p, dt, you);
    // gone: far away and out of sight, or stopped at the end of a piste out of sight. Never in view: someone
    // who has stopped at the foot of a piste stays there while you can see them (they were taken away as they
    // stopped, if they had been about for two minutes)
    for (let i = people.length - 1; i >= 0; i--) {
      const p = people[i], d = Math.hypot(p.x - cam.x, p.y - cam.y, p.z - cam.z);
      const visible = d <= O.hideBeyond && seen(p.x, p.y, p.z);
      if (d > O.drop || (d > O.keep && !visible) || (p.end && p.v < 0.1 && !visible)) people.splice(i, 1);
    }
    spawnTimer -= dt;
    if (spawnTimer <= 0) {
      spawnTimer = 0.25;
      let count = 0; // those riding (the ones standing at the foot of a piste don't keep others from coming)
      for (const p of people) if (!(p.end && p.v < 0.1) && Math.hypot(p.x - cam.x, p.z - cam.z) < O.ringMax) count++;
      if (count < target(cam) - 0.5 && people.length < O.max) trySpawn(cam, seen, false);
    }
  }

  function setEnabled(on) {
    enabled = !!on;
    if (!enabled) { people.length = 0; lastCam = null; }
  }

  return api;
}
