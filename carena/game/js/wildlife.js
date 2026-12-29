// Who comes, when, where, and what they do: the birds of a run. Pure JS: runs in Node tests. Resort-agnostic: the places come
// with the package (course.json `wildlife`), drawing is wildlife-draw.js, how one bird flies bird-flight.js,
// what the animals on the snow do on-the-snow.js.
//
// drawRun(rnd, only) -> [kind]            who you'll meet on this run (HOW_OFTEN); only: that one, every run
// createWildlife({ places, route, ground, rock, tree, joints, seed, only, built }) -> { begin(), update(dt, rider, eye), groups, run, acts }
//   places  { kind: [{ d, w, up }] }: m down the line, m beside it (+ right going down), m over the snow
//   ground  (x, z) -> the snow's height; rock(x, y, z) -> truthy inside one; tree(x, z) -> the height of the top of a tree there, or -Infinity
//   joints  { kind: joints } (wildlife-draw.js loadAnimals)
//   begin   a new run: everybody new, and in their places
//   update  rider { position, velocity }; eye { x, y, z, look: { x, y, z }, across } the camera: where, which way it looks, and how far to each side it sees (m per m ahead)
//   groups  { kind: [bird or animal] } to draw; run: the kinds drawn; acts: [{ kind, d, birds }], those that are there and where on the line
// They never touch the rider: nobody comes nearer than ROOM.rider m to them or ROOM.eye to the camera.
import { createBird, BIRDS } from './bird-flight.js';
import { createSnowActs } from './on-the-snow.js';

// How often, over many runs (tasks/plan-animals.md). Birds every run, once or twice; an animal on the snow in 5 of 12 runs, one
// kind, and then birds only once. A rare bird comes as a second one, never alone.
export const HOW_OFTEN = {
  snow: { isards: 1 / 6, hare: 1 / 6, fox: 1 / 12 },
  rare: { ptarmigan: 1 / 8, trencalos: 1 / 12 },
  both: 0.2,          // choughs and a vulture in one run
  choughs: 0.65,      // of the runs with one of the two: the choughs (the rest the vulture)
};
export const ROOM = { rider: 3.2, eye: 2.4, snow: 1.4 };
const DEEP = 3.2; // m the ptarmigan wait under the snow: out of your way even when you ride over them
const SPAN = { chough: BIRDS.chough.span, vulture: BIRDS.vulture.span, isard: 1.25, hare: 0.7, fox: 1.25, ptarmigan: BIRDS.ptarmigan.span, trencalos: BIRDS.trencalos.span }; // m, how big each is to the eye
const APART = 330;    // m down the line between two sightings, at least
const ENOUGH = 13, LESS = 9; // s of a run with birds before you: from then on whoever is with you soon leaves (most of a run is only the mountain); LESS: with an animal on the snow still to come

const clamp = (x, a, b) => Math.max(a, Math.min(b, x)), mix = (a, b, k) => a + (b - a) * k;
const ease = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export function dice(seed) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const pick = (table, u) => { for (const [k, p] of Object.entries(table)) if ((u -= p) < 0) return k; return null; };

export function drawRun(rnd, only = null) {
  if (only) return [only];
  const F = HOW_OFTEN, common = rnd() < F.choughs ? 'choughs' : 'vulture', other = common === 'choughs' ? 'vulture' : 'choughs';
  const animal = pick(F.snow, rnd());
  if (animal) return [common, animal];
  const free = 1 - Object.values(F.snow).reduce((a, b) => a + b), u = rnd() * free, rare = pick(F.rare, u);
  if (rare) return [common, rare];
  return u < Object.values(F.rare).reduce((a, b) => a + b) + F.both ? [common, other] : [common];
}

export function createWildlife({ places, route, ground, rock = () => null, tree = () => -Infinity, joints, seed = 1, only = null, built = ['choughs', 'vulture', 'isards', 'hare', 'fox', 'ptarmigan', 'trencalos'] }) {
  const rnd = dice(seed), asked = only && String(only).split(',').filter((k) => built.includes(k)); let turn = 0; // (asked for: one of them every run, in turn)
  const groups = { chough: [], vulture: [], isard: [], hare: [], fox: [], ptarmigan: [], trencalos: [] };
  let acts = [], run = [], time = 0, sights = 0, enough = ENOUGH, went = { x: 0, z: 1, v: 0 }, last = {};
  const spot = (d, w) => { const m = route.pointAt(d), a = route.pointAt(d - 4), b = route.pointAt(d + 4), l = Math.hypot(b.x - a.x, b.z - a.z) || 1, dx = (b.x - a.x) / l, dz = (b.z - a.z) / l; return { x: m.x - w * dz, z: m.z + w * dx, dx, dz }; };
  // the top of whatever stands there: snow, rocks, trees
  function roof(x, z) {
    let y = ground(x, z);
    for (let i = 0; i < 9 && rock(x, y + 0.6, z); i++) y += 2;
    return Math.max(y, tree(x, z));
  }
  const want = { x: 0, y: 0, z: 0 }, o = { tuck: 0, look: null };

  // ---- a flock of choughs, playing over an edge; when you come some fly along with you ----
  function choughs(place) {
    const at = spot(place.d, place.w), n = 8 + Math.floor(rnd() * 7), home = { x: at.x, z: at.z, y: ground(at.x, at.z) + place.up }, along = 5 + Math.floor(rnd() * 3);
    const flock = Array.from({ length: n }, (_, i) => {
      const b = createBird('chough', joints.chough, rnd), a = rnd() * 6.283, r = 3.5 + 4.5 * rnd(), way = rnd() < 0.72 ? 1 : -1;
      Object.assign(b, { a, r, way, pace: 0.85 + 0.5 * rnd(), high: (rnd() - 0.4) * 4.5, wave: rnd() * 6.283, dive: 1 + rnd() * 6, diving: 0, state: 'home', since: 0, side: i % 2 ? 1 : -1, out: 0, ahead: 0, up: 0, stays: 0, waits: 0 });
      const x = home.x + r * Math.cos(a), z = home.z + r * Math.sin(a);
      b.put(x, Math.max(home.y + b.high, roof(x, z) + 1), z, -way * 7 * Math.sin(a), 0, way * 7 * Math.cos(a));
      return b;
    });
    flock.slice(0, along).forEach((b, i) => { b.comes = true; b.out = 1.5 + 0.85 * (i >> 1) + 0.6 * rnd(); b.ahead = 4.5 + 5.5 * rnd(); b.up = 0.1 + 0.3 * rnd(); b.stays = 4.4 + 2.6 * rnd(); b.waits = 0.12 * i + 0.25 * rnd(); });
    groups.chough.push(...flock);
    let called = -1;
    return { kind: 'choughs', d: place.d, birds: flock, step(dt, R) {
      const p = R.position, far = Math.hypot(p.x - home.x, p.z - home.z), to = route.project(home.x, home.z);
      // while you're far off they drift over to the side of your line they belong to
      if (called < 0 && far > 55 && far < 260 && R.d < to.d) {
        const line = spot(to.d, 0), off = clamp((p.x - line.x) * -at.dz + (p.z - line.z) * at.dx, -170, 170) + place.w, there = spot(place.d, off), k = Math.hypot(there.x - home.x, there.z - home.z);
        if (k > 0.5) { const m = Math.min(k, 3.2 * dt) / k; home.x += (there.x - home.x) * m; home.z += (there.z - home.z) * m; }
      }
      home.y += (Math.max(roof(home.x, home.z), ground(home.x, home.z)) + place.up - home.y) * Math.min(1, dt / 1.2);
      const closing = -((p.x - home.x) * R.velocity.x + (p.z - home.z) * R.velocity.z) / Math.max(far, 1);
      if (called < 0 && far < clamp(1.75 * R.fast, 16, 52) && (closing > 2 || far < 14)) called = time;
      for (const b of flock) {
        b.since += dt;
        if (b.state === 'home' && b.comes && called >= 0 && time - called > b.waits && R.fast > 6) { b.state = 'along'; b.since = 0; b.diving = 0; }
        if (b.state === 'along' && (b.since > (sights > enough ? Math.min(b.stays, 3) : b.stays) || (R.fast < 5 && b.since > 1))) { b.state = 'away'; b.since = 0; b.side = Math.sign((b.p.x - p.x) * -went.z + (b.p.z - p.z) * went.x) || b.side; b.from = { x: went.x, z: went.z }; }
        o.tuck = 0; o.look = null;
        if (b.state === 'home') {
          b.a += b.way * b.pace * dt;
          const sway = 3 * Math.sin(time * 0.31), tx = home.x + sway + b.r * 1.35 * Math.cos(b.a), tz = home.z + 2 * Math.sin(time * 0.23) + b.r * Math.sin(b.a), ty = home.y + b.high + 1.5 * Math.sin(time * 0.9 + b.wave);
          want.x = -b.way * b.pace * b.r * 1.35 * Math.sin(b.a) + (tx - b.p.x) * 1.5; want.z = b.way * b.pace * b.r * Math.cos(b.a) + (tz - b.p.z) * 1.5; want.y = (ty - b.p.y) * 1.4;
          // now and then one folds its wings and drops, some with a turn round themselves, and swings up again
          b.dive -= dt;
          if (b.dive < 0 && b.diving <= 0 && b.p.y - roof(b.p.x, b.p.z) > 5.5) { b.diving = 0.55 + 0.4 * rnd(); b.dive = 3 + 5 * rnd(); if (rnd() < 0.45) b.spin(); }
          if (b.diving > 0) { b.diving -= dt; want.y = -11; want.x *= 1.3; want.z *= 1.3; o.tuck = 0.95; }
          if (far < 40) o.look = p;
        } else if (b.state === 'along') {
          const w = b.wave, s = b.side * (b.out + 0.6 * Math.sin(time * 2.1 + w)), f = b.ahead + 1.4 * Math.sin(time * 1.3 + 2 * w), k = ease(0, 1.2, b.since);
          const tx = p.x + view.x * f - view.z * s, tz = p.z + view.z * f + view.x * s, ty = Math.max(ground(tx, tz) + 1.6, inSight(tx, tz, b.up, R)) + 0.6 * Math.sin(time * 1.7 + 3 * w);
          want.x = went.x * went.v + (tx - b.p.x) * 1.7 * k; want.z = went.z * went.v + (tz - b.p.z) * 1.7 * k; want.y = went.y * went.v + (ty - b.p.y) * 2.1;
          if (b.since > 1.6 && !b.rolled && rnd() < dt * 0.45) { b.rolled = true; b.spin(); }
        } else {
          // a hard turn out and up, then away over the valley
          const k = ease(0.7, 2.6, b.since), s = b.side;
          want.x = mix(b.from.x * went.v * 0.8 - b.from.z * s * 13, b.from.x * 9 - b.from.z * s * 9, k); want.z = mix(b.from.z * went.v * 0.8 + b.from.x * s * 13, b.from.z * 9 + b.from.x * s * 9, k);
          want.y = mix(6.5, 1.0 + 0.8 * Math.sin(b.wave + time), k);
        }
        for (const q of flock) { if (q === b) continue; const dx = b.p.x - q.p.x, dy = b.p.y - q.p.y, dz = b.p.z - q.p.z, l = dx * dx + dy * dy + dz * dz; if (l < 2.2 && l > 1e-6) { const m = 3.2 * (2.2 - l) / Math.sqrt(l); want.x += dx * m; want.y += dy * m; want.z += dz * m; } }
        fly(b, dt, R);
      }
    } };
  }

  // ---- a griffon vulture, or two, turning in the rising air over the slope below you ----
  function vulture(place) {
    const at = spot(place.d, place.w), home = { x: at.x, z: at.z, y: ground(at.x, at.z) + place.up }, birds = Array.from({ length: rnd() < 0.35 ? 2 : 1 }, (_, i) => {
      const b = createBird('vulture', joints.vulture, rnd), a = rnd() * 6.283, r = 21 + 6 * rnd(), way = i ? birds0.way : rnd() < 0.5 ? 1 : -1;
      Object.assign(b, { a: i ? birds0.a + 2.6 : a, r: r + 3 * i, way, high: i * 7, wave: rnd() * 6.283, state: 'home', since: 0, speed: 11.8 + rnd() });
      if (!i) birds0 = b;
      b.put(home.x + b.r * Math.cos(b.a), home.y + b.high, home.z + b.r * Math.sin(b.a), -way * b.speed * Math.sin(b.a), 0, way * b.speed * Math.cos(b.a));
      return b;
    });
    groups.vulture.push(...birds);
    return { kind: 'vulture', d: place.d, birds, step(dt, R) {
      const p = R.position, far = Math.hypot(p.x - home.x, p.z - home.z), to = route.project(home.x, home.z);
      if (far > 110 && far < 420 && R.d < to.d) {
        const line = spot(to.d, 0), out = clamp((p.x - line.x) * -at.dz + (p.z - line.z) * at.dx, -170, 170), off = Math.sign(out) * Math.max(0, Math.abs(out) - 50) + place.w, there = spot(place.d, off), k = Math.hypot(there.x - home.x, there.z - home.z);
        if (k > 1) { const m = Math.min(k, 2.2 * dt) / k; home.x += (there.x - home.x) * m; home.z += (there.z - home.z) * m; }
      }
      const reach = clamp(5 * went.v, 104, 160); // m: the faster you come, the sooner they must set off
      const soon = R.fast > 5 && R.d < to.d ? (far - reach + 4) / Math.max(went.v, 6) : Infinity; // s until you're near enough for them to set off
      for (const b of birds) {
        b.since += dt; o.tuck = 0; o.look = null;
        const near = Math.hypot(p.x - b.p.x, p.y - b.p.y, p.z - b.p.z), l = Math.hypot(b.v.x, b.v.z) || 1, on = (b.v.x * went.x + b.v.z * went.z) / l;
        // with you coming up behind, it leaves its circle and glides on ahead of you for a while
        if (b.state === 'home' && R.fast > 8 && near < reach && near > 36 + 24 * (1 - on) && (b.p.x - p.x) * main.x + (b.p.z - p.z) * main.z > 24) { b.state = 'ahead'; b.since = 0; b.high = b.p.y - p.y; b.side = Math.sign((b.p.x - p.x) * -went.z + (b.p.z - p.z) * went.x) || 1; b.stays = 3.4 + 1.1 * rnd(); b.with = 0; /* s you have it before you */ }
        if ((b.state === 'home' && (near < 26 || (R.d > to.d + 25 && far > 30))) || (b.state === 'ahead' && ((b.with += near < 62 && ahead(b.p, R) ? dt : 0) > (sights > enough ? 2.2 : b.stays) || b.since > 21 || R.fast < 6 || near < 13))) { b.state = 'away'; b.since = 0; const s = b.side || (rnd() < 0.5 ? 1 : -1); b.go = { x: went.x * 0.45 - went.z * s, z: went.z * 0.45 + went.x * s }; }
        if (b.state === 'home') { // round the middle, wherever that drifts
          const dx = b.p.x - home.x, dz = b.p.z - home.z, l = Math.hypot(dx, dz) || 1, r = b.r + 2.5 * Math.sin(time * 0.17 + b.wave), pull = clamp((r - l) * 0.35, -5, 5), turn = b.speed * b.speed / l / 1.1;
          // (a little faster or slower, so that it is just coming round when you get there)
          let v = b.speed;
          if (soon > 0.5 && soon < 26) { const to_ = Math.atan2(-went.x * b.way, went.z * b.way), now = Math.atan2(dz, dx), left = b.way * (to_ - now) - soon * b.speed / l, off = Math.atan2(Math.sin(left), Math.cos(left)); v *= 1 + clamp(off * l / (soon * b.speed), -0.22, 0.22); }
          want.x = -b.way * v * dz / l + dx / l * (pull - turn); want.z = b.way * v * dx / l + dz / l * (pull - turn);
          want.y = clamp((home.y + b.high + 1.8 * Math.sin(time * 0.21 + b.wave) - b.p.y) * 0.5, -2.2, 2.2);
        } else if (b.state === 'ahead') { // in long easy bends, coming up from below you to over your head. It never hangs still: slower than you while you catch up, then with you
          const k = ease(0, 1.6, b.since), dx = b.p.x - p.x, dz = b.p.z - p.z, off = mix(0.3, 1, ease(38, 80, Math.hypot(dx, dz)));
          let wx = mix(view.x, main.x, off), wz = mix(view.z, main.z, off); const wl = Math.hypot(wx, wz) || 1; wx /= wl; wz /= wl; // far off: where you're going all in all; near: where you look
          const front = dx * wx + dz * wz, beside = dz * wx - dx * wz;
          const f = 21 + 8 * (b === birds[0] ? 0 : 1), s = b.side * (0.5 + 4.5 * Math.cos(b.since * 1.15)), close = 1 - ease(30, 75, front);
          const on = clamp(went.v * (went.x * wx + went.z * wz) + (f - front) * 0.4, 10, Math.max(26, went.v + 5)), e = s - beside, over = clamp(went.v * (went.z * wx - went.x * wz) + Math.sign(e) * Math.min(0.55 * Math.abs(e), Math.sqrt(5 * Math.abs(e)), 11) + view.turn * front * (1 - off), -16, 16);
          want.x = mix(b.v.x, wx * on - wz * over, k); want.z = mix(b.v.z, wz * on + wx * over, k);
          want.y = went.y * went.v * 0.8 * close + clamp((inSight(b.p.x, b.p.z, 0.2 + 0.1 * Math.sin(b.since * 0.8), R) - b.p.y) * 0.8, -6, 6);
        } else { const k = ease(0, 1.5, b.since); want.x = b.go.x * 15; want.z = b.go.z * 15; want.y = mix(2, -0.8, k); }
        if (near < 95 && b.state !== 'away') o.look = p;
        fly(b, dt, R);
      }
    } };
  }
  let birds0 = null;

  // ---- ptarmigan: 3 or 4 lie under the snow, nothing to be seen; as you come they burst out of it before you and whirr off low down the slope ----
  function ptarmigan(place) {
    const at = spot(place.d, place.w), n = rnd() < 0.5 ? 3 : 4; let out = -1;
    const flock = Array.from({ length: n }, (_, i) => {
      const b = createBird('ptarmigan', joints.ptarmigan, rnd), lane = (i - (n - 1) / 2) * 2.1, x = at.x - lane * at.dz, z = at.z + lane * at.dx;
      Object.assign(b, { state: 'home', since: 0, lane: lane + Math.sign(lane || 1) * 0.6 + 0.5 * rnd(), on: 2 * rnd(), waits: 0.3 * rnd(), ahead: 3.6 + 2 * rnd(), up: -0.03 + 0.11 * rnd(), stays: 2.4 + 1.2 * rnd(), wave: rnd() * 6.283, falls: [] });
      b.put(x, ground(x, z) - DEEP, z, 0.01 * at.dx, 0, 0.01 * at.dz); return b;
    });
    groups.ptarmigan.push(...flock);
    // they lie wherever you come: a little ahead, in open snow that you can see
    function lie(R) {
      const p = R.position, m = 5.5 + 0.45 * went.v; if (p.y - ground(p.x, p.z) > 0.7 || view.x * went.x + view.z * went.z < 0.9 || Math.abs(view.turn) > 0.5) return false; // (not while you jump or turn hard)
      let x = main.x + view.x, z = main.z + view.z; { const l = Math.hypot(x, z) || 1; x /= l; z /= l; }
      const spots = flock.map((b) => { const s = b.lane * 0.8, a = m + b.on, q = { x: p.x + x * a - z * s, z: p.z + z * a + x * s }; q.y = ground(q.x, q.z); return q; });
      for (const q of spots) { if (roof(q.x, q.z) > q.y + 0.05 || rock(q.x, q.y + 0.2, q.z)) return false; const e = R.eye ?? { x: p.x, y: p.y + 2, z: p.z }; for (let k = 0.2; k < 0.95; k += 0.15) if (ground(e.x + (q.x - e.x) * k, e.z + (q.z - e.z) * k) > e.y + (q.y + 0.3 - e.y) * k) return false; }
      for (const a of [m + 12, m + 30, m + 48]) { const e = { x: p.x + x * (a - 16), z: p.z + z * (a - 16) }, y0 = ground(e.x, e.z) + 3, y1 = ground(p.x + x * a, p.z + z * a) + 1.2; for (const k of [0.3, 0.55, 0.8]) if (ground(e.x + x * 16 * k, e.z + z * 16 * k) > y0 + (y1 - y0) * k) return false; } // (nor just before an edge they'd be gone behind)
      flock.forEach((b, i) => { b.from = { x, z }; b.put(spots[i].x, spots[i].y - DEEP, spots[i].z, 0.01 * x, 0, 0.01 * z); }); return true;
    }
    return { kind: 'ptarmigan', d: place.d, birds: flock, step(dt, R) {
      const p = R.position; if (out < 0 && R.d > place.d && R.d < place.d + 320 && R.fast > 9 && lie(R)) out = time;
      for (const b of flock) {
        b.since += dt; o.tuck = 0; o.look = null;
        if (b.state === 'home') {
          if (out < 0 || time - out < b.waits) continue;
          b.state = 'along'; b.since = 0; const v = 0.86 * went.v, y = ground(b.p.x, b.p.z); b.put(b.p.x, y + 0.1, b.p.z, b.from.x * v, 6.5, b.from.z * v);
          for (const h of [1, 0.8, 0.6]) b.falls.push({ x: b.p.x + 0.2 * (rnd() - 0.5), y, z: b.p.z + 0.2 * (rnd() - 0.5), hard: h, vx: b.v.x * 0.5, vz: b.v.z * 0.5, big: 2.2 });
        }
        if (b.state === 'along' && (b.since > b.stays || (R.fast < 5 && b.since > 1))) { b.state = 'away'; b.since = 0; b.side = Math.sign(b.lane); b.from = { x: went.x, z: went.z }; }
        if (b.state === 'along') {
          const s = b.lane + 0.5 * Math.sin(time * 2.3 + b.wave), f = b.ahead + Math.sin(time * 1.6 + 2 * b.wave), k = ease(0, 0.7, b.since), tx = p.x + view.x * f - view.z * s, tz = p.z + view.z * f + view.x * s, ty = Math.max(ground(tx, tz) + 1.5, inSight(tx, tz, b.up, R));
          want.x = went.x * went.v + (tx - b.p.x) * 1.8 * k; want.z = went.z * went.v + (tz - b.p.z) * 1.8 * k; want.y = went.y * went.v + (ty - b.p.y) * 2.4;
        } else { // off to the side, low over the snow, gliding
          const k = ease(0.3, 2, b.since), v = mix(Math.max(went.v, 14), 15, k), s = b.side * mix(0.5, 1.1, k), l = Math.hypot(1, s);
          want.x = (b.from.x - b.from.z * s) / l * v; want.z = (b.from.z + b.from.x * s) / l * v; want.y = clamp((ground(b.p.x + b.v.x * 0.5, b.p.z + b.v.z * 0.5) + 2.4 - b.p.y) * 1.5, -9, 6);
        }
        for (const q of flock) { if (q === b || q.state === 'home') continue; const dx = b.p.x - q.p.x, dy = b.p.y - q.p.y, dz = b.p.z - q.p.z, l = dx * dx + dy * dy + dz * dz; if (l < 1.8 && l > 1e-6) { const m = 3 * (1.8 - l) / Math.sqrt(l); want.x += dx * m; want.y += dy * m; want.z += dz * m; } }
        fly(b, dt, R);
      }
    } };
  }

  // ---- the bearded vulture: alone and seldom. From behind you it glides over your head, low on ahead of you, and away over the valley ----
  function trencalos(place) {
    const at = spot(place.d, 0), side = rnd() < 0.5 ? 1 : -1, home = { x: at.x - side * 240 * at.dz - 60 * at.dx, z: at.z + side * 240 * at.dx - 60 * at.dz }, b = createBird('trencalos', joints.trencalos, rnd);
    home.y = ground(home.x, home.z) + 60; Object.assign(b, { state: 'home', since: 0, a: rnd() * 6.283, side, with: 0, stays: 3 + rnd() }); b.put(home.x + 25, home.y, home.z, 0, 0, 12); groups.trencalos.push(b);
    return { kind: 'trencalos', d: place.d, birds: [b], step(dt, R) {
      const p = R.position; b.since += dt; o.tuck = 0; o.look = null;
      const own = b.state === 'ahead' ? 0.25 : 1; let mx = own * main.x + view.x, mz = own * main.z + view.z; { const l = Math.hypot(mx, mz) || 1; mx /= l; mz /= l; } // (before you it keeps to where you look)
      if (b.state === 'home' && R.d > place.d && R.d < place.d + 320 && R.fast > 10 && R.eye && !ahead(b.p, R)) { // while you can't see it: round behind you
        const x = p.x - mx * 34 - mz * 9 * side, z = p.z - mz * 34 + mx * 9 * side, y = Math.max(roof(x, z) + 7, p.y + 11), v = went.v + 7;
        if (!ahead({ x, y, z }, R)) { b.put(x, y, z, mx * v, went.y * went.v, mz * v); b.state = 'comes'; b.since = 0; }
      }
      const dx = b.p.x - p.x, dz = b.p.z - p.z, front = dx * mx + dz * mz, beside = dz * mx - dx * mz;
      if (b.state === 'home') { const a = Math.atan2(b.p.z - home.z, b.p.x - home.x), r = Math.hypot(b.p.x - home.x, b.p.z - home.z) || 1, e = clamp((25 - r) * 0.3, -4, 4); want.x = -12 * Math.sin(a) + e * Math.cos(a) - 5 * Math.cos(a); want.z = 12 * Math.cos(a) + e * Math.sin(a) - 5 * Math.sin(a); want.y = clamp((home.y - b.p.y) * 0.5, -2, 2); fly(b, dt, R); return; }
      if (b.state === 'comes' && (front > 9 || b.since > 9)) { b.state = 'ahead'; b.since = 0; }
      if (b.state === 'ahead' && ((b.with += ahead(b.p, R) ? dt : 0) > b.stays || b.since > 9 || R.fast < 6)) { b.state = 'away'; b.since = 0; const s = -side; b.go = { x: went.x * 0.6 - went.z * s, z: went.z * 0.6 + went.x * s }; }
      if (b.state === 'away') { const k = ease(0, 1.4, b.since); want.x = mix(b.v.x, b.go.x * 17, k); want.z = mix(b.v.z, b.go.z * 17, k); want.y = mix(1.5, -0.5, k); }
      else { // over your head, then low before you, across from one side to the other
        const over = b.state === 'comes', f = over ? 20 : 13.5, s = over ? side * mix(3.4, 6, ease(0, -25, front)) : side * mix(3, -2.8, ease(0.4, 3.2, b.since)), on = clamp(went.v + clamp((f - front) * 0.55, -6, 9), 9, 36), across = clamp((s - beside) * 1.5, -9, 9) + 0.8 * view.turn * Math.max(front, 0);
        want.x = mx * on - mz * across; want.z = mz * on + mx * across;
        const y = over ? p.y + mix(6.4, 9, ease(-4, -25, front)) : Math.max(ground(b.p.x, b.p.z) + 3, inSight(b.p.x, b.p.z, 0.16, R)); want.y = went.y * went.v * (over ? 1 : 0.9) + clamp((y - b.p.y) * 1.3, -8, 8);
        if (!over && front > 6) o.look = p;
      }
      fly(b, dt, R);
    } };
  }

  // what everybody keeps to: off the snow, the rocks and the trees, and away from you and the camera
  function fly(b, dt, R) {
    const v = b.v, high = b.kind === 'vulture' ? 6 : b.kind === 'trencalos' ? 2.6 : ROOM.snow;
    for (const s of [0, 0.3, 0.7, 1.2]) { const under = roof(b.p.x + v.x * s, b.p.z + v.z * s) + high * (1 + s) - (b.p.y + v.y * s); if (under > 0) want.y = Math.max(want.y, 3 + 6 * under); }
    const keep = (c, room) => { // now, and where you'll both be in a moment
      const wide = room + b.size * 0.4 + 2.6;
      for (const s of [0, 0.25, 0.5]) {
        const dx = b.p.x - c.x + (v.x - R.velocity.x) * s, dy = b.p.y - c.y + (v.y - R.velocity.y) * s, dz = b.p.z - c.z + (v.z - R.velocity.z) * s, l = Math.hypot(dx, dy, dz) || 1e-3;
        if (l < wide) { const m = 13 * Math.min(1.5, 1 - (l - room) / (wide - room)) / l; want.x += dx * m; want.y += Math.max(dy, 0.4) * m; want.z += dz * m; }
      }
    };
    middle.x = R.position.x; middle.y = R.position.y + 0.9; middle.z = R.position.z;
    keep(middle, ROOM.rider); if (R.eye) keep(R.eye, ROOM.eye);
    b.step(dt, want, o);
    // and if that wasn't enough: no nearer than this, ever
    for (const [c, room] of [[middle, ROOM.rider], [R.eye, ROOM.eye], [middle, ROOM.rider], [R.eye, ROOM.eye], [middle, ROOM.rider]]) { // (in turns: clear of the camera could be back at you, and the other way round)
      if (!c) continue;
      const dx = b.p.x - c.x, dy = b.p.y - c.y, dz = b.p.z - c.z, l = Math.hypot(dx, dy, dz) || 1e-3;
      if (l < room) { b.p.x = c.x + dx / l * room; b.p.y = c.y + dy / l * room; b.p.z = c.z + dz / l * room; }
    }
    const snow = ground(b.p.x, b.p.z) + 0.35, top = Math.max(snow, roof(b.p.x, b.p.z) + 0.2);
    if (b.p.y < top) { b.p.y = Math.max(snow, Math.min(top, b.p.y + 24 * dt)); if (v.y < 0) v.y = 0; }
  }
  // is it before you, within what your window shows?
  const ahead = (p, R) => { const e = R.eye?.look; if (!e) return true; const dx = p.x - R.eye.x, dy = p.y - R.eye.y, dz = p.z - R.eye.z, f = dx * e.x + dy * e.y + dz * e.z, l = Math.hypot(e.x, e.z) || 1; return f > 0 && Math.abs(dz * e.x - dx * e.z) / l < 0.95 * (R.eye.across ?? 0.31) * f && Math.abs(dy - dx * e.x * e.y / (l * l) - dz * e.z * e.y / (l * l)) < 0.55 * f; };
  const inSight = (x, z, rise, R) => (R.eye ? R.eye.y + Math.hypot(x - R.eye.x, z - R.eye.z) * (view.y + rise) : R.position.y + 2 + 8 * rise);
  const middle = { x: 0, y: 0, z: 0 }, view = { x: 0, y: -0.3, z: 1, turn: 0 }, main = { x: 0, z: 1 };
  const snow = createSnowActs({ route, ground, rock, tree, spot, joints, rnd, groups, now: { main, view, get went() { return went; }, get time() { return time; }, get sights() { return sights; } } });
  const home = (q) => q.at ?? q.d, here = (k, q) => places[k].filter((o) => home(o) === home(q)), // (the places that belong together)
     MAKE = { choughs, vulture, ptarmigan, trencalos, isards: (q) => snow.isards(here('isards', q)), hare: (q) => snow.hare(here('hare', q)), fox: (q) => snow.fox(here('fox', q)) };

  function begin() {
    run = drawRun(rnd, asked?.length ? asked[turn++ % asked.length] : only).filter((k) => built.includes(k)); acts = []; time = 0; sights = 0; enough = run.some((k) => k in HOW_OFTEN.snow) ? LESS : ENOUGH; went = { x: 0, y: 0, z: 1, v: 0 }; { const s = spot(60, 0); main.x = s.dx; main.z = s.dz; }
    for (const k in groups) groups[k].length = 0;
    // each its own place, far enough from the other, and not where it was the last time. Who lives on the snow chooses first: it has the fewest places
    let taken = [];
    for (const k of [...run].sort((a, b) => (b in HOW_OFTEN.snow) - (a in HOW_OFTEN.snow))) {
      const all = places[k] ?? [], can = all.filter((q) => taken.every((d) => here(k, q).every((o) => Math.abs(d - o.d) >= APART))), other = can.filter((q) => home(q) !== last[k]), free = other.length ? other : can; // (not where it was the last time, if there's another)
      const q = free[Math.floor(rnd() * free.length)] ?? null;
      if (!q) continue;
      taken.push(...new Set(here(k, q).map((o) => o.d))); last[k] = home(q); acts.push(MAKE[k](q));
    }
    return run;
  }

  const R = { position: null, velocity: null, eye: null, d: 0, fast: 0 };
  function update(dt, rider, eye = null) {
    if (!(dt > 0)) return;
    const v = rider.velocity, l = Math.hypot(v.x, v.z);
    R.position = rider.position; R.velocity = v; R.eye = eye; R.fast = Math.hypot(l, v.y); R.d = route.project(rider.position.x, rider.position.z).d;
    for (let left = Math.min(dt, 0.25); left > 1e-6; left -= 1 / 60) {
      const h = Math.min(left, 1 / 60), k = 1 - Math.exp(-3.2 * h);
      time += h;
      // which way you go, steadied: your turns don't throw them about
      if (l > 1) { went.x += (v.x / l - went.x) * k; went.z += (v.z / l - went.z) * k; const m = Math.hypot(went.x, went.z) || 1; went.x /= m; went.z /= m; }
      went.v += (l - went.v) * k; went.y += ((ground(rider.position.x + went.x * 12, rider.position.z + went.z * 12) - ground(rider.position.x, rider.position.z)) / 12 - went.y) * k;
      // and which way you see: who flies along with you is where you look, not where you happen to turn to
      const e = eye?.look, el = e ? Math.hypot(e.x, e.z) : 0, q = 1 - Math.exp(-4.5 * h);
      view.x += ((el > 0.05 ? e.x / el : went.x) - view.x) * q; view.z += ((el > 0.05 ? e.z / el : went.z) - view.z) * q; view.y += ((el > 0.05 ? clamp(e.y / el, -1.2, 0.6) : -0.3) - view.y) * q;
      const vl = Math.hypot(view.x, view.z) || 1; view.x /= vl; view.z /= vl;
      if (el > 0.05) view.turn += (clamp((view.x * e.z - view.z * e.x) / el * 4.5, -1.2, 1.2) - view.turn) * q; // rad/s, + to the right
      if (l > 1) { const m = 1 - Math.exp(-0.3 * h); main.x += (v.x / l - main.x) * m; main.z += (v.z / l - main.z) * m; const n = Math.hypot(main.x, main.z) || 1; main.x /= n; main.z /= n; }
      if (acts.some((a) => a.birds.some((b) => Math.hypot(b.p.x - R.position.x, b.p.z - R.position.z) < 85 * SPAN[b.kind] && ahead(b.p, R)))) sights += h;
      // (more than 400 m off, where they're a speck at most: a few times a second)
      for (const a of acts) { a.wait = (a.wait ?? 0) + h; if (a.wait < 1 / 15 && a.far > 400) continue; a.step(a.wait, R); a.wait = 0; a.far = Math.min(...a.birds.map((b) => Math.hypot(b.p.x - R.position.x, b.p.z - R.position.z))); }
    }
  }
  return { begin, update, groups, get run() { return run; }, get acts() { return acts; } };
}
